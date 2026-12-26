import {
  CANCELLABLE_STATUSES,
  orderRefSchema,
  type OrderDto,
  type OrderStatus,
  type OrderSummaryDto,
  type Page,
  type ReorderResultDto,
} from '@twiggy/shared';
import type { PrismaClient } from '../../db/prisma.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { AppError, notFound } from '../../lib/errors.js';
import { CART_TX, getCart, reorderIntoCart } from '../cart/cart.service.js';
import type { CatalogConfig } from '../catalog/catalog.service.js';
import {
  orderDetailInclude,
  orderSummaryInclude,
  toOrderDto,
  toOrderSummary,
} from './order-dto.js';

/**
 * Turns an order reference (UUID or "TG-XXXXXX" code) into a query that also requires the
 * caller to own the order. Someone else's order looks exactly like a missing one (404).
 */
function ownedOrder(userId: string, ref: string): Prisma.OrderWhereInput {
  const parsed = orderRefSchema.safeParse(ref);
  if (!parsed.success) throw notFound('Order not found');
  return parsed.data.startsWith('TG-')
    ? { code: parsed.data, userId }
    : { id: parsed.data, userId };
}

export async function listOrders(
  prisma: PrismaClient,
  userId: string,
  page: number,
  pageSize: number,
): Promise<Page<OrderSummaryDto>> {
  const [orders, totalItems] = await Promise.all([
    prisma.order.findMany({
      where: { userId },
      include: orderSummaryInclude,
      orderBy: { placedAt: 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.order.count({ where: { userId } }),
  ]);
  return {
    items: orders.map(toOrderSummary),
    page,
    pageSize,
    totalItems,
    totalPages: Math.ceil(totalItems / pageSize),
  };
}

/**
 * The order a request means when it doesn't name one ("where is my order?", "order that again").
 * - `active`: the newest order still on its way, else the newest order of any status.
 * - `delivered`: the newest delivered order, else the newest order of any status.
 */
export async function defaultOrderId(
  prisma: PrismaClient,
  userId: string,
  prefer: 'active' | 'delivered',
): Promise<string> {
  const preferred: Prisma.OrderWhereInput =
    prefer === 'active'
      ? { userId, status: { notIn: ['DELIVERED', 'CANCELLED'] } }
      : { userId, status: 'DELIVERED' };
  const newestFirst = { placedAt: 'desc' } as const;
  const order =
    (await prisma.order.findFirst({
      where: preferred,
      orderBy: newestFirst,
      select: { id: true },
    })) ??
    (await prisma.order.findFirst({
      where: { userId },
      orderBy: newestFirst,
      select: { id: true },
    }));
  if (!order) throw notFound('You have no orders yet');
  return order.id;
}

export async function getOrder(
  prisma: PrismaClient,
  userId: string,
  ref: string,
): Promise<OrderDto> {
  const order = await prisma.order.findFirst({
    where: ownedOrder(userId, ref),
    include: orderDetailInclude,
  });
  if (!order) throw notFound('Order not found');
  return toOrderDto(order);
}

/**
 * Cancels an order that the kitchen hasn't started (PLACED or ACCEPTED). The order row is
 * locked first, so a simulator step running at the same moment either finishes before
 * (and we see the new status) or waits until after the cancellation.
 */
export async function cancelOrder(
  prisma: PrismaClient,
  userId: string,
  ref: string,
  reason: string | undefined,
  now = new Date(),
): Promise<OrderDto> {
  const orderId = await prisma.$transaction(async (tx) => {
    const found = await tx.order.findFirst({
      where: ownedOrder(userId, ref),
      select: { id: true },
    });
    if (!found) throw notFound('Order not found');
    await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${found.id}::uuid FOR UPDATE`;
    const order = await tx.order.findUniqueOrThrow({ where: { id: found.id } });

    if (!(CANCELLABLE_STATUSES as readonly OrderStatus[]).includes(order.status)) {
      throw new AppError(
        409,
        'ORDER_NOT_CANCELLABLE',
        order.status === 'CANCELLED'
          ? 'This order is already cancelled'
          : `This order is ${order.status.replaceAll('_', ' ').toLowerCase()} and can no longer be cancelled`,
        { status: order.status },
      );
    }
    await tx.order.update({
      where: { id: order.id },
      data: {
        status: 'CANCELLED',
        cancelledAt: now,
        cancelReason: reason ?? null,
        nextTransitionAt: null,
      },
    });
    await tx.orderStatusHistory.create({
      data: {
        orderId: order.id,
        fromStatus: order.status,
        toStatus: 'CANCELLED',
        actor: 'USER',
        createdAt: now,
      },
    });
    return order.id;
  }, CART_TX);
  return getOrder(prisma, userId, orderId);
}

/** Refills the cart from a past order (re-checked against today's profile and menu). */
export async function reorder(
  prisma: PrismaClient,
  userId: string,
  ref: string,
  config: CatalogConfig,
  allowOverBudget: boolean,
): Promise<ReorderResultDto> {
  const order = await prisma.order.findFirst({
    where: ownedOrder(userId, ref),
    include: { items: true },
  });
  if (!order) throw notFound('Order not found');
  const skipped = await reorderIntoCart(prisma, userId, order.items, config, allowOverBudget);
  return { cart: await getCart(prisma, userId, config), skipped };
}
