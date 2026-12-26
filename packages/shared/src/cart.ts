import { z } from 'zod';
import type { Allergen, VegType } from './domain.js';
import type { DishSafety, RestaurantSummaryDto } from './catalog.js';

export const MAX_ITEM_QUANTITY = 20;

const dishId = z.string().regex(/^D\d{4}$/, 'Dish ids look like D0001');
const quantity = z.number().int('Quantity must be a whole number').min(1).max(MAX_ITEM_QUANTITY);

export const dishIdSchema = dishId;

export const addCartItemSchema = z
  .object({
    dishId,
    quantity: quantity.default(1),
    /** Must be true to empty a cart that holds another restaurant's dishes. */
    replaceCart: z.boolean().default(false),
    /** Must be true (after the user explicitly agreed) to go over the budget. */
    allowOverBudget: z.boolean().default(false),
  })
  .strict();
export type AddCartItemInput = z.infer<typeof addCartItemSchema>;

export const updateCartItemSchema = z
  .object({
    quantity: z.number().int('Quantity must be a whole number').min(0).max(MAX_ITEM_QUANTITY),
    allowOverBudget: z.boolean().default(false),
  })
  .strict();

export const replaceCartItemSchema = z
  .object({
    newDishId: dishId,
    quantity: quantity.optional(),
    allowOverBudget: z.boolean().default(false),
  })
  .strict();

export interface CartItemDto {
  dishId: string;
  name: string;
  quantity: number;
  unitPriceRupees: number;
  lineTotalRupees: number;
  vegType: VegType;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: Allergen[];
  prepMinutes: number;
  isAvailable: boolean;
  safety: DishSafety | null;
}

export type CartWarningCode =
  'UNSAFE_ITEM' | 'UNAVAILABLE_ITEM' | 'RESTAURANT_CLOSED' | 'OVER_BUDGET';

export interface CartWarning {
  code: CartWarningCode;
  message: string;
  dishId?: string;
}

export interface CartDto {
  id: string;
  /** Increments on every change; order previews are bound to one exact version. */
  version: number;
  restaurant: Pick<
    RestaurantSummaryDto,
    'id' | 'name' | 'cuisine' | 'city' | 'acceptingOrders' | 'distanceKm'
  > | null;
  items: CartItemDto[];
  itemCount: number;
  subtotalRupees: number;
  /** No delivery fee or taxes: total = subtotal. */
  totalRupees: number;
  /** Travel time + the slowest item's preparation time. null for an empty cart. */
  etaMinutes: number | null;
  budget: { limitRupees: number; remainingRupees: number; exceeded: boolean } | null;
  warnings: CartWarning[];
}
