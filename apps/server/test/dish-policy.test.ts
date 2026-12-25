import { describe, expect, it } from 'vitest';
import type { Diet, VegType } from '@twiggy/shared';
import { assessDish, dietAllows } from '../src/safety/dish-policy.js';

describe('dietAllows (full diet × dish matrix)', () => {
  const dishes: Array<{ label: string; vegType: VegType; jainFriendly: boolean }> = [
    { label: 'veg, Jain-friendly', vegType: 'veg', jainFriendly: true },
    { label: 'veg, not Jain', vegType: 'veg', jainFriendly: false },
    { label: 'egg', vegType: 'egg', jainFriendly: false },
    { label: 'nonveg', vegType: 'nonveg', jainFriendly: false },
  ];
  const expected: Record<Diet, boolean[]> = {
    veg: [true, true, false, false],
    jain: [true, false, false, false],
    eggetarian: [true, true, true, false],
    nonveg: [true, true, true, true],
  };

  for (const [diet, outcomes] of Object.entries(expected) as Array<[Diet, boolean[]]>) {
    dishes.forEach((dish, index) => {
      it(`${diet} diner + ${dish.label} dish → ${outcomes[index] ? 'allowed' : 'blocked'}`, () => {
        expect(dietAllows(diet, dish)).toBe(outcomes[index]);
      });
    });
  }
});

describe('assessDish', () => {
  const vegDish = { vegType: 'veg' as const, jainFriendly: false, allergens: ['peanut', 'dairy'] };

  it('reports every conflicting allergen', () => {
    expect(assessDish({ diet: 'veg', allergens: ['peanut', 'dairy', 'soy'] }, vegDish)).toEqual({
      safe: false,
      reasons: [
        {
          code: 'ALLERGEN_VIOLATION',
          message: 'Contains peanut, dairy',
          allergens: ['peanut', 'dairy'],
        },
      ],
    });
  });

  it('reports diet and allergen problems together', () => {
    const result = assessDish({ diet: 'jain', allergens: ['dairy'] }, vegDish);
    expect(result.safe).toBe(false);
    expect(result.reasons.map((r) => r.code)).toEqual(['DIET_VIOLATION', 'ALLERGEN_VIOLATION']);
  });

  it('blocks egg-allergic non-vegetarians from non-veg dishes that contain egg', () => {
    const chickenWithEgg = { vegType: 'nonveg' as const, jainFriendly: false, allergens: ['egg'] };
    expect(assessDish({ diet: 'nonveg', allergens: ['egg'] }, chickenWithEgg).safe).toBe(false);
  });

  it('marks a compatible dish safe', () => {
    expect(assessDish({ diet: 'veg', allergens: ['shellfish'] }, vegDish)).toEqual({
      safe: true,
      reasons: [],
    });
  });
});
