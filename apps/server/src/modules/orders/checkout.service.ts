import { createHash, randomBytes } from 'node:crypto';
import {
  HIGH_VALUE_THRESHOLD_PAISE,
  type City,
  paiseToRupees,
  type CheckoutPreviewInput,
  type OrderDto,
  type OrderPreviewDto,
  type PlaceOrderInput,
} from '@twiggy/shared';
import { hashToken } from '../../auth/access-tokens.js';
import type { AppConfig } from '../../config/env.js';
import type { PrismaClient } from '../../db/prisma.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { AppError } from '../../lib/errors.js';
import { haversineKm } from '../../lib/geo.js';
import { orderAcceptance } from '../../safety/availability.js';
import { effectiveBudgetPaise, evaluateCart } from '../../safety/order-rules.js';
import {
  dishWithFacts,
  requireDiner,
  toCartItemDto,
  toOrderingDish,
} from '../cart/cart.service.js';
import type { CatalogConfig } from '../catalog/catalog.service.js';
import { getCityCentroids, type Coordinates } from '../catalog/city-centroids.js';
import { roundKm, travelMinutes } from '../catalog/eta.js';
import { loadViewer } from '../profile/viewer.js';
import { resolveDelivery } from './delivery.js';
import { getOrder } from './orders.service.js';

export type CheckoutConfig = CatalogConfig &
  Pick<AppConfig, 'CONFIRMATION_TTL_SECONDS' | 'ORDER_ACCEPT_AFTER_SECONDS'>;

type Tx = Prisma.TransactionClient;

/** Placement waits for locks held by concurrent attempts; see CART_TX for why limits are raised. */
const ORDER_TX = { maxWait: 10_000, timeout: 20_000 } as const;
const CONFIRMATION_PREFIX = 'cf_';
const ORDER_CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // no I, L, O, U

const cartForCheckout = {
  restaurant: true,
  items: { include: { dish: { include: dishWithFacts } }, orderBy: { createdAt: 'asc' } },
} satisfies Prisma.CartInclude;

/**
 * SHA-256 over the sorted "dishId:quantity:unitPricePaise" lines. If any dish, quantity or
 * price differs from what the user previewed, the fingerprint differs and placement fails.
 */
export function itemsFingerprint(
  lines: ReadonlyArray<{ dishId: string; quantity: number; unitPricePaise: number }>,
): string {
  const canonical = lines
    .map((l) => `${l.dishId}:${l.quantity}:${l.unitPricePaise}`)
    .sort()
    .join('\n');
  return createHash('sha256').update(canonical).digest('hex');
}

/**
 * Everything checkout needs, read from live data: the cart, every rule it breaks, totals,
 * fingerprint and delivery details. Preview and placement both call this, so they can
 * never disagree about what is being ordered.
 */
async function loadCheckoutState(
  db: Tx,
  userId: string,
  config: CatalogConfig,
  centroids: Map<City, Coordinates>,
  now: Date,
) {
  const viewer = await loadViewer(db, userId);
  requireDiner(viewer);
  const cart = await db.cart.findUnique({ where: { userId }, include: cartForCheckout });
  if (!cart || cart.items.length === 0 || !cart.restaurant) {
    throw new AppError(422, 'CART_EMPTY', 'Your cart is empty');
  }

  const violations = evaluateCart(
    viewer,
    cart.items.map((item) => toOrderingDish(item.dish)),
    now,
    config.ENFORCE_OPENING_HOURS,
  );
  const lines = cart.items.map((item) => ({
    dishId: item.dishId,
    quantity: item.quantity,
    unitPricePaise: item.dish.pricePaise,
  }));
  const subtotalPaise = lines.reduce((sum, l) => sum + l.unitPricePaise * l.quantity, 0);

  const centroid = centroids.get(cart.restaurant.city)!;
  const delivery = await resolveDelivery(db, userId, viewer.city, centroid);
  const distanceKm = haversineKm(cart.restaurant, delivery.location);
  const etaMinutes =
    Math.max(...cart.items.map((i) => i.dish.prepMinutes)) +
    travelMinutes(distanceKm, config.DELIVERY_SPEED_KMPH);

  return {
    viewer,
    cart,
    restaurant: cart.restaurant,
    violations,
    lines,
    subtotalPaise,
    fingerprint: itemsFingerprint(lines),
    delivery,
    distanceKm,
    etaMinutes,
  };
}

function throwFirstViolation(violations: ReturnType<typeof evaluateCart>): void {
  const first = violations[0];
  if (first) {
    throw new AppError(422, first.code, `Your cart can't be ordered: ${first.message}`, {
      violations,
    });
  }
}

