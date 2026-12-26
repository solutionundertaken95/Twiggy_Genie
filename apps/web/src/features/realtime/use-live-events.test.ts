import { describe, expect, it } from 'vitest';
import { queriesToRefresh } from './use-live-events';

describe('queriesToRefresh', () => {
  it('refreshes the cart on cart.updated', () => {
    expect(queriesToRefresh({ type: 'cart.updated' })).toEqual([['cart']]);
  });
  it('refreshes one order and the list on a status change', () => {
    expect(queriesToRefresh({ type: 'order.status', orderId: 'o1', status: 'PREPARING' })).toEqual([
      ['order', 'o1'],
      ['orders'],
    ]);
  });
});
