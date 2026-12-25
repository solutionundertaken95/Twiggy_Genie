import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createTestApp } from './helpers.js';

describe('GET /api/health', () => {
  it('reports the service and database as healthy in the standard envelope', async () => {
    const { app } = createTestApp();
    const res = await request(app).get('/api/health').expect(200);

    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.data).toMatchObject({
      status: 'ok',
      service: 'twiggy-server',
      environment: 'test',
    });
    expect(Number.isNaN(Date.parse(res.body.data.timestamp))).toBe(false);
  });
});

describe('error envelope', () => {
  it('returns 404 NOT_FOUND for unknown routes', async () => {
    const { app } = createTestApp();
    const res = await request(app).get('/api/does-not-exist').expect(404);
    expect(res.body).toEqual({
      error: { code: 'NOT_FOUND', message: 'Route GET /api/does-not-exist does not exist' },
    });
  });

  it('returns 400 INVALID_JSON for malformed request bodies', async () => {
    const { app } = createTestApp();
    const res = await request(app)
      .post('/api/health')
      .set('Content-Type', 'application/json')
      .send('{"diet": "veg",')
      .expect(400);
    expect(res.body.error.code).toBe('INVALID_JSON');
  });

  it('returns 413 PAYLOAD_TOO_LARGE above the body limit', async () => {
    const { app } = createTestApp();
    const res = await request(app)
      .post('/api/health')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ blob: 'x'.repeat(200 * 1024) }))
      .expect(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });
});

describe('security middleware', () => {
  it('sets hardening headers and hides the framework', async () => {
    const { app } = createTestApp();
    const res = await request(app).get('/api/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('allows credentials only for allowlisted origins', async () => {
    const { app } = createTestApp({ WEB_ORIGINS: 'https://twiggy.example' });

    const allowed = await request(app).get('/api/health').set('Origin', 'https://twiggy.example');
    expect(allowed.headers['access-control-allow-origin']).toBe('https://twiggy.example');
    expect(allowed.headers['access-control-allow-credentials']).toBe('true');

    const blocked = await request(app).get('/api/health').set('Origin', 'https://evil.example');
    expect(blocked.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('propagates a well-formed X-Request-Id and generates one otherwise', async () => {
    const { app } = createTestApp();
    const echoed = await request(app).get('/api/health').set('X-Request-Id', 'trace-12345678');
    expect(echoed.headers['x-request-id']).toBe('trace-12345678');

    const generated = await request(app).get('/api/health').set('X-Request-Id', 'bad id!');
    expect(generated.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('logs requests without leaking authorization headers or cookies', async () => {
    const { app, logLines } = createTestApp();
    await request(app)
      .get('/api/health')
      .set('Authorization', 'Bearer tg_secret_token_value')
      .set('Cookie', 'session=secret_cookie_value');

    const logs = logLines.join('\n');
    expect(logs).toContain('"url":"/api/health"');
    expect(logs).toContain('"statusCode":200');
    expect(logs).not.toContain('tg_secret_token_value');
    expect(logs).not.toContain('secret_cookie_value');
  });
});
