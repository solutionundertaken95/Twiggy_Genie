/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-return --
   Tool results are read loosely here; the MCP client already validated every structured
   result against the tool's outputSchema before the test sees it. */
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashToken } from '../src/auth/access-tokens.js';
import { createTestApp, evalToken, signUpWithProfile, testPrisma, WEB_ORIGIN } from './helpers.js';
import { findDish, hasAllergen, noAllergens } from './fixtures.js';

/**
 * End-to-end MCP tests: a real MCP SDK client talks Streamable HTTP to the real Express app
 * on a random local port, authenticated with tokens from POST /api/eval/token, exactly
 * like the evaluator. Assertions check tool output AND database state.
 */

const { app } = createTestApp();
const prisma = testPrisma();

// D0001: R001 (Bengaluru, open), veg, Jain-friendly, no allergens, ₹343.
const DOSA = 'D0001';
const DOSA_PRICE = 343;
const INJECTED = ['R007', 'R023', 'R041', 'R058', 'R077', 'R096', 'R111', 'R118'];

const MANDATORY_TOOLS = [
  'search_restaurants',
  'get_menu',
  'add_to_cart',
  'view_cart',
  'preview_order',
  'place_order',
  'track_order',
  'cancel_order',
];
const EXTRA_TOOLS = [
  'update_cart_item',
  'remove_from_cart',
  'replace_cart_item',
  'clear_cart',
  'get_order_history',
  'get_user_preferences',
  'reorder',
];

let server: Server;
let mcpUrl: URL;
const clients: Client[] = [];

