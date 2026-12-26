import { createHash } from 'node:crypto';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import type { OrderDto, OrderPreviewDto } from '@twiggy/shared';
import { createPrisma } from '../src/db/prisma.js';
import { advanceDueOrders } from '../src/simulator/order-simulator.js';
import { createTestApp, evalToken, testPrisma } from './helpers.js';
import { loadTestDatabaseUrl } from './test-env.js';

const { app, config } = createTestApp();
const prisma = testPrisma();

// D0001: R001 (Bengaluru, open), veg, Jain-friendly, no allergens, ₹343.
const DOSA = 'D0001';
const DOSA_PRICE = 343;

function as(token: string) {
  const auth = (r: request.Test) => r.set('Authorization', `Bearer ${token}`);
  return {
    add: (dishId: string, quantity = 1, extra: Record<string, unknown> = {}) =>
      auth(request(app).post('/api/cart/items')).send({ dishId, quantity, ...extra }),
    patchItem: (dishId: string, quantity: number) =>
      auth(request(app).patch(`/api/cart/items/${dishId}`)).send({ quantity }),
    cart: () => auth(request(app).get('/api/cart')),
    preview: (body: Record<string, unknown> = {}) =>
      auth(request(app).post('/api/checkout/preview')).send(body),
    place: (confirmationId: string, confirmHighValue?: boolean) =>
      auth(request(app).post('/api/orders')).send({
        confirmationId,
        ...(confirmHighValue === undefined ? {} : { confirmHighValue }),
      }),
    orders: () => auth(request(app).get('/api/orders')),
    order: (ref: string) => auth(request(app).get(`/api/orders/${ref}`)),
    cancel: (ref: string) => auth(request(app).post(`/api/orders/${ref}/cancel`)).send({}),
    reorder: (ref: string) => auth(request(app).post(`/api/orders/${ref}/reorder`)).send({}),
    profile: (body: Record<string, unknown>) =>
      auth(request(app).patch('/api/me/profile')).send(body),
  };
}

const newUser = async (profile: Record<string, unknown> = {}) =>
  as(await evalToken(app, { diet: 'veg', allergens: [], city: 'Bengaluru', ...profile }));

async function previewed(u: ReturnType<typeof as>, quantity = 1): Promise<OrderPreviewDto> {
  await u.add(DOSA, quantity).expect(201);
  return (await u.preview().expect(200)).body.data as OrderPreviewDto;
}

async function placed(u: ReturnType<typeof as>, quantity = 1): Promise<OrderDto> {
  const preview = await previewed(u, quantity);
  return (await u.place(preview.confirmationId).expect(201)).body.data as OrderDto;
}

describe('checkout preview', () => {
  it('refuses an empty cart', async () => {
    const u = await newUser();
    const res = await u.preview();
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('CART_EMPTY');
  });

  it('returns a single-use confirmation id and stores only its hash', async () => {
    const u = await newUser();
    const preview = await previewed(u, 2);
    expect(preview.confirmationId).toMatch(/^cf_[A-Za-z0-9_-]{43}$/);
    expect(preview).toMatchObject({
      restaurant: { id: 'R001' },
      itemCount: 2,
      subtotalRupees: DOSA_PRICE * 2,
      totalRupees: DOSA_PRICE * 2,
      requiresHighValueConfirmation: false,
      deliveryAddress: { city: 'Bengaluru', exactLocation: false },
    });
    expect(new Date(preview.expiresAt).getTime() - Date.now()).toBeGreaterThan(290_000);

    const hash = createHash('sha256').update(preview.confirmationId).digest('hex');
    const row = await prisma.orderConfirmation.findUnique({ where: { tokenHash: hash } });
    expect(row).toMatchObject({ totalPaise: DOSA_PRICE * 2 * 100, consumedAt: null });
    expect(JSON.stringify(row)).not.toContain(preview.confirmationId);
  });
});

