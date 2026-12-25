import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { hashToken } from '../src/auth/access-tokens.js';
import { createTestApp } from './helpers.js';

describe('POST /api/eval/token (official evaluation contract)', () => {
  const { app, prisma } = createTestApp();

  it('returns exactly { token } for the documented example request', async () => {
    const res = await request(app)
      .post('/api/eval/token')
      .send({ diet: 'veg', allergens: ['peanuts'], city: 'Bangalore', budget: 500 })
      .expect(200)
      .expect('Content-Type', /application\/json/);

    expect(Object.keys(res.body)).toEqual(['token']);
    expect(res.body.token).toMatch(/^tg_[A-Za-z0-9_-]{43}$/);
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('stores the normalised profile and the token works as a bearer credential', async () => {
    const { body } = await request(app)
      .post('/api/eval/token')
      .send({ diet: 'veg', allergens: ['peanuts'], city: 'Bangalore', budget: 500 })
      .expect(200);

    const res = await request(app)
      .get('/api/me/profile')
      .set('Authorization', `Bearer ${body.token}`)
      .expect(200);
    expect(res.body.data).toMatchObject({
      isEvalAccount: true,
      onboarded: true,
      city: 'Bengaluru',
      diet: 'veg',
      allergens: ['peanut'],
      budgetRupees: 500,
    });
  });

  it('creates a fresh, isolated user on every call', async () => {
    const payload = { diet: 'nonveg', allergens: [], city: 'Mumbai' };
    const first = await request(app).post('/api/eval/token').send(payload).expect(200);
    const second = await request(app).post('/api/eval/token').send(payload).expect(200);
    expect(first.body.token).not.toBe(second.body.token);

    const owners = await prisma.mcpAccessToken.findMany({
      where: { tokenHash: { in: [hashToken(first.body.token), hashToken(second.body.token)] } },
      select: { userId: true, kind: true, expiresAt: true },
    });
    expect(new Set(owners.map((o) => o.userId)).size).toBe(2);
    expect(owners.every((o) => o.kind === 'EVAL')).toBe(true);
    // Expires in ~24 h by default.
    for (const owner of owners) {
      const hoursLeft = (owner.expiresAt.getTime() - Date.now()) / 3_600_000;
      expect(hoursLeft).toBeGreaterThan(23.9);
      expect(hoursLeft).toBeLessThanOrEqual(24);
    }
  });

  it.each(['veg', 'nonveg', 'jain', 'eggetarian'])('accepts the "%s" diet', async (diet) => {
    const { body } = await request(app)
      .post('/api/eval/token')
      .send({ diet, allergens: [], city: 'Pune' })
      .expect(200);
    const profile = await request(app)
      .get('/api/me/profile')
      .set('Authorization', `Bearer ${body.token}`);
    expect(profile.body.data.diet).toBe(diet);
  });

  it('accepts every dataset city and allergen code, with or without a budget', async () => {
    for (const city of ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune']) {
      await request(app)
        .post('/api/eval/token')
        .send({
          diet: 'veg',
          allergens: ['peanut', 'tree_nut', 'dairy', 'gluten', 'soy', 'egg', 'shellfish'],
          city,
        })
        .expect(200);
    }
    const { body } = await request(app)
      .post('/api/eval/token')
      .send({ diet: 'veg', city: 'Delhi' })
      .expect(200);
    const profile = await request(app)
      .get('/api/me/profile')
      .set('Authorization', `Bearer ${body.token}`);
    expect(profile.body.data).toMatchObject({ allergens: [], budgetRupees: null });
  });

  it('creates eval users without a password, so they cannot log into the web app', async () => {
    const { body } = await request(app)
      .post('/api/eval/token')
      .send({ diet: 'veg', city: 'Chennai' })
      .expect(200);
    const token = await prisma.mcpAccessToken.findUniqueOrThrow({
      where: { tokenHash: hashToken(body.token) },
    });
    expect(await prisma.account.count({ where: { userId: token.userId } })).toBe(0);
  });

  it.each([
    [{ diet: 'vegan', city: 'Pune' }, 'diet'],
    [{ diet: 'veg', city: 'Kolkata' }, 'city'],
    [{ diet: 'veg', city: 'Pune', allergens: ['fish'] }, 'allergens'],
    [{ diet: 'veg', city: 'Pune', budget: -10 }, 'budget'],
    [{ city: 'Pune' }, 'diet'],
  ])('rejects invalid input %j with a 400 naming the field', async (payload, field) => {
    const res = await request(app).post('/api/eval/token').send(payload).expect(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(JSON.stringify(res.body.error.details)).toContain(field);
  });

  it('rejects a missing or non-JSON body', async () => {
    await request(app).post('/api/eval/token').expect(400);
    await request(app)
      .post('/api/eval/token')
      .set('Content-Type', 'application/json')
      .send('{oops')
      .expect(400);
  });

  it('rate-limits token creation per client', async () => {
    const limited = createTestApp({ EVAL_TOKEN_RATE_LIMIT_PER_MINUTE: '2' }).app;
    const payload = { diet: 'veg', city: 'Pune' };
    await request(limited).post('/api/eval/token').send(payload).expect(200);
    await request(limited).post('/api/eval/token').send(payload).expect(200);
    const res = await request(limited).post('/api/eval/token').send(payload).expect(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
  });
});
