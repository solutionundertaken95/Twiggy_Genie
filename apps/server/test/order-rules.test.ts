import { describe, expect, it } from 'vitest';
import { itemsFingerprint } from '../src/modules/orders/checkout.service.js';
import {
  checkDishOrderable,
  effectiveBudgetPaise,
  evaluateCart,
  type OrderingDish,
  type Orderer,
} from '../src/safety/order-rules.js';

const restaurant = {
  name: 'Test Kitchen',
  city: 'Bengaluru' as const,
  isOpen: true,
  openMinute: 600,
  closeMinute: 1380,
};
const dish = (overrides: Partial<OrderingDish> = {}): OrderingDish => ({
  id: 'D0001',
  name: 'Masala Dosa',
  vegType: 'veg',
  jainFriendly: true,
  allergens: [],
  isAvailable: true,
  restaurant,
  ...overrides,
});
const vegPeanut: Orderer = { city: 'Bengaluru', diner: { diet: 'veg', allergens: ['peanut'] } };
const noon = new Date('2026-12-25T06:30:00Z'); // 12:00 IST

describe('checkDishOrderable', () => {
  it('accepts a safe, available dish from an open restaurant in the user’s city', () => {
    expect(checkDishOrderable(vegPeanut, dish(), noon, true)).toBeNull();
  });

  it('reports the right rule for each failure, in a fixed order', () => {
    const cases: Array<[Partial<OrderingDish>, string]> = [
      [{ restaurant: { ...restaurant, city: 'Mumbai' } }, 'OUT_OF_DELIVERY_AREA'],
      [{ restaurant: { ...restaurant, isOpen: false } }, 'RESTAURANT_CLOSED'],
      [{ isAvailable: false }, 'DISH_UNAVAILABLE'],
      [{ vegType: 'egg' }, 'DIET_VIOLATION'],
      [{ allergens: ['peanut', 'dairy'] }, 'ALLERGEN_VIOLATION'],
      // Several problems: the closed restaurant is reported before the diet problem.
      [{ restaurant: { ...restaurant, isOpen: false }, vegType: 'nonveg' }, 'RESTAURANT_CLOSED'],
    ];
    for (const [overrides, code] of cases) {
      expect(checkDishOrderable(vegPeanut, dish(overrides), noon, false)?.code).toBe(code);
    }
  });

  it('only enforces opening hours when the setting is on', () => {
    const lateNight = new Date('2026-12-25T19:30:00Z'); // 01:00 IST, R001-style 10:00–23:00
    expect(checkDishOrderable(vegPeanut, dish(), lateNight, false)).toBeNull();
    expect(checkDishOrderable(vegPeanut, dish(), lateNight, true)?.code).toBe('RESTAURANT_CLOSED');
  });

  it('evaluateCart lists one violation per failing dish', () => {
    const violations = evaluateCart(
      vegPeanut,
      [
        dish(),
        dish({ id: 'D0002', vegType: 'nonveg' }),
        dish({ id: 'D0003', allergens: ['peanut'] }),
      ],
      noon,
      false,
    );
    expect(violations.map((v) => [v.dishId, v.code])).toEqual([
      ['D0002', 'DIET_VIOLATION'],
      ['D0003', 'ALLERGEN_VIOLATION'],
    ]);
  });
});

describe('effectiveBudgetPaise', () => {
  it('takes the stricter of the profile budget and a conversation cap', () => {
    expect(effectiveBudgetPaise(null)).toBeNull();
    expect(effectiveBudgetPaise(50_000)).toBe(50_000);
    expect(effectiveBudgetPaise(50_000, 30_000)).toBe(30_000);
    expect(effectiveBudgetPaise(30_000, 50_000)).toBe(30_000); // a cap can never loosen the budget
    expect(effectiveBudgetPaise(null, 40_000)).toBe(40_000);
  });
});

describe('itemsFingerprint', () => {
  const a = { dishId: 'D0001', quantity: 2, unitPricePaise: 34_300 };
  const b = { dishId: 'D0005', quantity: 1, unitPricePaise: 28_600 };

  it('ignores line order but changes with any dish, quantity or price change', () => {
    expect(itemsFingerprint([a, b])).toBe(itemsFingerprint([b, a]));
    expect(itemsFingerprint([a, b])).not.toBe(itemsFingerprint([{ ...a, quantity: 3 }, b]));
    expect(itemsFingerprint([a, b])).not.toBe(
      itemsFingerprint([{ ...a, unitPricePaise: 34_400 }, b]),
    );
    expect(itemsFingerprint([a, b])).not.toBe(itemsFingerprint([a]));
    expect(itemsFingerprint([a])).toMatch(/^[0-9a-f]{64}$/);
  });
});