/**
 * Step 1 of checkout. Re-checks the whole cart, then issues a single-use confirmation id
 * bound to this exact cart version, profile version, item list and total.
 * Only the SHA-256 hash of the id is stored.
 */
export async function previewOrder(
  prisma: PrismaClient,
  userId: string,
  input: CheckoutPreviewInput & { maxTotalPaise?: number },
  config: CheckoutConfig,
  now = new Date(),
): Promise<OrderPreviewDto> {
  const centroids = await getCityCentroids(prisma);
  const state = await loadCheckoutState(prisma, userId, config, centroids, now);
  throwFirstViolation(state.violations);

  // A conversation cap (if any) is stored on the confirmation, so placement enforces it too.
  const cap = effectiveBudgetPaise(state.viewer.budgetPaise, input.maxTotalPaise);
  const overBudget = cap != null && state.subtotalPaise > cap;
  if (overBudget && !input.allowOverBudget) {
    throw new AppError(
      422,
      'BUDGET_EXCEEDED',
      `Your cart total ₹${paiseToRupees(state.subtotalPaise)} is above your ₹${paiseToRupees(cap)} budget`,
      { totalRupees: paiseToRupees(state.subtotalPaise), budgetRupees: paiseToRupees(cap) },
    );
  }

  const rawId = CONFIRMATION_PREFIX + randomBytes(32).toString('base64url');
  const expiresAt = new Date(now.getTime() + config.CONFIRMATION_TTL_SECONDS * 1000);
  await prisma.orderConfirmation.create({
    data: {
      tokenHash: hashToken(rawId),
      userId,
      cartId: state.cart.id,
      cartVersion: state.cart.version,
      profileVersion: state.viewer.profileVersion!,
      itemsFingerprint: state.fingerprint,
      totalPaise: state.subtotalPaise,
      // The cap this order must respect; null when there is none or the user approved going over.
      budgetPaise: overBudget ? null : cap,
      requiresHighValue: state.subtotalPaise > HIGH_VALUE_THRESHOLD_PAISE,
      expiresAt,
    },
  });

  return {
    confirmationId: rawId,
    expiresAt: expiresAt.toISOString(),
    restaurant: {
      id: state.restaurant.id,
      name: state.restaurant.name,
      cuisine: state.restaurant.cuisine,
      city: state.restaurant.city,
      acceptingOrders: orderAcceptance(state.restaurant, now, config.ENFORCE_OPENING_HOURS)
        .accepting,
      distanceKm: roundKm(state.distanceKm),
    },
    items: state.cart.items.map((i) => toCartItemDto(i.dish, i.quantity, state.viewer.diner)),
    itemCount: state.lines.reduce((sum, l) => sum + l.quantity, 0),
    subtotalRupees: paiseToRupees(state.subtotalPaise),
    totalRupees: paiseToRupees(state.subtotalPaise),
    etaMinutes: state.etaMinutes,
    deliveryAddress: state.delivery.address,
    budget:
      cap == null ? null : { limitRupees: paiseToRupees(cap), overBudgetApproved: overBudget },
    requiresHighValueConfirmation: state.subtotalPaise > HIGH_VALUE_THRESHOLD_PAISE,
  };
}

function newOrderCode(): string {
  const bytes = randomBytes(6);
  return 'TG-' + Array.from(bytes, (b) => ORDER_CODE_ALPHABET[b % 32]).join('');
}

/**
 * Step 2 of checkout: turns a confirmation id into an order, all-or-nothing.
 *
 * 1. Lock the confirmation row (FOR UPDATE): a concurrent second call waits here, then
 *    sees `consumedAt` and fails — one confirmation can never create two orders.
 * 2. Check owner, expiry and single use.
 * 3. Lock the cart, reload everything live and compare with what was previewed
 *    (cart version, profile version, items fingerprint, total), then re-run every safety rule.
 * 4. Orders above ₹2,000: the first call only records that the user was asked
 *    (HIGH_VALUE_CONFIRMATION_REQUIRED); a later call with confirmHighValue succeeds.
 * 5. Insert the order + items + history, consume the confirmation, empty the cart.
 * Order.confirmationId is UNIQUE, a last line of defence in the database itself.
 */
