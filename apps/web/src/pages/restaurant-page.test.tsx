import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { emptyCart, json, mockApi, onboardedProfile, signedInUser } from '@/test/mock-api';
import { renderAt } from '@/test/render';

const dish = (over: Record<string, unknown>) => ({
  restaurantId: 'R001',
  baseName: 'Paneer Tikka',
  variant: null,
  vegType: 'veg',
  jainFriendly: false,
  spiceLevel: 2,
  allergens: [],
  priceRupees: 250,
  prepMinutes: 15,
  etaMinutes: 32,
  rating: 4.3,
  isAvailable: true,
  safety: { safe: true, reasons: [] },
  ...over,
});

const menu = {
  restaurant: {
    id: 'R001',
    name: 'Spice Route',
    city: 'Bengaluru',
    cuisine: 'North Indian',
    rating: 4.4,
    priceBand: 2,
    openHours: '10:00-23:00',
    isOpen: true,
    acceptingOrders: true,
    distanceKm: 3.2,
    etaMinutes: 32,
    priceRangeRupees: { min: 150, max: 400 },
    description: null,
    dishCount: 25,
  },
  dishes: [
    dish({ id: 'D0001', name: 'Paneer Tikka' }),
    dish({
      id: 'D0002',
      name: 'Paneer Tikka (Peanut Masala)',
      allergens: ['peanut'],
      safety: {
        safe: false,
        reasons: [
          { code: 'ALLERGEN_VIOLATION', message: 'Contains peanut, which you are allergic to.' },
        ],
      },
    }),
  ],
  hiddenUnsafeCount: 3,
};

function mockSignedIn(onAdd: (body: Record<string, unknown>) => Response) {
  return mockApi({
    'GET /api/auth/get-session': () => json({ user: signedInUser }),
    'GET /api/me/profile': () => json({ data: onboardedProfile }),
    'GET /api/restaurants/R001/menu': () => json({ data: menu }),
    'GET /api/cart': () => json({ data: emptyCart }),
    'POST /api/cart/items': (_url, init) =>
      onAdd(JSON.parse(init?.body as string) as Record<string, unknown>),
    'GET /api/health': () => json({ data: { status: 'ok', version: '0.1.0' } }),
  });
}

describe('restaurant menu', () => {
  it('shows safety: hidden-dish count, and unsafe dishes disabled with the reason', async () => {
    mockSignedIn(() => json({ data: emptyCart }));
    renderAt('/restaurants/R001');

    expect(await screen.findByRole('heading', { name: 'Spice Route' })).toBeInTheDocument();
    expect(screen.getByText(/3 dishes are hidden/)).toBeInTheDocument();
    expect(screen.getByText('Contains peanut, which you are allergic to.')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Add Paneer Tikka (Peanut Masala) to cart' }),
    ).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Add Paneer Tikka to cart' })).toBeEnabled();
  });

  it('asks before replacing a cart from another restaurant, then retries with replaceCart', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    mockSignedIn((body) => {
      bodies.push(body);
      return body.replaceCart
        ? json({ data: { ...emptyCart, itemCount: 1 } })
        : json(
            {
              error: {
                code: 'CART_RESTAURANT_CONFLICT',
                message: 'Your cart has dishes from Dosa Corner.',
              },
            },
            409,
          );
    });
    renderAt('/restaurants/R001');

    fireEvent.click(await screen.findByRole('button', { name: 'Add Paneer Tikka to cart' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(/Dosa Corner/)).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Start new cart' }));
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[0]).toEqual({ dishId: 'D0001' });
    expect(bodies[1]).toEqual({ dishId: 'D0001', replaceCart: true });
  });
});