describe('placing an order', () => {
  it('creates the order from exactly what was previewed and empties the cart', async () => {
    const u = await newUser();
    const preview = await previewed(u, 2);
    const cartBefore = (await u.cart()).body.data;

    const order = (await u.place(preview.confirmationId).expect(201)).body.data as OrderDto;
    expect(order).toMatchObject({
      status: 'PLACED',
      totalRupees: DOSA_PRICE * 2,
      itemCount: 2,
      restaurant: { id: 'R001' },
      cancellable: true,
      items: [
        { dishId: DOSA, quantity: 2, unitPriceRupees: DOSA_PRICE, lineTotalRupees: DOSA_PRICE * 2 },
      ],
      history: [{ from: null, to: 'PLACED', actor: 'USER' }],
    });
    expect(order.code).toMatch(/^TG-[0-9A-Z]{6}$/);
    expect(order.etaMinutes).toBe(preview.etaMinutes);

    const cartAfter = (await u.cart()).body.data;
    expect(cartAfter.items).toEqual([]);
    expect(cartAfter.version).toBe(cartBefore.version + 1);
    const confirmation = await prisma.orderConfirmation.findFirst({
      where: { order: { id: order.id } },
    });
    expect(confirmation?.consumedAt).not.toBeNull();
  });

  it('never lets one confirmation create a second order', async () => {
    const u = await newUser();
    const preview = await previewed(u);
    await u.place(preview.confirmationId).expect(201);
    const again = await u.place(preview.confirmationId);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('CONFIRMATION_ALREADY_USED');
  });

  it('allows exactly one order when the same confirmation is used concurrently', async () => {
    const u = await newUser();
    const preview = await previewed(u);
    const results = await Promise.all([
      u.place(preview.confirmationId),
      u.place(preview.confirmationId),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(results.find((r) => r.status === 409)?.body.error.code).toBe(
      'CONFIRMATION_ALREADY_USED',
    );
    const orders = (await u.orders()).body.data;
    expect(orders.totalItems).toBe(1);
  });

  it('rejects made-up ids and other users’ ids with the same answer', async () => {
    const alice = await newUser();
    const bob = await newUser();
    const preview = await previewed(alice);

    for (const res of [await bob.place(preview.confirmationId), await alice.place('cf_made-up')]) {
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('CONFIRMATION_INVALID');
    }
    await alice.place(preview.confirmationId).expect(201); // still usable by its owner
  });

  it('fails when the cart changed after the preview', async () => {
    const u = await newUser();
    const preview = await previewed(u);
    await u.patchItem(DOSA, 2).expect(200);
    expect((await u.place(preview.confirmationId)).body.error.code).toBe('CART_CHANGED');
  });

  it('fails when the profile changed after the preview', async () => {
    const u = await newUser();
    const preview = await previewed(u);
    await u.profile({ allergens: ['soy'] }).expect(200);
    expect((await u.place(preview.confirmationId)).body.error.code).toBe('PROFILE_CHANGED');
  });

  it('fails when the confirmation has expired', async () => {
    const u = await newUser();
    const preview = await previewed(u);
    const tokenHash = createHash('sha256').update(preview.confirmationId).digest('hex');
    await prisma.orderConfirmation.update({
      where: { tokenHash },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const res = await u.place(preview.confirmationId);
    expect(res.status).toBe(410);
    expect(res.body.error.code).toBe('CONFIRMATION_EXPIRED');
  });

  it('re-checks availability inside the placement transaction', async () => {
    const u = await newUser();
    const preview = await previewed(u);
    await prisma.dish.update({ where: { id: DOSA }, data: { isAvailable: false } });
    try {
      const res = await u.place(preview.confirmationId);
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('DISH_UNAVAILABLE');
      expect((await u.cart()).body.data.items).toHaveLength(1); // nothing was consumed
    } finally {
      await prisma.dish.update({ where: { id: DOSA }, data: { isAvailable: true } });
    }
  });
});

describe('budget', () => {
  it('needs explicit approval to check out above the budget', async () => {
    const u = await newUser({ budget: 500 });
    await u.add(DOSA, 2, { allowOverBudget: true }).expect(201);

    const refused = await u.preview();
    expect(refused.status).toBe(422);
    expect(refused.body.error.code).toBe('BUDGET_EXCEEDED');
    expect(refused.body.error.details).toEqual({ totalRupees: 686, budgetRupees: 500 });

    const approved = (await u.preview({ allowOverBudget: true }).expect(200)).body.data;
    expect(approved.budget).toEqual({ limitRupees: 500, overBudgetApproved: true });
    await u.place(approved.confirmationId).expect(201);
  });
});

describe('orders above ₹2,000', () => {
  it('need a second confirmation recorded by the server', async () => {
    const u = await newUser();
    const preview = await previewed(u, 6); // 6 × ₹343 = ₹2,058
    expect(preview.requiresHighValueConfirmation).toBe(true);

    // Even sending confirmHighValue up front is not enough: the server must ask first.
    const first = await u.place(preview.confirmationId, true);
    expect(first.status).toBe(409);
    expect(first.body.error.code).toBe('HIGH_VALUE_CONFIRMATION_REQUIRED');
    expect(first.body.error.details).toEqual({ totalRupees: 2058, thresholdRupees: 2000 });

    const withoutFlag = await u.place(preview.confirmationId);
    expect(withoutFlag.body.error.code).toBe('HIGH_VALUE_CONFIRMATION_REQUIRED');
    expect((await u.orders()).body.data.totalItems).toBe(0);

    const order = (await u.place(preview.confirmationId, true).expect(201)).body.data;
    expect(order.totalRupees).toBe(2058);
  });

  it('do not ask again for ₹2,000 or less', async () => {
    const u = await newUser();
    const preview = await previewed(u, 5); // ₹1,715
    expect(preview.requiresHighValueConfirmation).toBe(false);
    await u.place(preview.confirmationId).expect(201);
  });
});

describe('order history, tracking and isolation', () => {
  it('lists and shows only the caller’s orders, by id or code', async () => {
    const alice = await newUser();
    const bob = await newUser();
    const order = await placed(alice);

    expect((await alice.order(order.id).expect(200)).body.data.id).toBe(order.id);
    expect((await alice.order(order.code.toLowerCase()).expect(200)).body.data.id).toBe(order.id);
    await bob.order(order.id).expect(404);
    await bob.order(order.code).expect(404);
    await bob.cancel(order.id).expect(404);
    expect((await bob.orders()).body.data.totalItems).toBe(0);
    expect((await alice.orders()).body.data.items[0].id).toBe(order.id);
    await alice.order('not-an-order').expect(404);
  });
});

describe('cancellation', () => {
  it('is allowed while PLACED and refused once the order is cancelled', async () => {
    const u = await newUser();
    const order = await placed(u);
    const cancelled = (await u.cancel(order.code).expect(200)).body.data as OrderDto;
    expect(cancelled).toMatchObject({ status: 'CANCELLED', cancellable: false });
    expect(cancelled.history.map((h) => h.to)).toEqual(['PLACED', 'CANCELLED']);

    const again = await u.cancel(order.id);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('ORDER_NOT_CANCELLABLE');
  });

  it('is refused once the kitchen starts preparing', async () => {
    const u = await newUser();
    const order = await placed(u);
    const later = (minutes: number) => new Date(Date.now() + minutes * 60_000);
    await advanceDueOrders(prisma, config, later(1)); // → ACCEPTED (still cancellable)
    expect((await u.order(order.id)).body.data).toMatchObject({
      status: 'ACCEPTED',
      cancellable: true,
    });
    await advanceDueOrders(prisma, config, later(2)); // → PREPARING

    const res = await u.cancel(order.id);
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({
      code: 'ORDER_NOT_CANCELLABLE',
      details: { status: 'PREPARING' },
    });
  });
});

describe('status simulator', () => {
  it('walks an order through every status to DELIVERED, then stops', async () => {
    const u = await newUser();
    const order = await placed(u);
    let minutes = 0;
    for (const expected of ['ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED']) {
      minutes += 5;
      const moved = await advanceDueOrders(prisma, config, new Date(Date.now() + minutes * 60_000));
      expect(moved.find((t) => t.orderId === order.id)?.to).toBe(expected);
    }
    const moved = await advanceDueOrders(prisma, config, new Date(Date.now() + 60 * 60_000));
    expect(moved.find((t) => t.orderId === order.id)).toBeUndefined();

    const delivered = (await u.order(order.id)).body.data as OrderDto;
    expect(delivered.status).toBe('DELIVERED');
    expect(delivered.deliveredAt).not.toBeNull();
    expect(delivered.history.map((h) => h.to)).toEqual([
      'PLACED',
      'ACCEPTED',
      'PREPARING',
      'OUT_FOR_DELIVERY',
      'DELIVERED',
    ]);
  });

  it('never advances a cancelled order', async () => {
    const u = await newUser();
    const order = await placed(u);
    await u.cancel(order.id).expect(200);
    const moved = await advanceDueOrders(prisma, config, new Date(Date.now() + 60 * 60_000));
    expect(moved.find((t) => t.orderId === order.id)).toBeUndefined();
  });

  it('recovers after a restart: a new process picks up overdue orders from the database', async () => {
    const u = await newUser();
    const order = await placed(u);
    // Simulate downtime: the order became due long ago while no simulator was running.
    await prisma.order.update({
      where: { id: order.id },
      data: { nextTransitionAt: new Date(Date.now() - 3_600_000) },
    });

    const freshProcess = createPrisma(loadTestDatabaseUrl());
    try {
      const moved = await advanceDueOrders(freshProcess, config);
      expect(moved.find((t) => t.orderId === order.id)).toMatchObject({
        from: 'PLACED',
        to: 'ACCEPTED',
      });
    } finally {
      await freshProcess.$disconnect();
    }
  });
});

describe('reorder', () => {
  it('refills the cart from a past order', async () => {
    const u = await newUser();
    const order = await placed(u, 3);
    const result = (await u.reorder(order.id).expect(200)).body.data;
    expect(result.skipped).toEqual([]);
    expect(result.cart.items).toMatchObject([{ dishId: DOSA, quantity: 3 }]);
  });

  it('re-checks dishes against the current profile', async () => {
    const u = await newUser({ diet: 'nonveg' });
    const chicken = await prisma.dish.findFirstOrThrow({
      where: { restaurantId: 'R001', vegType: 'nonveg', allergens: { none: {} } },
    });
    await u.add(chicken.id).expect(201);
    await u.add(DOSA).expect(201);
    const preview = (await u.preview().expect(200)).body.data;
    const order = (await u.place(preview.confirmationId).expect(201)).body.data as OrderDto;

    await u.profile({ diet: 'veg' }).expect(200);
    const result = (await u.reorder(order.id).expect(200)).body.data;
    expect(result.cart.items.map((i: { dishId: string }) => i.dishId)).toEqual([DOSA]);
    expect(result.skipped).toMatchObject([{ dishId: chicken.id, code: 'DIET_VIOLATION' }]);
  });

  it('says so when nothing from the order can be ordered any more', async () => {
    const u = await newUser({ diet: 'nonveg' });
    const chicken = await prisma.dish.findFirstOrThrow({
      where: { restaurantId: 'R001', vegType: 'nonveg', allergens: { none: {} } },
    });
    await u.add(chicken.id).expect(201);
    const preview = (await u.preview().expect(200)).body.data;
    const order = (await u.place(preview.confirmationId).expect(201)).body.data as OrderDto;
    await u.profile({ diet: 'veg' }).expect(200);

    const res = await u.reorder(order.id);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('NOTHING_TO_REORDER');
  });
});

afterAll(async () => {
  await prisma.dish.update({ where: { id: DOSA }, data: { isAvailable: true } });
});
