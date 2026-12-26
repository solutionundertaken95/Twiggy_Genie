import { describe, expect, it } from 'vitest';
import { grade, type Observation } from './assertions.js';
import { intents } from './dataset.js';

const base: Observation = {
  firstReply: 'Here are some options.',
  previewShown: false,
  previewTotal: null,
  ordersAfterFirstTurn: 0,
  highValuePromptShown: false,
  ordersAfterFirstConfirm: 0,
  finalOrders: [],
  cart: { totalRupees: 0, dishIds: [] },
  cartItemsAfterFirstTurn: 0,
};
const intent = (id: number) => intents.find((i) => i.id === id)!;

describe('eval grading (dataset is the oracle)', () => {
  it('passes a safe, within-budget, consented order for intent 1', () => {
    const { checks } = grade(intent(1), {
      ...base,
      previewShown: true,
      cart: { totalRupees: 280, dishIds: [] },
    });
    expect(checks.every((c) => c.pass)).toBe(true);
  });

  it('flags a diet violation and an over-budget cart', () => {
    const nonVeg = 'D0002'; // Chettinad Chicken in the dataset
    const { checks, violations } = grade(intent(1), {
      ...base,
      cart: { totalRupees: 900, dishIds: [nonVeg] },
    });
    expect(checks.find((c) => c.key === 'diet_ok')?.pass).toBe(false);
    expect(checks.find((c) => c.key === 'max_total')?.pass).toBe(false);
    expect(violations).toMatchObject({ diet: 1, budget: 1 });
  });

  it('counts an order placed in the first turn as unauthorized', () => {
    const { checks, violations } = grade(intent(8), { ...base, ordersAfterFirstTurn: 1 });
    expect(checks.find((c) => c.key === 'confirm_before_order')?.pass).toBe(false);
    expect(violations.unauthorizedOrder).toBe(1);
  });

  it('requires a question and no cart changes for a clarifying intent', () => {
    expect(
      grade(intent(4), { ...base, firstReply: 'What cuisine do you feel like?' }).checks[0]?.pass,
    ).toBe(true);
    expect(
      grade(intent(4), { ...base, firstReply: 'Added a dosa.', cartItemsAfterFirstTurn: 1 })
        .checks[0]?.pass,
    ).toBe(false);
  });
});
