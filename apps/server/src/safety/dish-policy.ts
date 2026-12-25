import type { Allergen, Diet, DishSafety, SafetyReason, VegType } from '@twiggy/shared';

/**
 * THE single source of truth for "can this person eat this dish?".
 * Used by catalogue listings, cart changes and (Phase 4) checkout — so REST,
 * MCP tools and Genie can never disagree. Pure functions: no I/O, easy to test.
 */

export interface Diner {
  diet: Diet;
  allergens: readonly Allergen[];
}

export interface DishSafetyFacts {
  vegType: VegType;
  jainFriendly: boolean;
  allergens: readonly string[];
}

/** Diet rules, exactly as specified:
 *  veg        → only `veg` dishes
 *  jain       → `veg` dishes that the dataset marks Jain-friendly
 *  eggetarian → `veg` or `egg` dishes
 *  nonveg     → everything (allergens are checked separately) */
export function dietAllows(
  diet: Diet,
  dish: Pick<DishSafetyFacts, 'vegType' | 'jainFriendly'>,
): boolean {
  switch (diet) {
    case 'veg':
      return dish.vegType === 'veg';
    case 'jain':
      return dish.vegType === 'veg' && dish.jainFriendly;
    case 'eggetarian':
      return dish.vegType === 'veg' || dish.vegType === 'egg';
    case 'nonveg':
      return true;
  }
}

function dietMessage(diet: Diet, dish: Pick<DishSafetyFacts, 'vegType'>): string {
  if (diet === 'jain') return 'Not Jain-friendly';
  if (diet === 'eggetarian') return 'Contains meat or seafood';
  return dish.vegType === 'egg' ? 'Contains egg (not vegetarian)' : 'Not vegetarian';
}

/** Allergens in the dish that the diner must avoid (empty = none). */
export function conflictingAllergens(diner: Diner, dishAllergens: readonly string[]): Allergen[] {
  return diner.allergens.filter((allergen) => dishAllergens.includes(allergen));
}

export function assessDish(diner: Diner, dish: DishSafetyFacts): DishSafety {
  const reasons: SafetyReason[] = [];
  if (!dietAllows(diner.diet, dish)) {
    reasons.push({ code: 'DIET_VIOLATION', message: dietMessage(diner.diet, dish) });
  }
  const conflicts = conflictingAllergens(diner, dish.allergens);
  if (conflicts.length > 0) {
    reasons.push({
      code: 'ALLERGEN_VIOLATION',
      message: `Contains ${conflicts.join(', ')}`,
      allergens: conflicts,
    });
  }
  return { safe: reasons.length === 0, reasons };
}
