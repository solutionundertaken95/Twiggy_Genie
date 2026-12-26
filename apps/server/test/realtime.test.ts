import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RealtimeEvent } from '@twiggy/shared';
import { RealtimeHub } from '../src/realtime/hub.js';
import { createTestApp, signUpWithProfile, WEB_ORIGIN } from './helpers.js';

describe('RealtimeHub', () => {
  it('delivers events only to the target user and stops after unsubscribe', () => {
    const hub = new RealtimeHub();
    const a: RealtimeEvent[] = [];
    const b: RealtimeEvent[] = [];
    const stopA = hub.subscribe('user-a', (e) => a.push(e));
    hub.subscribe('user-b', (e) => b.push(e));

    hub.publish('user-a', { type: 'cart.updated' });
    stopA();
    hub.publish('user-a', { type: 'cart.updated' });

    expect(a).toEqual([{ type: 'cart.updated' }]);
    expect(b).toEqual([]);
  });

  it('keeps at most 5 streams per user (oldest dropped)', () => {
    const hub = new RealtimeHub();
    const received: number[] = [];
    for (let i = 0; i < 7; i++) hub.subscribe('u', () => received.push(i));
    hub.publish('u', { type: 'cart.updated' });
    expect(hub.connectionCount('u')).toBe(5);
    expect(received).toEqual([2, 3, 4, 5, 6]);
  });
});

describe('personal MCP tokens, insights and live events', () => {
  const { app } = createTestApp();
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    server = app.listen(0);
    await new Promise<void>((resolve) => server.once('listening', () => resolve()));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections(); // open SSE streams would keep close() waiting
        server.close(() => resolve());
      }),
  );

  async function createToken(agent: Awaited<ReturnType<typeof signUpWithProfile>>['agent']) {
    const res = await agent
      .post('/api/me/mcp-tokens')
      .set('Origin', WEB_ORIGIN)
      .send({ label: 'Claude Desktop', ttlDays: 7 });
    expect(res.status).toBe(201);
    return res.body.data as { id: string; token: string; label: string };
  }

  it('shows a token once, lists it without the secret, and revoking it locks it out', async () => {
    const user = await signUpWithProfile(app);
    const created = await createToken(user.agent);
    expect(created.token).toMatch(/^tg_/);

    const list = await user.agent.get('/api/me/mcp-tokens');
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0]).toMatchObject({
      id: created.id,
      label: 'Claude Desktop',
      revoked: false,
    });
    expect(JSON.stringify(list.body)).not.toContain(created.token);

    // The token works as a bearer for this user's account…
    const bearer = `Bearer ${created.token}`;
    expect((await request(app).get('/api/cart').set('Authorization', bearer)).status).toBe(200);

    // …another user cannot revoke it…
    const other = await signUpWithProfile(app);
    expect(
      (await other.agent.delete(`/api/me/mcp-tokens/${created.id}`).set('Origin', WEB_ORIGIN))
        .status,
    ).toBe(404);

    // …and once its owner revokes it, it stops working.
    expect(
      (await user.agent.delete(`/api/me/mcp-tokens/${created.id}`).set('Origin', WEB_ORIGIN))
        .status,
    ).toBe(204);
    expect((await request(app).get('/api/cart').set('Authorization', bearer)).status).toBe(401);
  });

  it('returns empty insights for a user without orders', async () => {
    const user = await signUpWithProfile(app);
    const res = await user.agent.get('/api/me/insights');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      orderCount: 0,
      deliveredCount: 0,
      averageOrderRupees: null,
      topDishes: [],
      topRestaurants: [],
    });
  });

  it('requires sign-in for the event stream', async () => {
    expect((await request(app).get('/api/events')).status).toBe(401);
  });

  it('pushes cart.updated to the user’s open stream when their cart changes', async () => {
    const user = await signUpWithProfile(app);
    const { token } = await createToken(user.agent);

    const controller = new AbortController();
    const stream = await fetch(`${baseUrl}/api/events`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    });
    expect(stream.status).toBe(200);
    expect(stream.headers.get('content-type')).toContain('text/event-stream');

    let text = '';
    try {
      const reader = stream.body!.pipeThrough(new TextDecoderStream()).getReader();
      const add = await request(app)
        .post('/api/cart/items')
        .set('Authorization', `Bearer ${token}`)
        .send({ dishId: 'D0001' });
      expect(add.status).toBe(201);

      while (!text.includes('event: cart.updated')) {
        const { value, done } = await reader.read();
        if (done) break;
        text += value;
      }
    } finally {
      controller.abort();
    }
    expect(text).toContain('event: cart.updated\ndata: {"type":"cart.updated"}');
  });

  it('hides another user’s Genie trace', async () => {
    const user = await signUpWithProfile(app);
    const res = await user.agent.get(
      '/api/genie/conversations/7b0c7d5e-1f43-4a8e-9d1e-2a4f6b8c0d12/trace',
    );
    expect(res.status).toBe(404);
  });
});
