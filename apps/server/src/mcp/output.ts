import { z } from 'zod';
import {
  ALLERGENS,
  CITIES,
  ORDER_STATUSES,
  VEG_TYPES,
  type CartDto,
  type CartItemDto,
  type DeliveryAddressDto,
  type DishDto,
  type OrderDto,
  type OrderPreviewDto,
  type OrderSummaryDto,
  type RestaurantDetailDto,
  type RestaurantSummaryDto,
} from '@twiggy/shared';

/**
 * Output schemas for the MCP tools, plus mappers from our service DTOs.
 *
 * - snake_case and `*_rupees` field names, as in the tool plan (docs/PHASE_0_PLAN.md §8).
 * - Restaurant descriptions are deliberately absent from every schema. They are untrusted
 *   dataset text (8 contain prompt injections), and a field that doesn't exist can't leak.
 * - MCP clients validate `structuredContent` against these schemas, so each mapper builds
 *   exactly these fields: no extras, nothing missing.
 */

const allergen = z.enum(ALLERGENS);
const city = z.enum(CITIES);

// ─────────────── Dishes and restaurants ───────────────

export const dishOutput = z.object({
  dish_id: z.string(),
  name: z.string(),
  price_rupees: z.number(),
  veg_type: z.enum(VEG_TYPES),
  jain_friendly: z.boolean(),
  spice_level: z.number().int().describe('0 (none) to 5 (very hot)'),
  allergens: z.array(allergen),
  prep_minutes: z.number().int(),
  eta_minutes: z.number().int().describe('Preparation + travel time to the delivery address'),
  rating: z.number(),
  available: z.boolean(),
});

export function toDishOutput(dish: DishDto): z.infer<typeof dishOutput> {
  return {
    dish_id: dish.id,
    name: dish.name,
    price_rupees: dish.priceRupees,
    veg_type: dish.vegType,
    jain_friendly: dish.jainFriendly,
    spice_level: dish.spiceLevel,
    allergens: dish.allergens,
    prep_minutes: dish.prepMinutes,
    eta_minutes: dish.etaMinutes,
    rating: dish.rating,
    available: dish.isAvailable,
  };
}

const restaurantBase = {
  restaurant_id: z.string(),
  name: z.string(),
  cuisine: z.string(),
  city,
  rating: z.number(),
  price_band: z.number().int().describe('1 (budget) to 3 (premium)'),
  open_hours: z.string().describe('IST, e.g. 18:00-02:00 (wraps past midnight)'),
  is_open: z.boolean(),
  accepting_orders: z.boolean().describe('false = no order can be placed here right now'),
  distance_km: z.number(),
};

type RestaurantFacts = Pick<
  RestaurantSummaryDto,
  | 'id'
  | 'name'
  | 'cuisine'
  | 'city'
  | 'rating'
  | 'priceBand'
  | 'openHours'
  | 'isOpen'
  | 'acceptingOrders'
  | 'distanceKm'
>;

function restaurantBaseOf(r: RestaurantFacts) {
  return {
    restaurant_id: r.id,
    name: r.name,
    cuisine: r.cuisine,
    city: r.city,
    rating: r.rating,
    price_band: r.priceBand,
    open_hours: r.openHours,
    is_open: r.isOpen,
    accepting_orders: r.acceptingOrders,
    distance_km: r.distanceKm,
  };
}

const priceRange = z.object({ min: z.number(), max: z.number() }).nullable();

export const restaurantSearchResult = z.object({
  ...restaurantBase,
  eta_minutes: z.number().int().describe('Fastest delivery among the matching dishes'),
  matching_dish_count: z.number().int(),
  price_range_rupees: priceRange,
  top_matches: z.array(dishOutput).describe('Up to 3 matching dishes, safe for this user'),
});

export function toRestaurantSearchResult(
  r: RestaurantSummaryDto,
): z.infer<typeof restaurantSearchResult> {
  return {
    ...restaurantBaseOf(r),
    eta_minutes: r.etaMinutes,
    matching_dish_count: r.matchingDishCount,
    price_range_rupees: r.priceRangeRupees,
    top_matches: r.topMatches.map(toDishOutput),
  };
}

export const menuRestaurant = z.object(restaurantBase);

export function toMenuRestaurant(r: RestaurantDetailDto): z.infer<typeof menuRestaurant> {
  return restaurantBaseOf(r);
}

// ─────────────── Cart ───────────────

