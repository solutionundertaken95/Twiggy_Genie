import { z } from 'zod';
import type { Allergen, City, OrderStatus, VegType } from './domain.js';
import type { CartDto, CartItemDto } from './cart.js';

/** Once the kitchen starts PREPARING, the food is being made and the order can no longer be cancelled. */
export const CANCELLABLE_STATUSES = [
  'PLACED',
  'ACCEPTED',
] as const satisfies readonly OrderStatus[];

export const checkoutPreviewSchema = z
  .object({
    /** Must be true (after the user explicitly agreed) to check out above the budget. */
    allowOverBudget: z.boolean().default(false),
  })
  .strict();
export type CheckoutPreviewInput = z.infer<typeof checkoutPreviewSchema>;

export const placeOrderSchema = z
  .object({
    confirmationId: z.string().trim().min(1).max(200),
    /** Second confirmation for orders above ₹2,000. Only accepted after the server asked for it. */
    confirmHighValue: z.boolean().default(false),
  })
  .strict();
export type PlaceOrderInput = z.infer<typeof placeOrderSchema>;

export const cancelOrderSchema = z
  .object({ reason: z.string().trim().max(200).optional() })
  .strict();

export const orderListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(10),
});

/** Order ids are UUIDs; the human-friendly code (TG-XXXXXX) is accepted too. */
export const orderRefSchema = z.union([
  z.uuid(),
  z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^TG-[0-9A-Z]{6}$/),
]);

export interface DeliveryAddressDto {
  label: string;
  line1: string;
  line2: string | null;
  area: string | null;
  city: City;
  pincode: string | null;
  /** false when the ETA is measured from the city centre (no saved coordinates). */
  exactLocation: boolean;
}

export interface OrderPreviewDto {
  /** Single-use, expires at `expiresAt`, bound to exactly this cart and profile. */
  confirmationId: string;
  expiresAt: string;
  restaurant: NonNullable<CartDto['restaurant']>;
  items: CartItemDto[];
  itemCount: number;
  subtotalRupees: number;
  totalRupees: number;
  etaMinutes: number;
  deliveryAddress: DeliveryAddressDto;
  budget: { limitRupees: number; overBudgetApproved: boolean } | null;
  requiresHighValueConfirmation: boolean;
}

export interface OrderItemDto {
  dishId: string;
  name: string;
  quantity: number;
  unitPriceRupees: number;
  lineTotalRupees: number;
  vegType: VegType;
  jainFriendly: boolean;
  allergens: Allergen[];
}

export interface OrderStatusEventDto {
  from: OrderStatus | null;
  to: OrderStatus;
  actor: 'USER' | 'SIMULATOR' | 'SYSTEM';
  at: string;
}

export interface OrderSummaryDto {
  id: string;
  code: string;
  status: OrderStatus;
  restaurant: { id: string; name: string; cuisine: string; city: City };
  itemCount: number;
  totalRupees: number;
  placedAt: string;
  estimatedDeliveryAt: string;
}

export interface OrderDto extends OrderSummaryDto {
  items: OrderItemDto[];
  subtotalRupees: number;
  etaMinutes: number;
  deliveryAddress: DeliveryAddressDto;
  cancellable: boolean;
  deliveredAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  history: OrderStatusEventDto[];
}

export interface ReorderResultDto {
  cart: CartDto;
  /** Items from the old order that were left out, and why (e.g. now unsafe or unavailable). */
  skipped: Array<{ dishId: string; name: string; code: string; message: string }>;
}
