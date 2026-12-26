import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CartDto } from '@twiggy/shared';
import { createTestApp, evalToken, signUp, testPrisma } from './helpers.js';
import { findDish, hasAllergen, noAllergens } from './fixtures.js';

const { app, logLines } = createTestApp();
const prisma = testPrisma();
afterAll(() => prisma.$disconnect());

const as = (token: string) => ({
  get: () => request(app).get('/api/cart').set('Authorization', `Bearer ${token}`),
  add: (body: Record<string, unknown>) =>
    request(app).post('/api/cart/items').set('Authorization', `Bearer ${token}`).send(body),
  patch: (dishId: string, quantity: unknown) =>
    request(app)
      .patch(`/api/cart/items/${dishId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ quantity }),
  remove: (dishId: string) =>
    request(app).delete(`/api/cart/items/${dishId}`).set('Authorization', `Bearer ${token}`),
  replace: (dishId: string, newDishId: string) =>
    request(app)
      .post(`/api/cart/items/${dishId}/replace`)
      .set('Authorization', `Bearer ${token}`)
      .send({ newDishId }),
  clear: () => request(app).delete('/api/cart').set('Authorization', `Bearer ${token}`),
});
const user = async (body: Record<string, unknown>) => as(await evalToken(app, body));
const cartOf = (res: request.Response) => res.body.data as CartDto;

// Real dataset dishes (Bengaluru, open restaurants) looked up once.
let vegSafe: Awaited<ReturnType<typeof findDish>>;
let vegSafe2: Awaited<ReturnType<typeof findDish>>;
let nonveg: Awaited<ReturnType<typeof findDish>>;
beforeAll(async () => {
  vegSafe = await findDish(prisma, { id: 'D0001' }); // R001, veg, no allergens, ₹343
  vegSafe2 = await findDish(prisma, {
    restaurantId: 'R001',
    vegType: 'veg',
    jainFriendly: true,
    ...noAllergens,
  });
  nonveg = await findDish(prisma, { restaurantId: 'R001', vegType: 'nonveg' });
});

describe('cart basics', () => {
  it('requires authentication and an onboarded profile', async () => {
    await request(app).get('/api/cart').expect(401);
    const { agent } = await signUp(app);
    const res = await agent
      .post('/api/cart/items')
      .set('Origin', 'http://localhost:5173')
      .send({ dishId: 'D0001' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PROFILE_REQUIRED');
  });

  it('starts empty, adds items, merges quantities and totals in exact rupees', async () => {
    const u = await user({ diet: 'veg', allergens: [], city: 'Bengaluru' });
    const empty = cartOf(await u.get().expect(200));
    expect(empty).toMatchObject({
      items: [],
      itemCount: 0,
      totalRupees: 0,
      restaurant: null,
      etaMinutes: null,
    });

    const first = cartOf(await u.add({ dishId: vegSafe.id }).expect(201));
    expect(first.restaurant?.id).toBe('R001');
    expect(first.version).toBe(empty.version + 1);

    const merged = cartOf(await u.add({ dishId: vegSafe.id, quantity: 2 }).expect(201));
    expect(merged.items).toHaveLength(1);
    expect(merged.items[0]?.quantity).toBe(3);

    const both = cartOf(await u.add({ dishId: vegSafe2.id, quantity: 2 }).expect(201));
    const expectedPaise = vegSafe.pricePaise * 3 + vegSafe2.pricePaise * 2;
    expect(both.subtotalRupees).toBe(expectedPaise / 100);
    expect(both.totalRupees).toBe(both.subtotalRupees); // no fees or taxes
    expect(both.itemCount).toBe(5);
    expect(both.etaMinutes).toBeGreaterThan(0);
    expect(both.warnings).toEqual([]);
    expect(both.version).toBe(first.version + 2);

    // DB is the source of truth.
    const row = await prisma.cartItem.findFirst({
      where: { cart: { id: both.id }, dishId: vegSafe.id },
    });
    expect(row?.quantity).toBe(3);
  });

  it('validates quantities and dish ids', async () => {
    const u = await user({ diet: 'nonveg', city: 'Bengaluru' });
    for (const quantity of [0, 21, 1.5, -1, '2']) {
      const res = await u.add({ dishId: vegSafe.id, quantity });
      expect(res.status, String(quantity)).toBe(400);
    }
    expect((await u.add({ dishId: 'D9999' })).status).toBe(404);
    expect((await u.add({ dishId: 'R001' })).status).toBe(400);
    expect((await u.add({ dishId: vegSafe.id, userId: 'someone-else' })).status).toBe(400); // identity never from the body

    await u.add({ dishId: vegSafe.id, quantity: 20 }).expect(201);
    const over = await u.add({ dishId: vegSafe.id });
    expect(over.status).toBe(400);
    expect(over.body.error.code).toBe('INVALID_QUANTITY');
  });

  it('updates, removes, replaces and clears items', async () => {
    const u = await user({ diet: 'veg', city: 'Bengaluru' });
    await u.add({ dishId: vegSafe.id }).expect(201);

    expect(cartOf(await u.patch(vegSafe.id, 4).expect(200)).items[0]?.quantity).toBe(4);
    expect((await u.patch(vegSafe.id, 21)).status).toBe(400);

    const replaced = cartOf(await u.replace(vegSafe.id, vegSafe2.id).expect(200));
    expect(replaced.items.map((i) => [i.dishId, i.quantity])).toEqual([[vegSafe2.id, 4]]);

    const unsafe = await u.replace(vegSafe2.id, nonveg.id);
    expect(unsafe.body.error.code).toBe('DIET_VIOLATION');
    expect(cartOf(await u.get()).items.map((i) => i.dishId)).toEqual([vegSafe2.id]); // unchanged

    expect(cartOf(await u.patch(vegSafe2.id, 0).expect(200)).items).toEqual([]);
    expect((await u.remove(vegSafe2.id)).body.error.code).toBe('CART_ITEM_NOT_FOUND');

    await u.add({ dishId: vegSafe.id }).expect(201);
    expect(cartOf(await u.remove(vegSafe.id).expect(200)).items).toEqual([]);

    await u.add({ dishId: vegSafe.id }).expect(201);
    const cleared = cartOf(await u.clear().expect(200));
    expect(cleared).toMatchObject({ items: [], restaurant: null, totalRupees: 0 });
  });
});

describe('cart rules', () => {
  it('keeps a cart to one restaurant unless the user chooses to replace it', async () => {
    const u = await user({ diet: 'veg', city: 'Bengaluru' });
    const other = await findDish(prisma, {
      city: 'Bengaluru',
      restaurantId: { not: 'R001' },
      vegType: 'veg',
      ...noAllergens,
    });
    await u.add({ dishId: vegSafe.id }).expect(201);

    const conflict = await u.add({ dishId: other.id });
    expect(conflict.status).toBe(409);
    expect(conflict.body.error.code).toBe('CART_RESTAURANT_CONFLICT');
    expect(cartOf(await u.get()).items.map((i) => i.dishId)).toEqual([vegSafe.id]);

    const replaced = cartOf(await u.add({ dishId: other.id, replaceCart: true }).expect(201));
    expect(replaced.restaurant?.id).toBe(other.restaurantId);
    expect(replaced.items.map((i) => i.dishId)).toEqual([other.id]);
  });

  it('rejects closed restaurants and other cities', async () => {
    const u = await user({ diet: 'nonveg', city: 'Bengaluru' });
    const closed = await findDish(prisma, { restaurantId: 'R013', open: false });
    expect((await u.add({ dishId: closed.id })).body.error.code).toBe('RESTAURANT_CLOSED');

    const mumbai = await findDish(prisma, { city: 'Mumbai' });
    expect((await u.add({ dishId: mumbai.id })).body.error.code).toBe('OUT_OF_DELIVERY_AREA');
  });

  it('enforces every diet', async () => {
    const veg = await user({ diet: 'veg', city: 'Bengaluru' });
    expect((await veg.add({ dishId: nonveg.id })).body.error.code).toBe('DIET_VIOLATION');

    const jain = await user({ diet: 'jain', city: 'Bengaluru' });
    const notJain = await findDish(prisma, {
      city: 'Bengaluru',
      vegType: 'veg',
      jainFriendly: false,
    });
    expect((await jain.add({ dishId: notJain.id })).body.error.code).toBe('DIET_VIOLATION');
    await jain.add({ dishId: vegSafe2.id }).expect(201);

    const egg = await findDish(prisma, { city: 'Bengaluru', vegType: 'egg' });
    const eggetarian = await user({ diet: 'eggetarian', city: 'Bengaluru' });
    await eggetarian.add({ dishId: egg.id }).expect(201);
    expect((await eggetarian.add({ dishId: nonveg.id })).body.error.code).toBe('DIET_VIOLATION');
    expect((await veg.add({ dishId: egg.id })).body.error.code).toBe('DIET_VIOLATION');
  });

  it('blocks dishes containing any of the user’s allergens', async () => {
    const peanutDish = await findDish(prisma, {
      city: 'Bengaluru',
      vegType: 'veg',
      ...hasAllergen('peanut'),
    });
    const u = await user({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru' });
    const res = await u.add({ dishId: peanutDish.id });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('ALLERGEN_VIOLATION');

    const glutenDish = await findDish(prisma, {
      city: 'Bengaluru',
      vegType: 'veg',
      ...hasAllergen('gluten'),
    });
    const multi = await user({ diet: 'veg', allergens: ['nuts', 'gluten'], city: 'Bengaluru' });
    expect((await multi.add({ dishId: glutenDish.id })).body.error.code).toBe('ALLERGEN_VIOLATION');
    expect((await multi.add({ dishId: peanutDish.id })).body.error.code).toBe('ALLERGEN_VIOLATION');
    expect(cartOf(await multi.get()).items).toEqual([]);
  });

  it('flags items that became unsafe after a profile change', async () => {
    const token = await evalToken(app, { diet: 'nonveg', city: 'Bengaluru' });
    const u = as(token);
    await u.add({ dishId: nonveg.id }).expect(201);
    await request(app)
      .patch('/api/me/profile')
      .set('Authorization', `Bearer ${token}`)
      .send({ diet: 'veg' })
      .expect(200);

    const cart = cartOf(await u.get().expect(200));
    expect(cart.items[0]?.safety?.safe).toBe(false);
    expect(cart.warnings.map((w) => w.code)).toContain('UNSAFE_ITEM');
  });

  it('rejects going over budget unless the user approved it, but always allows trimming', async () => {
    const u = await user({ diet: 'veg', city: 'Bengaluru', budget: 500 });
    const over = await u.add({ dishId: vegSafe.id, quantity: 2 }); // 2 × ₹343 = ₹686
    expect(over.status).toBe(422);
    expect(over.body.error.code).toBe('BUDGET_EXCEEDED');
    expect(cartOf(await u.get()).items).toEqual([]); // rolled back

    await u.add({ dishId: vegSafe.id }).expect(201);
    expect((await u.patch(vegSafe.id, 2)).body.error.code).toBe('BUDGET_EXCEEDED');

    const cart = cartOf(await u.add({ dishId: vegSafe.id, allowOverBudget: true }).expect(201));
    expect(cart.items[0]?.quantity).toBe(2);
    expect(cart.budget).toMatchObject({ limitRupees: 500, exceeded: true });
    expect(cart.warnings.map((w) => w.code)).toContain('OVER_BUDGET');
    // Lowering the total is always allowed, even while still over budget.
    await u.patch(vegSafe.id, 1).expect(200);
  });

  it('keeps carts isolated per user', async () => {
    const a = await user({ diet: 'veg', city: 'Bengaluru' });
    const b = await user({ diet: 'veg', city: 'Bengaluru' });
    await a.add({ dishId: vegSafe.id }).expect(201);
    expect(cartOf(await b.get()).items).toEqual([]);
    expect((await b.remove(vegSafe.id)).status).toBe(404);
    expect(cartOf(await a.get()).items).toHaveLength(1);
  });

  it('serialises concurrent adds with a row lock', async () => {
    const u = await user({ diet: 'veg', city: 'Bengaluru' });
    await u.get();
    const results = await Promise.all(
      Array.from({ length: 5 }, () => u.add({ dishId: vegSafe.id })),
    );
    expect(
      results.map((r) => r.status),
      logLines.filter((l) => l.includes('Unhandled error')).join('\n'),
    ).toEqual([201, 201, 201, 201, 201]);
    const cart = cartOf(await u.get());
    expect(cart.items[0]?.quantity).toBe(5);
  });
});
