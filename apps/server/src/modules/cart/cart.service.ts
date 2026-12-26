import {
  MAX_ITEM_QUANTITY,
  paiseToRupees,
  type Allergen,
  type CartDto,
  type CartItemDto,
  type CartWarning,
} from '@twiggy/shared';
import type { PrismaClient } from '../../db/prisma.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { AppError } from '../../lib/errors.js';
import { haversineKm } from '../../lib/geo.js';
import { orderAcceptance } from '../../safety/availability.js';
import { assessDish } from '../../safety/dish-policy.js';
import {
  checkDishOrderable,
  effectiveBudgetPaise,
  type OrderingDish,
} from '../../safety/order-rules.js';
import type { CatalogConfig } from '../catalog/catalog.service.js';
import { getCityCentroids } from '../catalog/city-centroids.js';
import { roundKm, travelMinutes } from '../catalog/eta.js';
import { loadViewer, type Viewer } from '../profile/viewer.js';

type Tx = Prisma.TransactionClient;

export const dishWithFacts = {
  allergens: { select: { allergenCode: true } },
  restaurant: true,
} satisfies Prisma.DishInclude;
export type DishWithFacts = Prisma.DishGetPayload<{ include: typeof dishWithFacts }>;

// ─────────────── Validation shared by add / increase / replace ───────────────

export function requireDiner(viewer: Viewer): asserts viewer is Viewer & {
  diner: NonNullable<Viewer['diner']>;
  city: NonNullable<Viewer['city']>;
} {
  if (!viewer.diner || !viewer.city) {
    throw new AppError(
      409,
      'PROFILE_REQUIRED',
      'Complete your profile (city and diet) before adding food to your cart',
    );
  }
}

export async function loadDish(db: PrismaClient | Tx, dishId: string): Promise<DishWithFacts> {
  const dish = await db.dish.findUnique({ where: { id: dishId }, include: dishWithFacts });
  if (!dish) throw new AppError(404, 'NOT_FOUND', `Dish ${dishId} does not exist`);
  return dish;
}

/** Throws the first ordering rule this dish breaks (see safety/order-rules.ts). */
export function assertDishOrderable(
  viewer: Viewer,
  dish: DishWithFacts,
  config: CatalogConfig,
  now: Date,
): void {
  requireDiner(viewer);
  const violation = checkDishOrderable(
    viewer,
    toOrderingDish(dish),
    now,
    config.ENFORCE_OPENING_HOURS,
  );
  if (violation) {
    throw new AppError(422, violation.code, violation.message, {
      dishId: violation.dishId,
      ...(violation.allergens ? { allergens: violation.allergens } : {}),
    });
  }
}

export function toOrderingDish(dish: DishWithFacts): OrderingDish {
  return { ...dish, allergens: dish.allergens.map((a) => a.allergenCode) };
}

function assertQuantity(quantity: number): void {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_ITEM_QUANTITY) {
    throw new AppError(
      400,
      'INVALID_QUANTITY',
      `Quantity must be a whole number between 1 and ${MAX_ITEM_QUANTITY}`,
    );
  }
}

/**
 * Cart transactions queue behind each other on the cart row lock. Prisma's defaults (wait 2 s
 * for a connection, 5 s total) are too tight for several queued changes over a high-latency
 * serverless connection, so they are raised explicitly.
 */
export const CART_TX = { maxWait: 10_000, timeout: 20_000 } as const;

/**
 * Starts every cart mutation: creates the cart if needed, then increments its version with
 * an UPDATE. The UPDATE takes a row lock that is held until the transaction ends, so two
 * concurrent changes to the same cart run one after the other — no lost updates.
 */
async function lockCart(tx: Tx, userId: string) {
  await tx.cart.upsert({ where: { userId }, create: { userId }, update: {} });
  return tx.cart.update({
    where: { userId },
    data: { version: { increment: 1 } },
    include: { items: { include: { dish: { select: { pricePaise: true } } } } },
  });
}

const subtotalOf = (items: Array<{ quantity: number; dish: { pricePaise: number } }>) =>
  items.reduce((sum, item) => sum + item.dish.pricePaise * item.quantity, 0);

/**
 * Budget rule (decision §16-3): a change that raises the total above the effective cap is
 * rejected unless the user explicitly approved going over (`allowOverBudget`). Changes that
 * lower the total are always allowed, so an over-budget cart can still be trimmed.
 * Runs inside the cart transaction, after the change, so a rejection rolls it back.
 */
