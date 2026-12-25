import { z } from 'zod';

/** Diet values accepted by the evaluation contract and stored on user profiles. */
export const DIETS = ['veg', 'nonveg', 'jain', 'eggetarian'] as const;
export const dietSchema = z.enum(DIETS);
export type Diet = z.infer<typeof dietSchema>;

/** Allergen codes exactly as they appear in the official dataset. */
export const ALLERGENS = [
  'peanut',
  'tree_nut',
  'dairy',
  'gluten',
  'soy',
  'egg',
  'shellfish',
] as const;
export const allergenSchema = z.enum(ALLERGENS);
export type Allergen = z.infer<typeof allergenSchema>;

/** Human-readable allergen names for the UI. */
export const ALLERGEN_LABELS: Record<Allergen, string> = {
  peanut: 'Peanut',
  tree_nut: 'Tree nuts',
  dairy: 'Dairy',
  gluten: 'Gluten',
  soy: 'Soy',
  egg: 'Egg',
  shellfish: 'Shellfish',
};

/** Dish classification from the dataset (`veg_type`). */
export const VEG_TYPES = ['veg', 'egg', 'nonveg'] as const;
export const vegTypeSchema = z.enum(VEG_TYPES);
export type VegType = z.infer<typeof vegTypeSchema>;

/** The six cities served, spelled as in the dataset. */
export const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'] as const;
export const citySchema = z.enum(CITIES);
export type City = z.infer<typeof citySchema>;

/** Mandatory order lifecycle, in order, followed by the terminal CANCELLED state. */
export const ORDER_STATUSES = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'CANCELLED',
] as const;
export const orderStatusSchema = z.enum(ORDER_STATUSES);
export type OrderStatus = z.infer<typeof orderStatusSchema>;

/** Orders whose total is strictly above this need a second, explicit confirmation. */
export const HIGH_VALUE_THRESHOLD_PAISE = 2_000_00;
