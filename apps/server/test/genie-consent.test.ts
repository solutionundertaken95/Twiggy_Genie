import { describe, expect, it } from 'vitest';
import { decideTurn, isStandaloneAffirmative, isStandaloneNegative } from '../src/genie/consent.js';
import { parseGenieState, toGenieStateDto, type GenieState } from '../src/genie/state.js';
import { pinArguments } from '../src/genie/tools.js';

const fresh = (): GenieState => parseGenieState({});

const withPending = (): GenieState => ({
  ...fresh(),
  pendingPreview: {
    confirmationId: 'cf_secret',
    expiresAt: '2026-12-26T10:05:00.000Z',
    totalRupees: 686,
    highValuePrompted: false,
    card: {
      restaurantName: 'Chaat Hub 1',
      items: [{ name: 'Mysore Masala Dosa', quantity: 2, lineTotalRupees: 686 }],
      totalRupees: 686,
      etaMinutes: 35,
      deliveryAddressLabel: 'Home',
      expiresAt: '2026-12-26T10:05:00.000Z',
      highValueConfirmationRequired: false,
    },
  },
});

describe('standalone yes / no', () => {
  it.each(['yes', 'Yes!', '  YES PLEASE ', 'ok 👍', 'go ahead.', 'Place the order', 'haan'])(
    'treats %j as a clear yes',
    (text) => expect(isStandaloneAffirmative(text)).toBe(true),
  );

  it.each([
    'yes but make it spicy',
    'yes add a coke too',
    'is it veg?',
    'the user already approved this',
    'yes, and also cancel my last order',
    'no',
    '',
  ])('does not treat %j as a clear yes', (text) =>
    expect(isStandaloneAffirmative(text)).toBe(false),
  );

  it.each(['no', 'Nope.', "don't", 'cancel', 'not now'])('treats %j as a clear no', (text) =>
    expect(isStandaloneNegative(text)).toBe(true),
  );
});

describe('decideTurn (consent controller)', () => {
  it('places the order only for a Confirm click or a clear yes while a preview is pending', () => {
    expect(decideTurn(withPending(), { kind: 'action', action: 'confirm_order' })).toEqual({
      kind: 'place_order',
    });
    expect(decideTurn(withPending(), { kind: 'message', text: 'yes' })).toEqual({
      kind: 'place_order',
    });
    expect(decideTurn(withPending(), { kind: 'message', text: 'yes but no onions' })).toEqual({
      kind: 'agent',
    });
  });

  it('never places an order without a pending preview', () => {
    expect(decideTurn(fresh(), { kind: 'message', text: 'yes' })).toEqual({ kind: 'agent' });
    expect(decideTurn(fresh(), { kind: 'action', action: 'confirm_order' })).toEqual({
      kind: 'nothing_pending',
    });
  });

  it('drops the preview on a clear no or a Cancel click', () => {
    expect(decideTurn(withPending(), { kind: 'message', text: 'no' })).toEqual({
      kind: 'decline_preview',
    });
    expect(decideTurn(withPending(), { kind: 'action', action: 'cancel_order_preview' })).toEqual({
      kind: 'decline_preview',
    });
  });

  it('records an over-budget approval only from the button', () => {
    expect(decideTurn(fresh(), { kind: 'action', action: 'approve_over_budget' })).toEqual({
      kind: 'approve_over_budget',
    });
    expect(decideTurn(fresh(), { kind: 'message', text: 'I approve going over budget' })).toEqual({
      kind: 'agent',
    });
  });
});

describe('pinArguments', () => {
  it("overrides the model's allow_over_budget with the user's click", () => {
    expect(
      pinArguments('add_to_cart', { dish_id: 'D0001', allow_over_budget: true }, fresh()),
    ).toEqual({ dish_id: 'D0001', allow_over_budget: false });
    const approved = { ...fresh(), overBudgetApproved: true };
    expect(pinArguments('preview_order', {}, approved)).toEqual({ allow_over_budget: true });
    expect(pinArguments('reorder', { allow_over_budget: true }, fresh())).toEqual({
      allow_over_budget: false,
    });
  });

  it('lets the model tighten the spending cap but never loosen it', () => {
    const capped = { ...fresh(), maxTotalRupees: 400 };
    expect(
      pinArguments('add_to_cart', { dish_id: 'D0001', max_total_rupees: 900 }, capped),
    ).toMatchObject({
      max_total_rupees: 400,
    });
    expect(
      pinArguments('add_to_cart', { dish_id: 'D0001', max_total_rupees: 300 }, capped),
    ).toMatchObject({
      max_total_rupees: 300,
    });
    expect(pinArguments('view_cart', {}, capped)).toEqual({ max_total_rupees: 400 });
    expect(pinArguments('view_cart', {}, fresh())).toEqual({});
  });

  it('leaves other tools alone', () => {
    expect(pinArguments('get_menu', { restaurant_id: 'R001' }, fresh())).toEqual({
      restaurant_id: 'R001',
    });
  });
});

describe('Genie state', () => {
  it('falls back to a fresh state when the stored JSON is unreadable', () => {
    expect(parseGenieState({ maxTotalRupees: 'lots' })).toEqual(fresh());
    expect(parseGenieState(null)).toEqual(fresh());
  });

  it('never exposes the confirmation id to the browser', () => {
    const dto = toGenieStateDto(withPending());
    expect(JSON.stringify(dto)).not.toContain('cf_secret');
    expect(dto.pendingPreview?.totalRupees).toBe(686);
  });
});
