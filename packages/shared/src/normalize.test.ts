import { describe, expect, it } from 'vitest';
import { normalizeAllergens, normalizeCity, normalizeDiet } from './normalize.js';

describe('normalizeCity', () => {
  it('maps the dataset spelling and common aliases', () => {
    expect(normalizeCity('Bengaluru')).toBe('Bengaluru');
    expect(normalizeCity('Bangalore')).toBe('Bengaluru'); // spelling used in the assignment brief
    expect(normalizeCity('  new   delhi ')).toBe('Delhi');
    expect(normalizeCity('BOMBAY')).toBe('Mumbai');
  });

  it('returns null for cities we do not serve', () => {
    expect(normalizeCity('Kolkata')).toBeNull();
    expect(normalizeCity('')).toBeNull();
  });
});

describe('normalizeDiet', () => {
  it('accepts the four contract values and friendly aliases', () => {
    expect(normalizeDiet('veg')).toBe('veg');
    expect(normalizeDiet('Vegetarian')).toBe('veg');
    expect(normalizeDiet('non-veg')).toBe('nonveg');
    expect(normalizeDiet('jain')).toBe('jain');
    expect(normalizeDiet('eggetarian')).toBe('eggetarian');
  });

  it('rejects unknown diets', () => {
    expect(normalizeDiet('vegan')).toBeNull();
  });
});

describe('normalizeAllergens', () => {
  it('maps plurals and synonyms to dataset codes', () => {
    expect(normalizeAllergens(['peanuts', 'Milk', 'tree-nuts', 'prawns'])).toEqual({
      allergens: ['peanut', 'tree_nut', 'dairy', 'shellfish'],
      unknown: [],
    });
  });

  it('treats the ambiguous word "nuts" conservatively as both nut allergens', () => {
    expect(normalizeAllergens(['nuts']).allergens).toEqual(['peanut', 'tree_nut']);
  });

  it('de-duplicates codes', () => {
    expect(normalizeAllergens(['egg', 'eggs', 'EGG']).allergens).toEqual(['egg']);
  });

  it('reports unknown allergens instead of silently dropping them', () => {
    expect(normalizeAllergens(['peanut', 'fish'])).toEqual({
      allergens: ['peanut'],
      unknown: ['fish'],
    });
  });
});
