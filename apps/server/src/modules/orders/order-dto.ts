import {
  CANCELLABLE_STATUSES,
  paiseToRupees,
  type Allergen,
  type DeliveryAddressDto,
  type OrderDto,
  type OrderSummaryDto,
} from '@twiggy/shared';
import type { Prisma } from '../../generated/prisma/client.js';

export const orderSummaryInclude = {
  restaurant: { select: { id: true, name: true, cuisine: true, city: true } },
  items: { select: { quantity: true } },
} satisfies Prisma.OrderInclude;

export const orderDetailInclude = {
  restaurant: { select: { id: true, name: true, cuisine: true, city: true } },
  items: true,
  history: { orderBy: { createdAt: 'asc' } },
} satisfies Prisma.OrderInclude;

type SummaryRecord = Prisma.OrderGetPayload<{ include: typeof orderSummaryInclude }>;
type DetailRecord = Prisma.OrderGetPayload<{ include: typeof orderDetailInclude }>;

export function toOrderSummary(order: SummaryRecord): OrderSummaryDto {
  return {
    id: order.id,
    code: order.code,
    status: order.status,
    restaurant: order.restaurant,
    itemCount: order.items.reduce((sum, item) => sum + item.quantity, 0),
    totalRupees: paiseToRupees(order.totalPaise),
    placedAt: order.placedAt.toISOString(),
    estimatedDeliveryAt: order.estimatedDeliveryAt.toISOString(),
  };
}

export function toOrderDto(order: DetailRecord): OrderDto {
  return {
    ...toOrderSummary(order),
    items: order.items.map((item) => ({
      dishId: item.dishId,
      name: item.dishName,
      quantity: item.quantity,
      unitPriceRupees: paiseToRupees(item.unitPricePaise),
      lineTotalRupees: paiseToRupees(item.lineTotalPaise),
      vegType: item.vegType,
      jainFriendly: item.jainFriendly,
      allergens: item.allergens as Allergen[],
    })),
    subtotalRupees: paiseToRupees(order.subtotalPaise),
    etaMinutes: order.etaMinutes,
    // Written by checkout from a DeliveryAddressDto; stored as JSON so history never changes.
    deliveryAddress: order.deliveryAddress as unknown as DeliveryAddressDto,
    cancellable: (CANCELLABLE_STATUSES as readonly string[]).includes(order.status),
    deliveredAt: order.deliveredAt?.toISOString() ?? null,
    cancelledAt: order.cancelledAt?.toISOString() ?? null,
    cancelReason: order.cancelReason,
    history: order.history.map((h) => ({
      from: h.fromStatus,
      to: h.toStatus,
      actor: h.actor,
      at: h.createdAt.toISOString(),
    })),
  };
}