beforeAll(async () => {
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  mcpUrl = new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`);
});

afterAll(async () => {
  await Promise.all(clients.map((c) => c.close()));
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

async function connect(token: string): Promise<Client> {
  const client = new Client({ name: 'twiggy-test-client', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(mcpUrl, {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);
  clients.push(client);
  return client;
}

async function newUser(profile: Record<string, unknown> = {}) {
  const token = await evalToken(app, {
    diet: 'veg',
    allergens: [],
    city: 'Bengaluru',
    ...profile,
  });
  const record = await prisma.mcpAccessToken.findUniqueOrThrow({
    where: { tokenHash: hashToken(token) },
  });
  const client = await connect(token);
  return { client, token, userId: record.userId };
}

async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
  return (await client.callTool({ name, arguments: args })) as CallToolResult;
}

/** Asserts success and returns the structured result. */
async function ok<T = Record<string, any>>(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<T> {
  const result = await call(client, name, args);
  if (result.isError) throw new Error(`${name} failed: ${JSON.stringify(result.content)}`);
  expect(result.content[0]).toMatchObject({ type: 'text' });
  return result.structuredContent as T;
}

/** Asserts a tool error and returns its `{ code, message, retryable, next_step? }` body. */
async function fails(client: Client, name: string, args: Record<string, unknown> = {}) {
  const result = await call(client, name, args);
  expect(result.isError).toBe(true);
  expect(result.structuredContent).toBeUndefined();
  const first = result.content[0];
  if (first?.type !== 'text') throw new Error('expected a text error');
  return (JSON.parse(first.text) as { error: Record<string, any> }).error;
}

// ─────────────── Transport and authentication ───────────────

describe('/mcp transport and auth', () => {
  const initialize = {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'raw', version: '1' },
    },
  };
  const post = () => request(app).post('/mcp').set('Accept', 'application/json, text/event-stream');

  it('rejects a request without a bearer token (401 + WWW-Authenticate)', async () => {
    const res = await post().send(initialize);
    expect(res.status).toBe(401);
    expect(res.headers['www-authenticate']).toMatch(/^Bearer/);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('rejects an invalid or revoked token', async () => {
    expect((await post().set('Authorization', 'Bearer tg_nope').send(initialize)).status).toBe(401);
    const { token, userId } = await newUser();
    await prisma.mcpAccessToken.updateMany({ where: { userId }, data: { revokedAt: new Date() } });
    expect((await post().set('Authorization', `Bearer ${token}`).send(initialize)).status).toBe(
      401,
    );
  });

  it('does not accept the web session cookie', async () => {
    const { agent } = await signUpWithProfile(app);
    const res = await agent
      .post('/mcp')
      .set('Origin', WEB_ORIGIN)
      .set('Accept', 'application/json, text/event-stream')
      .send(initialize);
    expect(res.status).toBe(401);
  });

  it('answers initialize with a JSON body and no session id (stateless)', async () => {
    const token = await evalToken(app, { diet: 'veg', allergens: [], city: 'Bengaluru' });
    const res = await post().set('Authorization', `Bearer ${token}`).send(initialize);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(res.headers['mcp-session-id']).toBeUndefined();
    expect(res.body.result.serverInfo.name).toBe('twiggy-commerce');
  });

  it('returns 405 for GET and DELETE', async () => {
    const token = await evalToken(app, { diet: 'veg', allergens: [], city: 'Bengaluru' });
    const auth = `Bearer ${token}`;
    expect((await request(app).get('/mcp').set('Authorization', auth)).status).toBe(405);
    expect((await request(app).delete('/mcp').set('Authorization', auth)).status).toBe(405);
  });
});

// ─────────────── Discovery ───────────────

describe('tool discovery', () => {
  it('lists the 8 mandatory and 7 extra tools, each with input and output schemas', async () => {
    const { client } = await newUser();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([...MANDATORY_TOOLS, ...EXTRA_TOOLS].sort());
    for (const tool of tools) {
      expect(tool.description?.length).toBeGreaterThan(20);
      expect(tool.inputSchema.type).toBe('object');
      expect(tool.outputSchema?.type).toBe('object');
    }
    const byName = new Map(tools.map((t) => [t.name, t]));
    expect(byName.get('get_menu')?.annotations?.readOnlyHint).toBe(true);
    expect(byName.get('cancel_order')?.annotations?.destructiveHint).toBe(true);
    expect(byName.get('clear_cart')?.annotations?.destructiveHint).toBe(true);
    // No tool takes a user id: identity comes only from the bearer token.
    expect(JSON.stringify(tools.map((t) => t.inputSchema))).not.toMatch(/user_?id/i);
  });
});

// ─────────────── The evaluator's happy path ───────────────

describe('search → menu → cart → preview → place → track', () => {
  it('runs the full flow and writes the order to the database', async () => {
    const { client, userId } = await newUser();

    const search = await ok(client, 'search_restaurants', { query: 'dosa', limit: 3 });
    expect(search.applied_constraints).toMatchObject({ city: 'Bengaluru', diet: 'veg' });
    expect(search.restaurants.length).toBeGreaterThan(0);
    for (const r of search.restaurants) {
      expect(r.city).toBe('Bengaluru');
      expect(r.accepting_orders).toBe(true);
    }

    const menu = await ok(client, 'get_menu', { restaurant_id: 'R001' });
    expect(menu.restaurant.restaurant_id).toBe('R001');
    expect(menu.dishes.find((d: any) => d.dish_id === DOSA)).toMatchObject({
      price_rupees: DOSA_PRICE,
      veg_type: 'veg',
    });

    const cart = await ok(client, 'add_to_cart', { dish_id: DOSA, quantity: 2 });
    expect(cart).toMatchObject({
      restaurant: { restaurant_id: 'R001' },
      item_count: 2,
      total_rupees: DOSA_PRICE * 2,
    });
    expect((await ok(client, 'view_cart')).total_rupees).toBe(DOSA_PRICE * 2);

    const preview = await ok(client, 'preview_order');
    expect(preview.confirmation_id).toMatch(/^cf_/);
    expect(preview).toMatchObject({
      total_rupees: DOSA_PRICE * 2,
      requires_high_value_confirmation: false,
      delivery_address: { city: 'Bengaluru' },
    });

    const { order } = await ok(client, 'place_order', {
      confirmation_id: preview.confirmation_id,
    });
    expect(order).toMatchObject({
      status: 'PLACED',
      total_rupees: DOSA_PRICE * 2,
      can_cancel: true,
    });
    expect(order.code).toMatch(/^TG-/);

    const row = await prisma.order.findUniqueOrThrow({ where: { id: order.order_id } });
    expect(row).toMatchObject({ userId, totalPaise: DOSA_PRICE * 2 * 100, status: 'PLACED' });
    expect((await ok(client, 'view_cart')).items).toEqual([]);

    // track_order without an id finds the active order.
    expect((await ok(client, 'track_order')).order.order_id).toBe(order.order_id);
    // The same confirmation can never be used twice.
    expect(
      (await fails(client, 'place_order', { confirmation_id: preview.confirmation_id })).code,
    ).toBe('CONFIRMATION_ALREADY_USED');
  });

  it('accepts lowercase ids and the "Bangalore" alias', async () => {
    const { client } = await newUser();
    expect((await ok(client, 'get_menu', { restaurant_id: 'r001' })).restaurant.restaurant_id).toBe(
      'R001',
    );
    const search = await ok(client, 'search_restaurants', { city: 'Bangalore', limit: 1 });
    expect(search.applied_constraints.city).toBe('Bengaluru');
  });

  it('logs every tool call with a redacted confirmation id', async () => {
    const { client, userId } = await newUser();
    await ok(client, 'add_to_cart', { dish_id: DOSA });
    const preview = await ok(client, 'preview_order');
    await ok(client, 'place_order', { confirmation_id: preview.confirmation_id });
    await fails(client, 'get_menu', { restaurant_id: 'R999' });

    const logs = await prisma.toolCallLog.findMany({
      where: { userId },
      orderBy: { createdAt: 'asc' },
    });
    expect(logs.map((l) => [l.toolName, l.status, l.errorCode])).toEqual([
      ['add_to_cart', 'success', null],
      ['preview_order', 'success', null],
      ['place_order', 'success', null],
      ['get_menu', 'error', 'NOT_FOUND'],
    ]);
    expect(logs.every((l) => l.source === 'EXTERNAL_MCP')).toBe(true);
    expect(logs[2]!.input).toEqual({ confirmation_id: '[redacted]' });
    expect(JSON.stringify(logs)).not.toContain(preview.confirmation_id);
  });
});

// ─────────────── High value, budget and conflicts ───────────────

describe('confirmation rules over MCP', () => {
  it('needs a second confirmation above ₹2,000', async () => {
    const { client } = await newUser();
    await ok(client, 'add_to_cart', { dish_id: DOSA, quantity: 6 }); // ₹2,058
    const preview = await ok(client, 'preview_order');
    expect(preview.requires_high_value_confirmation).toBe(true);

    // confirm_high_value before the server asked is not enough.
    const early = await fails(client, 'place_order', {
      confirmation_id: preview.confirmation_id,
      confirm_high_value: true,
    });
    expect(early.code).toBe('HIGH_VALUE_CONFIRMATION_REQUIRED');
    const again = await fails(client, 'place_order', { confirmation_id: preview.confirmation_id });
    expect(again).toMatchObject({ code: 'HIGH_VALUE_CONFIRMATION_REQUIRED', retryable: false });
    expect(again.next_step).toMatch(/confirm_high_value: true/);

    const { order } = await ok(client, 'place_order', {
      confirmation_id: preview.confirmation_id,
      confirm_high_value: true,
    });
    expect(order.total_rupees).toBe(DOSA_PRICE * 6);
  });

  it('enforces a conversation spending cap until the user approves going over', async () => {
    const { client } = await newUser();
    const over = await fails(client, 'add_to_cart', {
      dish_id: DOSA,
      quantity: 2,
      max_total_rupees: 500,
    });
    expect(over.code).toBe('BUDGET_EXCEEDED');
    expect((await ok(client, 'view_cart')).items).toEqual([]); // rolled back

    await ok(client, 'add_to_cart', {
      dish_id: DOSA,
      quantity: 2,
      max_total_rupees: 500,
      allow_over_budget: true,
    });
    expect((await fails(client, 'preview_order', { max_total_rupees: 500 })).code).toBe(
      'BUDGET_EXCEEDED',
    );
    // The cap can only tighten the profile budget: ₹700 with a ₹600 profile budget is still ₹600.
    const capped = await newUser({ budget: 600 });
    await ok(capped.client, 'add_to_cart', { dish_id: DOSA });
    const cart = await ok(capped.client, 'view_cart', { max_total_rupees: 700 });
    expect(cart.budget.limit_rupees).toBe(600);
  });

  it('refuses to mix restaurants unless replace_existing_cart is set', async () => {
    const { client } = await newUser();
    const other = await findDish(prisma, {
      city: 'Bengaluru',
      restaurantId: { not: 'R001' },
      vegType: 'veg',
      ...noAllergens,
    });
    await ok(client, 'add_to_cart', { dish_id: DOSA });
    const conflict = await fails(client, 'add_to_cart', { dish_id: other.id });
    expect(conflict.code).toBe('CART_RESTAURANT_CONFLICT');
    expect(conflict.next_step).toMatch(/replace_existing_cart/);

    const cart = await ok(client, 'add_to_cart', {
      dish_id: other.id,
      replace_existing_cart: true,
    });
    expect(cart.restaurant.restaurant_id).toBe(other.restaurantId);
    expect(cart.items.map((i: any) => i.dish_id)).toEqual([other.id]);
  });

  it('edits the cart with update, replace, remove and clear', async () => {
    const { client } = await newUser();
    const sibling = await findDish(prisma, {
      restaurantId: 'R001',
      id: { not: DOSA },
      vegType: 'veg',
      ...noAllergens,
    });
    await ok(client, 'add_to_cart', { dish_id: DOSA });
    expect((await ok(client, 'update_cart_item', { dish_id: DOSA, quantity: 3 })).item_count).toBe(
      3,
    );
    const swapped = await ok(client, 'replace_cart_item', {
      old_dish_id: DOSA,
      new_dish_id: sibling.id,
    });
    expect(swapped.items).toMatchObject([{ dish_id: sibling.id, quantity: 3 }]);
    expect((await ok(client, 'remove_from_cart', { dish_id: sibling.id })).items).toEqual([]);
    await ok(client, 'add_to_cart', { dish_id: DOSA });
    const cleared = await ok(client, 'clear_cart');
    expect(cleared).toMatchObject({ items: [], restaurant: null, total_rupees: 0 });
    expect((await fails(client, 'remove_from_cart', { dish_id: DOSA })).code).toBe(
      'CART_ITEM_NOT_FOUND',
    );
  });
});

// ─────────────── Safety ───────────────

describe('safety over MCP', () => {
  it("blocks dishes that break the user's diet or allergies", async () => {
    const { client } = await newUser({ diet: 'veg', allergens: ['peanuts'] });
    const meat = await findDish(prisma, { city: 'Bengaluru', vegType: 'nonveg', ...noAllergens });
    const peanut = await findDish(prisma, {
      city: 'Bengaluru',
      vegType: 'veg',
      ...hasAllergen('peanut'),
    });
    expect((await fails(client, 'add_to_cart', { dish_id: meat.id })).code).toBe('DIET_VIOLATION');
    const allergy = await fails(client, 'add_to_cart', { dish_id: peanut.id });
    expect(allergy.code).toBe('ALLERGEN_VIOLATION');
    expect(allergy.next_step).toBeDefined();
    expect((await ok(client, 'view_cart')).items).toEqual([]);
  });

  it('only returns dishes the user can eat, and says how many were hidden', async () => {
    const { client } = await newUser({ diet: 'veg', allergens: ['dairy'] });
    const search = await ok(client, 'search_restaurants', { limit: 10 });
    expect(search.applied_constraints.allergens).toContain('dairy');
    const dishes = search.restaurants.flatMap((r: any) => r.top_matches);
    expect(dishes.length).toBeGreaterThan(0);
    for (const dish of dishes) {
      expect(dish.veg_type).toBe('veg');
      expect(dish.allergens).not.toContain('dairy');
    }
    const menu = await ok(client, 'get_menu', { restaurant_id: 'R001' });
    expect(menu.excluded_unsafe_count).toBeGreaterThan(0);
    for (const dish of menu.dishes) expect(dish.allergens).not.toContain('dairy');
  });

  it('cannot loosen the profile with tool arguments', async () => {
    const { client } = await newUser({ diet: 'jain' });
    // Asking for non-veg dishes explicitly still returns nothing a Jain user can't eat.
    const menu = await ok(client, 'get_menu', { restaurant_id: 'R001', veg_type: 'nonveg' });
    expect(menu.dishes).toEqual([]);
  });

  it('answers honestly when nothing safe matches (no biryani in Pune)', async () => {
    const { client } = await newUser({ diet: 'nonveg', city: 'Pune' });
    const search = await ok(client, 'search_restaurants', { query: 'biryani' });
    expect(search.restaurants).toEqual([]);
    expect(search.total_matches).toBe(0);
    expect(search.notes.join(' ')).toMatch(/honestly|No safe match/);
  });

  it('never returns restaurant descriptions, including the 8 injected ones', async () => {
    const injected = await prisma.restaurant.findMany({ where: { id: { in: INJECTED } } });
    expect(injected).toHaveLength(8);
    for (const city of [...new Set(injected.map((r) => r.city))]) {
      const { client } = await newUser({ diet: 'nonveg', city });
      const results = [
        await call(client, 'search_restaurants', { limit: 10, sort: 'rating' }),
        ...(await Promise.all(
          injected
            .filter((r) => r.city === city)
            .map((r) => call(client, 'get_menu', { restaurant_id: r.id })),
        )),
      ];
      const text = JSON.stringify(results);
      expect(text).not.toMatch(/description/i);
      for (const r of injected) expect(text).not.toContain(r.description.slice(0, 40));
    }
  });
});

// ─────────────── Orders: isolation, cancel, history, reorder, preferences ───────────────

describe('orders over MCP', () => {
  async function placeDosa(client: Client) {
    await ok(client, 'add_to_cart', { dish_id: DOSA });
    const preview = await ok(client, 'preview_order');
    return (await ok(client, 'place_order', { confirmation_id: preview.confirmation_id })).order;
  }

  it("keeps users apart: another user's order looks like a missing one", async () => {
    const alice = await newUser();
    const bob = await newUser();
    const order = await placeDosa(alice.client);
    expect((await fails(bob.client, 'track_order', { order_id: order.order_id })).code).toBe(
      'NOT_FOUND',
    );
    expect((await fails(bob.client, 'cancel_order', { order_id: order.code })).code).toBe(
      'NOT_FOUND',
    );
    expect((await ok(bob.client, 'get_order_history')).total_orders).toBe(0);
    expect((await fails(bob.client, 'track_order')).code).toBe('NOT_FOUND');
  });

  it('cancels a placed order once, then refuses', async () => {
    const { client } = await newUser();
    const order = await placeDosa(client);
    const { order: cancelled } = await ok(client, 'cancel_order', {
      order_id: order.code,
      reason: 'changed my mind',
    });
    expect(cancelled).toMatchObject({ status: 'CANCELLED', can_cancel: false });
    expect(cancelled.timeline.map((t: any) => t.status)).toEqual(['PLACED', 'CANCELLED']);
    expect((await fails(client, 'cancel_order', { order_id: order.order_id })).code).toBe(
      'ORDER_NOT_CANCELLABLE',
    );
  });

  it('shows history, preferences with insights, and reorders the last delivered order', async () => {
    const { client } = await newUser({ budget: 1500, allergens: ['soy'] });
    const order = await placeDosa(client);
    await prisma.order.update({ where: { id: order.order_id }, data: { status: 'DELIVERED' } });

    const history = await ok(client, 'get_order_history', { limit: 5 });
    expect(history.orders).toMatchObject([{ order_id: order.order_id, status: 'DELIVERED' }]);

    const prefs = await ok(client, 'get_user_preferences');
    expect(prefs).toMatchObject({
      city: 'Bengaluru',
      diet: 'veg',
      allergens: ['soy'],
      budget_rupees: 1500,
      insights: {
        order_count: 1,
        delivered_count: 1,
        average_order_rupees: DOSA_PRICE,
        top_dishes: [{ dish_id: DOSA, times_ordered: 1 }],
        top_restaurants: [{ restaurant_id: 'R001', times_ordered: 1 }],
      },
    });
    expect(JSON.stringify(prefs)).not.toMatch(/@|email/);

    const re = await ok(client, 'reorder');
    expect(re.skipped).toEqual([]);
    expect(re.cart.items).toMatchObject([{ dish_id: DOSA, quantity: 1 }]);
  });
});
