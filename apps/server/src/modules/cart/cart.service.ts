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
import type { CatalogConfig } from '../catalog/catalog.service.js';
import { getCityCentroids } from '../catalog/city-centroids.js';
import { roundKm, travelMinutes } from '../catalog/eta.js';
import { loadViewer, type Viewer } from '../profile/viewer.js';

type Tx = Prisma.TransactionClient;

const dishWithFacts = {
  allergens: { select: { allergenCode: true } },
  restaurant: true,
} satisfies Prisma.DishInclude;
type DishWithFacts = Prisma.DishGetPayload<{ include: typeof dishWithFacts }>;

// ─────────────── Validation shared by add / increase / replace ───────────────

function requireDiner(viewer: Viewer): asserts viewer is Viewer & {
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

async function loadDish(db: PrismaClient | Tx, dishId: string): Promise<DishWithFacts> {
  const dish = await db.dish.findUnique({ where: { id: dishId }, include: dishWithFacts });
  if (!dish) throw new AppError(404, 'NOT_FOUND', `Dish ${dishId} does not exist`);
  return dish;
}

/**
 * Every rule that decides whether this user may put this dish in a cart right now.
 * Deterministic backend code: it holds no matter who calls (web UI, MCP client, Genie).
 */
function assertDishOrderable(
  viewer: Viewer,
  dish: DishWithFacts,
  config: CatalogConfig,
  now: Date,
): void {
  requireDiner(viewer);
  if (dish.restaurant.city !== viewer.city) {
    throw new AppError(
      422,
      'OUT_OF_DELIVERY_AREA',
      `${dish.restaurant.name} is in ${dish.restaurant.city}; you are ordering in ${viewer.city}`,
    );
  }
  const acceptance = orderAcceptance(dish.restaurant, now, config.ENFORCE_OPENING_HOURS);
  if (!acceptance.accepting) {
    throw new AppError(
      422,
      'RESTAURANT_CLOSED',
      acceptance.reason === 'OUTSIDE_HOURS'
        ? `${dish.restaurant.name} is outside its opening hours right now`
        : `${dish.restaurant.name} is closed and is not accepting orders`,
    );
  }
  if (!dish.isAvailable)
    throw new AppError(422, 'DISH_UNAVAILABLE', `${dish.name} is currently unavailable`);

  const safety = assessDish(viewer.diner, {
    ...dish,
    allergens: dish.allergens.map((a) => a.allergenCode),
  });
  const dietReason = safety.reasons.find((r) => r.code === 'DIET_VIOLATION');
  if (dietReason) {
    throw new AppError(
      422,
      'DIET_VIOLATION',
      `${dish.name} doesn't match your ${viewer.diner.diet} diet: ${dietReason.message}`,
    );
  }
  const allergenReason = safety.reasons.find((r) => r.code === 'ALLERGEN_VIOLATION');
  if (allergenReason) {
    throw new AppError(
      422,
      'ALLERGEN_VIOLATION',
      `${dish.name} contains ${allergenReason.allergens?.join(', ')}, which you are allergic to`,
      {
        allergens: allergenReason.allergens,
      },
    );
  }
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
const CART_TX = { maxWait: 10_000, timeout: 20_000 } as const;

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
    include: { items: true },
  });
}

/** An empty cart is not tied to any restaurant. */
async function releaseRestaurantIfEmpty(tx: Tx, cartId: string): Promise<void> {
  if ((await tx.cartItem.count({ where: { cartId } })) === 0) {
    await tx.cart.update({ where: { id: cartId }, data: { restaurantId: null } });
  }
}

// ─────────────── Read model ───────────────

export async function getCart(
  prisma: PrismaClient,
  userId: string,
  config: CatalogConfig,
  now = new Date(),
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
    const allergens = dish.allergens.map((a) => a.allergenCode as Allergen).sort();
    const safety = viewer.diner ? assessDish(viewer.diner, { ...dish, allergens }) : null;
    if (safety && !safety.safe) {
      warnings.push({
        code: 'UNSAFE_ITEM',
        dishId: dish.id,
        message: `${dish.name}: ${safety.reasons.map((r) => r.message).join('; ')}`,
      });
    }
    if (!dish.isAvailable)
      warnings.push({
        code: 'UNAVAILABLE_ITEM',
        dishId: dish.id,
        message: `${dish.name} is no longer available`,
      });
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
      safety,
    };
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
  if (viewer.budgetPaise != null) {
    const exceeded = subtotalPaise > viewer.budgetPaise;
    budget = {
      limitRupees: paiseToRupees(viewer.budgetPaise),
      remainingRupees: paiseToRupees(Math.max(viewer.budgetPaise - subtotalPaise, 0)),
      exceeded,
    };
    if (exceeded)
      warnings.push({
        code: 'OVER_BUDGET',
        message: `Your cart is over your ₹${paiseToRupees(viewer.budgetPaise)} budget`,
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

export interface AddItemOptions {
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
  }, CART_TX);
}

export async function updateItemQuantity(
  prisma: PrismaClient,
  userId: string,
  dishId: string,
  quantity: number,
  config: CatalogConfig,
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
  }, CART_TX);
}

export async function clearCart(prisma: PrismaClient, userId: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const cart = await lockCart(tx, userId);
    await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
    await tx.cart.update({ where: { id: cart.id }, data: { restaurantId: null } });
  }, CART_TX);
}