async function assertBudget(
  tx: Tx,
  cartId: string,
  previousSubtotalPaise: number,
  viewer: Viewer,
  budget: BudgetOptions,
): Promise<void> {
  const cap = effectiveBudgetPaise(viewer.budgetPaise, budget.maxTotalPaise);
  if (cap == null || budget.allowOverBudget) return;
  const items = await tx.cartItem.findMany({
    where: { cartId },
    include: { dish: { select: { pricePaise: true } } },
  });
  const subtotal = subtotalOf(items);
  if (subtotal > cap && subtotal > previousSubtotalPaise) {
    throw new AppError(
      422,
      'BUDGET_EXCEEDED',
      `This would bring your cart to ₹${paiseToRupees(subtotal)}, above your ₹${paiseToRupees(cap)} budget`,
      { totalRupees: paiseToRupees(subtotal), budgetRupees: paiseToRupees(cap) },
    );
  }
}

/** An empty cart is not tied to any restaurant. */
async function releaseRestaurantIfEmpty(tx: Tx, cartId: string): Promise<void> {
  if ((await tx.cartItem.count({ where: { cartId } })) === 0) {
    await tx.cart.update({ where: { id: cartId }, data: { restaurantId: null } });
  }
}

/**
 * How a cart change is checked against spending limits.
 * - `maxTotalPaise`: an extra cap for this conversation (e.g. "keep it under ₹500" told to
 *   Genie). It can only tighten the profile budget, never loosen it.
 * - `allowOverBudget`: the user explicitly agreed to go over.
 */
export interface BudgetOptions {
  allowOverBudget?: boolean;
  maxTotalPaise?: number;
}

// ─────────────── Read model ───────────────

export function toCartItemDto(
  dish: DishWithFacts,
  quantity: number,
  diner: Viewer['diner'],
): CartItemDto {
  const allergens = dish.allergens.map((a) => a.allergenCode as Allergen).sort();
  return {
    dishId: dish.id,
    name: dish.name,
    quantity,
    unitPriceRupees: paiseToRupees(dish.pricePaise),
    lineTotalRupees: paiseToRupees(dish.pricePaise * quantity),
    vegType: dish.vegType,
    jainFriendly: dish.jainFriendly,
    spiceLevel: dish.spiceLevel,
    allergens,
    prepMinutes: dish.prepMinutes,
    isAvailable: dish.isAvailable,
    safety: diner ? assessDish(diner, { ...dish, allergens }) : null,
  };
}

export async function getCart(
  prisma: PrismaClient,
  userId: string,
  config: CatalogConfig,
  now = new Date(),
  maxTotalPaise?: number,
): Promise<CartDto> {
  const viewer = await loadViewer(prisma, userId);
  const cart = await prisma.cart.upsert({
    where: { userId },
    create: { userId },
    update: {},
    include: {
      restaurant: true,
      items: { include: { dish: { include: dishWithFacts } }, orderBy: { createdAt: 'asc' } },
    },
  });

  const warnings: CartWarning[] = [];
  const items: CartItemDto[] = cart.items.map(({ dish, quantity }) => {
    const item = toCartItemDto(dish, quantity, viewer.diner);
    if (item.safety && !item.safety.safe) {
      warnings.push({
        code: 'UNSAFE_ITEM',
        dishId: dish.id,
        message: `${dish.name}: ${item.safety.reasons.map((r) => r.message).join('; ')}`,
      });
    }
    if (!dish.isAvailable)
      warnings.push({
        code: 'UNAVAILABLE_ITEM',
        dishId: dish.id,
        message: `${dish.name} is no longer available`,
      });
    return item;
  });

  // Integer paise arithmetic; converted to rupees only for the response.
  const subtotalPaise = cart.items.reduce(
    (sum, item) => sum + item.dish.pricePaise * item.quantity,
    0,
  );

  let restaurant: CartDto['restaurant'] = null;
  let etaMinutes: number | null = null;
  if (cart.restaurant) {
    const accepting = orderAcceptance(cart.restaurant, now, config.ENFORCE_OPENING_HOURS).accepting;
    if (!accepting)
      warnings.push({
        code: 'RESTAURANT_CLOSED',
        message: `${cart.restaurant.name} is not accepting orders right now`,
      });
    const centre = (await getCityCentroids(prisma)).get(cart.restaurant.city)!;
    const destination =
      viewer.exactLocation && viewer.city === cart.restaurant.city ? viewer.exactLocation : centre;
    const distanceKm = haversineKm(cart.restaurant, destination);
    restaurant = {
      id: cart.restaurant.id,
      name: cart.restaurant.name,
      cuisine: cart.restaurant.cuisine,
      city: cart.restaurant.city,
      acceptingOrders: accepting,
      distanceKm: roundKm(distanceKm),
    };
    if (cart.items.length > 0) {
      etaMinutes =
        Math.max(...cart.items.map((i) => i.dish.prepMinutes)) +
        travelMinutes(distanceKm, config.DELIVERY_SPEED_KMPH);
    }
  }

  let budget: CartDto['budget'] = null;
  const cap = effectiveBudgetPaise(viewer.budgetPaise, maxTotalPaise);
  if (cap != null) {
    const exceeded = subtotalPaise > cap;
    budget = {
      limitRupees: paiseToRupees(cap),
      remainingRupees: paiseToRupees(Math.max(cap - subtotalPaise, 0)),
      exceeded,
    };
    if (exceeded)
      warnings.push({
        code: 'OVER_BUDGET',
        message: `Your cart is over your ₹${paiseToRupees(cap)} budget`,
      });
  }

  return {
    id: cart.id,
    version: cart.version,
    restaurant,
    items,
    itemCount: items.reduce((sum, item) => sum + item.quantity, 0),
    subtotalRupees: paiseToRupees(subtotalPaise),
    totalRupees: paiseToRupees(subtotalPaise),
    etaMinutes,
    budget,
    warnings,
  };
}

