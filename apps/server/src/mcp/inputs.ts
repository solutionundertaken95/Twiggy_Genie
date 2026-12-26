import { z } from 'zod';
import {
  ALLERGENS,
  CITIES,
  MAX_ITEM_QUANTITY,
  normalizeAllergens,
  normalizeCity,
  type Allergen,
  type City,
} from '@twiggy/shared';
import { AppError, notFound } from '../lib/errors.js';

/**
 * Shared pieces of the tool input schemas, plus the normalisers handlers run on them.
 *
 * Input schemas stay deliberately plain (strings, numbers, enums) so they turn into clean
 * JSON Schema for any MCP client or LLM. Friendly normalisation ("Bangalore", "peanuts",
 * "r001") happens in the handler, where anything we can't map is rejected with a clear message.
 */

export const dishIdInput = z.string().min(1).max(20).describe('Dish id, e.g. D0001');
export const restaurantIdInput = z.string().min(1).max(20).describe('Restaurant id, e.g. R001');
export const quantityInput = z.number().int().min(1).max(MAX_ITEM_QUANTITY);
export const orderRefInput = z
  .string()
  .min(1)
  .max(64)
  .describe('Order id (UUID) or order code (TG-XXXXXX)');

export const allowOverBudgetInput = z
  .boolean()
  .optional()
  .describe(
    "Set true ONLY after the user explicitly agreed to spend more than their budget. Never set it on the user's behalf.",
  );

export const maxTotalInput = z
  .number()
  .positive()
  .max(100_000)
  .optional()
  .describe(
    'Optional spending cap for this conversation in rupees (e.g. the user said "under ₹500"). It can only tighten the profile budget, never loosen it.',
  );

export const cityInput = z
  .string()
  .max(40)
  .optional()
  .describe(`One of ${CITIES.join(', ')} ("Bangalore" is accepted). Defaults to the user's city.`);

export const allergenListInput = z
  .array(z.string().max(40))
  .max(20)
  .optional()
  .describe(
    `Extra allergens to avoid (${ALLERGENS.join(', ')}; aliases like "peanuts", "nuts", "milk" are accepted). The user's own allergens are always excluded anyway.`,
  );

function validationError(message: string): AppError {
  return new AppError(400, 'VALIDATION_ERROR', message);
}

export function parseCity(raw: string | undefined): City | undefined {
  if (raw === undefined || raw.trim() === '') return undefined;
  const city = normalizeCity(raw);
  if (!city) throw validationError(`Unsupported city "${raw}". Use one of: ${CITIES.join(', ')}`);
  return city;
}

export function parseAllergens(raw: string[] | undefined): Allergen[] | undefined {
  if (!raw || raw.length === 0) return undefined;
  const { allergens, unknown } = normalizeAllergens(raw);
  // Silently ignoring an allergen could hurt someone, so unknown values are an error.
  if (unknown.length > 0) {
    throw validationError(
      `Unknown allergen(s): ${unknown.join(', ')}. Supported: ${ALLERGENS.join(', ')}`,
    );
  }
  return allergens;
}

/** Accepts "r001" / " D0001 " and returns the canonical id, or a not-found error. */
export function parseDatasetId(raw: string, kind: 'restaurant' | 'dish'): string {
  const id = raw.trim().toUpperCase();
  const pattern = kind === 'restaurant' ? /^R\d{3}$/ : /^D\d{4}$/;
  if (!pattern.test(id)) {
    throw kind === 'restaurant'
      ? notFound(`Restaurant ${raw} does not exist (ids look like R001)`)
      : notFound(`Dish ${raw} does not exist (ids look like D0001)`);
  }
  return id;
}

/**
 * Rounds DOWN to whole paise, so an odd value like 499.999 can only make the cap stricter.
 * The tiny epsilon absorbs float error (19.99 * 100 = 1998.9999…).
 */
export function capToPaise(rupees: number | undefined): number | undefined {
  return rupees === undefined ? undefined : Math.floor(rupees * 100 + 1e-6);
}