export async function placeOrder(
  prisma: PrismaClient,
  userId: string,
  input: PlaceOrderInput,
  config: CheckoutConfig,
  now = new Date(),
): Promise<OrderDto> {
  const tokenHash = hashToken(input.confirmationId);
  const centroids = await getCityCentroids(prisma);

  const outcome = await prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM "OrderConfirmation" WHERE "tokenHash" = ${tokenHash} FOR UPDATE`;
    const confirmation = locked[0]
      ? await tx.orderConfirmation.findUnique({ where: { id: locked[0].id } })
      : null;
    // Someone else's id gets exactly the same answer as a made-up one: nothing leaks.
    if (!confirmation || confirmation.userId !== userId) {
      throw new AppError(404, 'CONFIRMATION_INVALID', 'That confirmation id is not valid');
    }
    if (confirmation.consumedAt) {
      throw new AppError(409, 'CONFIRMATION_ALREADY_USED', 'This order has already been placed');
    }
    if (confirmation.expiresAt <= now) {
      throw new AppError(
        410,
        'CONFIRMATION_EXPIRED',
        'This preview expired. Preview the order again.',
      );
    }

    await tx.$queryRaw`SELECT id FROM "Cart" WHERE id = ${confirmation.cartId}::uuid FOR UPDATE`;
    const state = await loadCheckoutState(tx, userId, config, centroids, now);
    if (
      state.cart.id !== confirmation.cartId ||
      state.cart.version !== confirmation.cartVersion ||
      state.fingerprint !== confirmation.itemsFingerprint ||
      state.subtotalPaise !== confirmation.totalPaise
    ) {
      throw new AppError(
        409,
        'CART_CHANGED',
        'Your cart changed after the preview. Preview it again.',
      );
    }
    if (state.viewer.profileVersion !== confirmation.profileVersion) {
      throw new AppError(
        409,
        'PROFILE_CHANGED',
        'Your diet, allergies, budget or address changed after the preview. Preview it again.',
      );
    }
    throwFirstViolation(state.violations);
    if (confirmation.budgetPaise != null && state.subtotalPaise > confirmation.budgetPaise) {
      throw new AppError(422, 'BUDGET_EXCEEDED', 'This order is above your budget');
    }

    if (
      confirmation.requiresHighValue &&
      !(input.confirmHighValue && confirmation.highValuePromptedAt)
    ) {
      if (!confirmation.highValuePromptedAt) {
        await tx.orderConfirmation.update({
          where: { id: confirmation.id },
          data: { highValuePromptedAt: now },
        });
      }
      return { kind: 'HIGH_VALUE_REQUIRED', totalPaise: state.subtotalPaise } as const;
    }

    const order = await tx.order.create({
      data: {
        code: newOrderCode(),
        userId,
        restaurantId: state.restaurant.id,
        confirmationId: confirmation.id,
        subtotalPaise: state.subtotalPaise,
        totalPaise: state.subtotalPaise,
        deliveryAddress: { ...state.delivery.address },
        deliveryLat: state.delivery.location.lat,
        deliveryLng: state.delivery.location.lng,
        etaMinutes: state.etaMinutes,
        estimatedDeliveryAt: new Date(now.getTime() + state.etaMinutes * 60_000),
        nextTransitionAt: new Date(now.getTime() + config.ORDER_ACCEPT_AFTER_SECONDS * 1000),
        placedAt: now,
        items: {
          create: state.cart.items.map(({ dish, quantity }) => ({
            dishId: dish.id,
            dishName: dish.name,
            unitPricePaise: dish.pricePaise,
            quantity,
            lineTotalPaise: dish.pricePaise * quantity,
            vegType: dish.vegType,
            jainFriendly: dish.jainFriendly,
            allergens: dish.allergens.map((a) => a.allergenCode).sort(),
          })),
        },
        history: {
          create: { fromStatus: null, toStatus: 'PLACED', actor: 'USER', createdAt: now },
        },
      },
    });
    await tx.orderConfirmation.update({
      where: { id: confirmation.id },
      data: { consumedAt: now },
    });
    await tx.cartItem.deleteMany({ where: { cartId: state.cart.id } });
    await tx.cart.update({
      where: { id: state.cart.id },
      data: { restaurantId: null, version: { increment: 1 } },
    });
    return { kind: 'PLACED', orderId: order.id } as const;
  }, ORDER_TX);

  if (outcome.kind === 'HIGH_VALUE_REQUIRED') {
    throw new AppError(
      409,
      'HIGH_VALUE_CONFIRMATION_REQUIRED',
      `This order is ₹${paiseToRupees(outcome.totalPaise)}, above ₹${paiseToRupees(HIGH_VALUE_THRESHOLD_PAISE)}. ` +
        'Confirm the amount with the user, then place it again with confirmHighValue: true.',
      {
        totalRupees: paiseToRupees(outcome.totalPaise),
        thresholdRupees: paiseToRupees(HIGH_VALUE_THRESHOLD_PAISE),
      },
    );
  }
  return getOrder(prisma, userId, outcome.orderId);
}