// ─────────────── Mutations ───────────────

export interface AddItemOptions extends BudgetOptions {
  dishId: string;
  quantity: number;
  replaceCart: boolean;
}

export async function addItem(
  prisma: PrismaClient,
  userId: string,
  input: AddItemOptions,
  config: CatalogConfig,
  now = new Date(),
): Promise<void> {
  assertQuantity(input.quantity);
  const [viewer, dish] = await Promise.all([
    loadViewer(prisma, userId),
    loadDish(prisma, input.dishId),
  ]);
  assertDishOrderable(viewer, dish, config, now);

  await prisma.$transaction(async (tx) => {
    const cart = await lockCart(tx, userId);

    if (cart.restaurantId && cart.restaurantId !== dish.restaurantId && cart.items.length > 0) {
      if (!input.replaceCart) {
        throw new AppError(
          409,
          'CART_RESTAURANT_CONFLICT',
          'Your cart has items from another restaurant. Replace the cart to add this dish.',
          {
            cartRestaurantId: cart.restaurantId,
            requestedRestaurantId: dish.restaurantId,
          },
        );
      }
      await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
      cart.items = [];
    }

    const existing = cart.items.find((item) => item.dishId === dish.id);
    const quantity = (existing?.quantity ?? 0) + input.quantity;
    if (quantity > MAX_ITEM_QUANTITY) {
      throw new AppError(
        400,
        'INVALID_QUANTITY',
        `You can order at most ${MAX_ITEM_QUANTITY} of one dish (you already have ${existing?.quantity ?? 0})`,
      );
    }
    await tx.cartItem.upsert({
      where: { cartId_dishId: { cartId: cart.id, dishId: dish.id } },
      create: { cartId: cart.id, dishId: dish.id, quantity },
      update: { quantity },
    });
    await tx.cart.update({ where: { id: cart.id }, data: { restaurantId: dish.restaurantId } });
    await assertBudget(tx, cart.id, subtotalOf(cart.items), viewer, input);
  }, CART_TX);
}

export async function updateItemQuantity(
  prisma: PrismaClient,
  userId: string,
  dishId: string,
  quantity: number,
  config: CatalogConfig,
  budget: BudgetOptions = {},
  now = new Date(),
): Promise<void> {
  if (quantity !== 0) assertQuantity(quantity);
  const viewer = await loadViewer(prisma, userId);

  await prisma.$transaction(async (tx) => {
    const cart = await lockCart(tx, userId);
    const item = cart.items.find((i) => i.dishId === dishId);
    if (!item) throw new AppError(404, 'CART_ITEM_NOT_FOUND', `Dish ${dishId} is not in your cart`);

    if (quantity === 0) {
      await tx.cartItem.delete({ where: { id: item.id } });
      await releaseRestaurantIfEmpty(tx, cart.id);
      return;
    }
    // Increasing re-runs every safety rule (the profile may have changed since it was added).
    if (quantity > item.quantity)
      assertDishOrderable(viewer, await loadDish(tx, dishId), config, now);
    await tx.cartItem.update({ where: { id: item.id }, data: { quantity } });
    await assertBudget(tx, cart.id, subtotalOf(cart.items), viewer, budget);
  }, CART_TX);
}

export async function removeItem(
  prisma: PrismaClient,
  userId: string,
  dishId: string,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const cart = await lockCart(tx, userId);
    const item = cart.items.find((i) => i.dishId === dishId);
    if (!item) throw new AppError(404, 'CART_ITEM_NOT_FOUND', `Dish ${dishId} is not in your cart`);
    await tx.cartItem.delete({ where: { id: item.id } });
    await releaseRestaurantIfEmpty(tx, cart.id);
  }, CART_TX);
}