const cartItemOutput = z.object({
  dish_id: z.string(),
  name: z.string(),
  quantity: z.number().int(),
  unit_price_rupees: z.number(),
  line_total_rupees: z.number(),
  veg_type: z.enum(VEG_TYPES),
  jain_friendly: z.boolean(),
  spice_level: z.number().int(),
  allergens: z.array(allergen),
  available: z.boolean(),
  safe: z.boolean().nullable().describe('Checked against the profile; null = no profile yet'),
  safety_issues: z.array(z.string()),
});

function toCartItemOutput(item: CartItemDto): z.infer<typeof cartItemOutput> {
  return {
    dish_id: item.dishId,
    name: item.name,
    quantity: item.quantity,
    unit_price_rupees: item.unitPriceRupees,
    line_total_rupees: item.lineTotalRupees,
    veg_type: item.vegType,
    jain_friendly: item.jainFriendly,
    spice_level: item.spiceLevel,
    allergens: item.allergens,
    available: item.isAvailable,
    safe: item.safety ? item.safety.safe : null,
    safety_issues: item.safety?.reasons.map((r) => r.message) ?? [],
  };
}

const cartRestaurant = z.object({
  restaurant_id: z.string(),
  name: z.string(),
  cuisine: z.string(),
  city,
  accepting_orders: z.boolean(),
  distance_km: z.number(),
});

function toCartRestaurant(r: NonNullable<CartDto['restaurant']>): z.infer<typeof cartRestaurant> {
  return {
    restaurant_id: r.id,
    name: r.name,
    cuisine: r.cuisine,
    city: r.city,
    accepting_orders: r.acceptingOrders,
    distance_km: r.distanceKm,
  };
}

export const cartOutput = z.object({
  cart_version: z.number().int().describe('Changes on every cart edit'),
  restaurant: cartRestaurant.nullable(),
  items: z.array(cartItemOutput),
  item_count: z.number().int(),
  total_rupees: z.number().describe('No delivery fee or taxes: total = item subtotal'),
  eta_minutes: z.number().int().nullable(),
  budget: z
    .object({
      limit_rupees: z.number(),
      remaining_rupees: z.number(),
      exceeded: z.boolean(),
    })
    .nullable(),
  warnings: z.array(
    z.object({ code: z.string(), message: z.string(), dish_id: z.string().nullable() }),
  ),
});
export type CartOutput = z.infer<typeof cartOutput>;

export function toCartOutput(cart: CartDto): CartOutput {
  return {
    cart_version: cart.version,
    restaurant: cart.restaurant ? toCartRestaurant(cart.restaurant) : null,
    items: cart.items.map(toCartItemOutput),
    item_count: cart.itemCount,
    total_rupees: cart.totalRupees,
    eta_minutes: cart.etaMinutes,
    budget: cart.budget
      ? {
          limit_rupees: cart.budget.limitRupees,
          remaining_rupees: cart.budget.remainingRupees,
          exceeded: cart.budget.exceeded,
        }
      : null,
    warnings: cart.warnings.map((w) => ({
      code: w.code,
      message: w.message,
      dish_id: w.dishId ?? null,
    })),
  };
}

export function describeCart(cart: CartOutput): string {
  if (cart.items.length === 0) return 'The cart is empty.';
  const lines = cart.items.map((i) => `${i.quantity} × ${i.name} (₹${i.line_total_rupees})`);
  const warnings = cart.warnings.length
    ? ` Warnings: ${cart.warnings.map((w) => w.message).join('; ')}.`
    : '';
  return `Cart from ${cart.restaurant?.name ?? 'unknown'}: ${lines.join(', ')}. Total ₹${cart.total_rupees}.${warnings}`;
}

// ─────────────── Checkout and orders ───────────────

const deliveryAddress = z.object({
  label: z.string(),
  line1: z.string(),
  line2: z.string().nullable(),
  area: z.string().nullable(),
  city,
  pincode: z.string().nullable(),
  exact_location: z
    .boolean()
    .describe('false = ETA is measured from the city centre (no saved coordinates)'),
});

function toDeliveryAddress(a: DeliveryAddressDto): z.infer<typeof deliveryAddress> {
  return {
    label: a.label,
    line1: a.line1,
    // Orders store the address as JSON; `?? null` keeps old rows schema-valid.
    line2: a.line2 ?? null,
    area: a.area ?? null,
    city: a.city,
    pincode: a.pincode ?? null,
    exact_location: a.exactLocation ?? false,
  };
}

