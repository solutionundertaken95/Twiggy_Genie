import { z } from 'zod';
import { CITIES, DIETS, ALLERGENS } from './domain.js';
import { normalizeAllergens, normalizeCity, normalizeDiet } from './normalize.js';

/**
 * Request schemas shared by the server (validation) and the web app (forms).
 * Inputs are normalised ("Bangalore" → "Bengaluru", "peanuts" → "peanut") and anything
 * we cannot map is rejected with a message listing the supported values.
 */

export const cityInputSchema = z.string().transform((value, ctx) => {
  const city = normalizeCity(value);
  if (!city) {
    ctx.addIssue({ code: 'custom', message: `Unsupported city. Use one of: ${CITIES.join(', ')}` });
    return z.NEVER;
  }
  return city;
});

export const dietInputSchema = z.string().transform((value, ctx) => {
  const diet = normalizeDiet(value);
  if (!diet) {
    ctx.addIssue({ code: 'custom', message: `Unsupported diet. Use one of: ${DIETS.join(', ')}` });
    return z.NEVER;
  }
  return diet;
});

export const allergenListInputSchema = z
  .array(z.string().max(40))
  .max(20)
  .transform((values, ctx) => {
    const { allergens, unknown } = normalizeAllergens(values);
    if (unknown.length > 0) {
      // Rejecting is the safe choice: silently ignoring an allergen could cause harm.
      ctx.addIssue({
        code: 'custom',
        message: `Unknown allergen(s): ${unknown.join(', ')}. Supported: ${ALLERGENS.join(', ')}`,
      });
      return z.NEVER;
    }
    return allergens;
  });

/** Rupee amount with at most two decimals (budgets). */
const rupeeAmountSchema = z
  .number()
  .positive()
  .max(1_00_000)
  .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6, {
    message: 'Use at most two decimal places',
  });

/** POST /api/eval/token — official evaluation contract. Unknown extra keys are ignored. */
export const evalTokenRequestSchema = z.object({
  diet: dietInputSchema,
  allergens: allergenListInputSchema.default([]),
  city: cityInputSchema,
  budget: rupeeAmountSchema.nullish(),
});
export type EvalTokenRequest = z.infer<typeof evalTokenRequestSchema>;

/** PATCH /api/me/profile — every field optional; city + diet are required the first time (checked in the service). */
export const updateProfileSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    city: cityInputSchema,
    diet: dietInputSchema,
    allergens: allergenListInputSchema,
    budgetRupees: rupeeAmountSchema.nullable(),
    maxSpiceLevel: z.number().int().min(0).max(5).nullable(),
    preferredCuisines: z.array(z.string().trim().min(1).max(40)).max(8),
  })
  .partial()
  .strict();
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;

const coordinatesShape = {
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
};

const addressFields = z.object({
  label: z.string().trim().min(1).max(40),
  line1: z.string().trim().min(1).max(200),
  line2: z.string().trim().max(200).nullish(),
  area: z.string().trim().max(100).nullish(),
  city: cityInputSchema,
  pincode: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Pincode must be 6 digits')
    .nullish(),
  lat: coordinatesShape.lat.nullish(),
  lng: coordinatesShape.lng.nullish(),
  isDefault: z.boolean().optional(),
});

const bothOrNeitherCoordinate = (value: { lat?: number | null; lng?: number | null }) =>
  (value.lat == null) === (value.lng == null);
const coordinateMessage = { message: 'Provide both lat and lng, or neither', path: ['lat'] };

export const createAddressSchema = addressFields
  .strict()
  .refine(bothOrNeitherCoordinate, coordinateMessage);
export type CreateAddressInput = z.infer<typeof createAddressSchema>;

export const updateAddressSchema = addressFields
  .partial()
  .strict()
  .refine(bothOrNeitherCoordinate, coordinateMessage);
export type UpdateAddressInput = z.infer<typeof updateAddressSchema>;