/** Swaps one dish for another from the same restaurant, atomically (all-or-nothing). */
export async function replaceItem(
  prisma: PrismaClient,
  userId: string,
  oldDishId: string,
  newDishId: string,
  quantity: number | undefined,
  config: CatalogConfig,
  budget: BudgetOptions = {},
  now = new Date(),
): Promise<void> {
  if (quantity !== undefined) assertQuantity(quantity);
  const [viewer, newDish] = await Promise.all([
    loadViewer(prisma, userId),
    loadDish(prisma, newDishId),
  ]);
  assertDishOrderable(viewer, newDish, config, now);

  await prisma.$transaction(async (tx) => {
    const cart = await lockCart(tx, userId);
    const oldItem = cart.items.find((i) => i.dishId === oldDishId);
    if (!oldItem)
      throw new AppError(404, 'CART_ITEM_NOT_FOUND', `Dish ${oldDishId} is not in your cart`);
    if (newDish.restaurantId !== cart.restaurantId) {
      throw new AppError(
        409,
        'CART_RESTAURANT_CONFLICT',
        'A replacement must come from the same restaurant as your cart',
        {
          cartRestaurantId: cart.restaurantId,
          requestedRestaurantId: newDish.restaurantId,
        },
      );
    }

    const newQuantity = quantity ?? oldItem.quantity;
    const alreadyThere = cart.items.find((i) => i.dishId === newDishId && i.id !== oldItem.id);
    const merged = newQuantity + (alreadyThere?.quantity ?? 0);
    if (merged > MAX_ITEM_QUANTITY)
      throw new AppError(
        400,
        'INVALID_QUANTITY',
        `You can order at most ${MAX_ITEM_QUANTITY} of one dish`,
      );

    await tx.cartItem.delete({ where: { id: oldItem.id } });
    await tx.cartItem.upsert({
      where: { cartId_dishId: { cartId: cart.id, dishId: newDishId } },
      create: { cartId: cart.id, dishId: newDishId, quantity: merged },
      update: { quantity: merged },
    });
    await assertBudget(tx, cart.id, subtotalOf(cart.items), viewer, budget);
  }, CART_TX);
}

export async function clearCart(prisma: PrismaClient, userId: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const cart = await lockCart(tx, userId);
    await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
    await tx.cart.update({ where: { id: cart.id }, data: { restaurantId: null } });
  }, CART_TX);
}

/**
 * Puts a past order's dishes back into the cart (replacing what was there). Every dish is
 * re-checked against the user's CURRENT profile and today's availability; dishes that fail
 * are skipped and reported rather than silently added. Prices are today's prices.
 */
export async function reorderIntoCart(
  prisma: PrismaClient,
  userId: string,
  lines: Array<{ dishId: string; dishName: string; quantity: number }>,
  config: CatalogConfig,
  allowOverBudget = false,
  now = new Date(),
): Promise<Array<{ dishId: string; name: string; code: string; message: string }>> {
  const viewer = await loadViewer(prisma, userId);
  requireDiner(viewer);

  const dishes = await prisma.dish.findMany({
    where: { id: { in: lines.map((l) => l.dishId) } },
    include: dishWithFacts,
  });
  const skipped: Array<{ dishId: string; name: string; code: string; message: string }> = [];
  const accepted: Array<{ dishId: string; quantity: number; restaurantId: string }> = [];
  for (const line of lines) {
    const dish = dishes.find((d) => d.id === line.dishId);
    const violation = dish
      ? checkDishOrderable(viewer, toOrderingDish(dish), now, config.ENFORCE_OPENING_HOURS)
      : { code: 'NOT_FOUND', message: `${line.dishName} is no longer on the menu` };
    if (violation || !dish) {
      skipped.push({
        dishId: line.dishId,
        name: line.dishName,
        code: violation?.code ?? 'NOT_FOUND',
        message: violation?.message ?? '',
      });
    } else {
      accepted.push({ dishId: dish.id, quantity: line.quantity, restaurantId: dish.restaurantId });
    }
  }
  if (accepted.length === 0) {
    throw new AppError(
      422,
      'NOTHING_TO_REORDER',
      'None of the dishes from that order can be ordered right now',
      {
        skipped,
      },
    );
  }

  await prisma.$transaction(async (tx) => {
    const cart = await lockCart(tx, userId);
    await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
    await tx.cartItem.createMany({
      data: accepted.map((a) => ({ cartId: cart.id, dishId: a.dishId, quantity: a.quantity })),
    });
    await tx.cart.update({
      where: { id: cart.id },
      data: { restaurantId: accepted[0]!.restaurantId },
    });
    // previous subtotal 0: the cart was replaced, so any total above the cap needs approval.
    await assertBudget(tx, cart.id, 0, viewer, { allowOverBudget });
  }, CART_TX);
  return skipped;
}
