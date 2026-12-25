import { z } from 'zod';
import { ALLERGENS, CITIES, VEG_TYPES, type Allergen, type City, type VegType } from './domain.js';
import { cityInputSchema } from './schemas.js';

// ─────────────── Query schemas (query-string values arrive as strings) ───────────────

const booleanParam = z.enum(['true', 'false']).transform((value) => value === 'true');

/** "peanut,tree_nut" or ["peanut","tree_nut"] → ["peanut","tree_nut"]. Only dataset codes are accepted. */
const allergenListParam = z
  .union([z.string(), z.array(z.string())])
  .transform((value) =>
    (Array.isArray(value) ? value : value.split(',')).map((s) => s.trim()).filter(Boolean),
  )
  .pipe(z.array(z.enum(ALLERGENS)).max(ALLERGENS.length));

export const SPICE_PRESETS = {
  mild: { min: 0, max: 1 },
  medium: { min: 2, max: 3 },
  spicy: { min: 3, max: 5 },
} as const;
export type SpicePreset = keyof typeof SPICE_PRESETS;

export const RESTAURANT_SORTS = ['relevance', 'rating', 'price', 'eta'] as const;
export type RestaurantSort = (typeof RESTAURANT_SORTS)[number];

/** Filters shared by restaurant search, dish search and menus. */
const dishFilterShape = {
  q: z.string().trim().min(1).max(80).optional(),
  maxPrice: z.coerce.number().positive().max(100_000).optional(),
  minSpice: z.coerce.number().int().min(0).max(5).optional(),
  maxSpice: z.coerce.number().int().min(0).max(5).optional(),
  spice: z.enum(Object.keys(SPICE_PRESETS) as [SpicePreset, ...SpicePreset[]]).optional(),
  vegType: z.enum(VEG_TYPES).optional(),
  excludeAllergens: allergenListParam.optional(),
  /** When signed in: count only dishes compatible with the user's diet and allergens. Default true. */
  safeOnly: booleanParam.optional(),
};

export const restaurantSearchQuerySchema = z.object({
  ...dishFilterShape,
  city: cityInputSchema.optional(),
  cuisine: z.string().trim().min(1).max(40).optional(),
  minRating: z.coerce.number().min(0).max(5).optional(),
  maxEta: z.coerce.number().int().positive().max(240).optional(),
  openOnly: booleanParam.optional(),
  sort: z.enum(RESTAURANT_SORTS).default('relevance'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(12),
});
export type RestaurantSearchQuery = z.infer<typeof restaurantSearchQuerySchema>;

export const dishSearchQuerySchema = z.object({
  ...dishFilterShape,
  city: cityInputSchema.optional(),
  cuisine: z.string().trim().min(1).max(40).optional(),
  maxEta: z.coerce.number().int().positive().max(240).optional(),
  openOnly: booleanParam.optional(),
  sort: z.enum(['relevance', 'rating', 'price', 'eta']).default('relevance'),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type DishSearchQuery = z.infer<typeof dishSearchQuerySchema>;

export const menuQuerySchema = z.object(dishFilterShape);
export type MenuQuery = z.infer<typeof menuQuerySchema>;

// ─────────────── Response DTOs (money in rupees) ───────────────

export type SafetyReasonCode = 'DIET_VIOLATION' | 'ALLERGEN_VIOLATION';

export interface SafetyReason {
  code: SafetyReasonCode;
  message: string;
  allergens?: Allergen[];
}

/** null when the caller is anonymous or not onboarded (nothing to check against). */
export interface DishSafety {
  safe: boolean;
  reasons: SafetyReason[];
}

export interface DishDto {
  id: string;
  restaurantId: string;
  name: string;
  baseName: string;
  variant: string | null;
  vegType: VegType;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: Allergen[];
  priceRupees: number;
  prepMinutes: number;
  /** prep time + travel time to the caller's delivery location */
  etaMinutes: number;
  rating: number;
  isAvailable: boolean;
  safety: DishSafety | null;
}

export interface RestaurantSummaryDto {
  id: string;
  name: string;
  city: City;
  cuisine: string;
  rating: number;
  priceBand: number;
  openHours: string;
  isOpen: boolean;
  /** isOpen AND (when enforced) within opening hours — i.e. an order would be accepted now. */
  acceptingOrders: boolean;
  distanceKm: number;
  /** Fastest delivery among the matching dishes. */
  etaMinutes: number;
  matchingDishCount: number;
  priceRangeRupees: { min: number; max: number } | null;
  topMatches: DishDto[];
}

export interface RestaurantDetailDto extends Omit<
  RestaurantSummaryDto,
  'topMatches' | 'matchingDishCount'
> {
  /** Untrusted dataset text. null when it was flagged as containing instructions. */
  description: string | null;
  dishCount: number;
}

export interface Page<T> {
  items: T[];
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
}

export interface MenuDto {
  restaurant: RestaurantDetailDto;
  dishes: DishDto[];
  /** Dishes hidden because they conflict with the caller's diet or allergens. */
  hiddenUnsafeCount: number;
}

export interface DishWithRestaurantDto extends DishDto {
  restaurant: Pick<
    RestaurantSummaryDto,
    'id' | 'name' | 'cuisine' | 'rating' | 'acceptingOrders' | 'distanceKm'
  >;
}

export interface CatalogMetaDto {
  cities: readonly City[];
  cuisines: string[];
  allergens: Array<{ code: Allergen; label: string }>;
  diets: readonly string[];
}

export const SUPPORTED_CITIES = CITIES;