export const previewOutput = z.object({
  confirmation_id: z.string().describe('Single use; pass it to place_order after the user agrees'),
  expires_at: z.string(),
  restaurant: cartRestaurant,
  items: z.array(cartItemOutput),
  item_count: z.number().int(),
  total_rupees: z.number(),
  eta_minutes: z.number().int(),
  delivery_address: deliveryAddress,
  budget: z.object({ limit_rupees: z.number(), over_budget_approved: z.boolean() }).nullable(),
  requires_high_value_confirmation: z.boolean(),
  next_step: z.string(),
});

export function toPreviewOutput(p: OrderPreviewDto): z.infer<typeof previewOutput> {
  return {
    confirmation_id: p.confirmationId,
    expires_at: p.expiresAt,
    restaurant: toCartRestaurant(p.restaurant),
    items: p.items.map(toCartItemOutput),
    item_count: p.itemCount,
    total_rupees: p.totalRupees,
    eta_minutes: p.etaMinutes,
    delivery_address: toDeliveryAddress(p.deliveryAddress),
    budget: p.budget
      ? { limit_rupees: p.budget.limitRupees, over_budget_approved: p.budget.overBudgetApproved }
      : null,
    requires_high_value_confirmation: p.requiresHighValueConfirmation,
    next_step: p.requiresHighValueConfirmation
      ? `Show this summary and get the user's explicit approval, then call place_order. Because the total is above ₹2,000, the server will ask for a second confirmation of the amount.`
      : `Show this summary and get the user's explicit approval, then call place_order with this confirmation_id.`,
  };
}

export const orderOutput = z.object({
  order_id: z.string(),
  code: z.string().describe('Human-friendly order code, e.g. TG-7K2M9Q'),
  status: z.enum(ORDER_STATUSES),
  restaurant: z.object({ restaurant_id: z.string(), name: z.string(), city }),
  items: z.array(
    z.object({
      dish_id: z.string(),
      name: z.string(),
      quantity: z.number().int(),
      unit_price_rupees: z.number(),
      line_total_rupees: z.number(),
    }),
  ),
  item_count: z.number().int(),
  total_rupees: z.number(),
  eta_minutes: z.number().int(),
  placed_at: z.string(),
  estimated_delivery_at: z.string(),
  delivered_at: z.string().nullable(),
  cancelled_at: z.string().nullable(),
  cancel_reason: z.string().nullable(),
  can_cancel: z.boolean().describe('Only PLACED or ACCEPTED orders can be cancelled'),
  timeline: z.array(z.object({ status: z.enum(ORDER_STATUSES), at: z.string() })),
  delivery_address: deliveryAddress,
});
export type OrderOutput = z.infer<typeof orderOutput>;

export function toOrderOutput(o: OrderDto): OrderOutput {
  return {
    order_id: o.id,
    code: o.code,
    status: o.status,
    restaurant: {
      restaurant_id: o.restaurant.id,
      name: o.restaurant.name,
      city: o.restaurant.city,
    },
    items: o.items.map((i) => ({
      dish_id: i.dishId,
      name: i.name,
      quantity: i.quantity,
      unit_price_rupees: i.unitPriceRupees,
      line_total_rupees: i.lineTotalRupees,
    })),
    item_count: o.itemCount,
    total_rupees: o.totalRupees,
    eta_minutes: o.etaMinutes,
    placed_at: o.placedAt,
    estimated_delivery_at: o.estimatedDeliveryAt,
    delivered_at: o.deliveredAt,
    cancelled_at: o.cancelledAt,
    cancel_reason: o.cancelReason,
    can_cancel: o.cancellable,
    timeline: o.history.map((h) => ({ status: h.to, at: h.at })),
    delivery_address: toDeliveryAddress(o.deliveryAddress),
  };
}

export const orderSummaryOutput = z.object({
  order_id: z.string(),
  code: z.string(),
  status: z.enum(ORDER_STATUSES),
  restaurant_id: z.string(),
  restaurant_name: z.string(),
  item_count: z.number().int(),
  total_rupees: z.number(),
  placed_at: z.string(),
  estimated_delivery_at: z.string(),
});

export function toOrderSummaryOutput(o: OrderSummaryDto): z.infer<typeof orderSummaryOutput> {
  return {
    order_id: o.id,
    code: o.code,
    status: o.status,
    restaurant_id: o.restaurant.id,
    restaurant_name: o.restaurant.name,
    item_count: o.itemCount,
    total_rupees: o.totalRupees,
    placed_at: o.placedAt,
    estimated_delivery_at: o.estimatedDeliveryAt,
  };
}
