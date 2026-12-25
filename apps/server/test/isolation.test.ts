import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createTestApp, evalToken, signUpWithProfile, WEB_ORIGIN } from './helpers.js';

/**
 * A user must never be able to read or change another user's data. Ownership is enforced
 * by always filtering on the authenticated user id; other users' records look like 404s,
 * so their existence is not even revealed.
 */
describe('user data isolation', () => {
  const { app } = createTestApp();
  const address = { label: 'Home', line1: '1 Private Lane', city: 'Mumbai' };

  it("hides another user's addresses (read, update, delete)", async () => {
    const alice = await signUpWithProfile(app, { city: 'Mumbai', diet: 'veg' });
    const bob = await signUpWithProfile(app, { city: 'Mumbai', diet: 'nonveg' });
    const aliceAddress = (
      await alice.agent.post('/api/me/addresses').set('Origin', WEB_ORIGIN).send(address)
    ).body.data;

    expect((await bob.agent.get('/api/me/addresses')).body.data).toEqual([]);
    await bob.agent
      .patch(`/api/me/addresses/${aliceAddress.id}`)
      .set('Origin', WEB_ORIGIN)
      .send({ label: 'Hacked' })
      .expect(404);
    await bob.agent
      .delete(`/api/me/addresses/${aliceAddress.id}`)
      .set('Origin', WEB_ORIGIN)
      .expect(404);

    const aliceList = (await alice.agent.get('/api/me/addresses')).body.data;
    expect(aliceList).toEqual([expect.objectContaining({ id: aliceAddress.id, label: 'Home' })]);
  });

  it('serves each bearer token only its own profile', async () => {
    const vegToken = await evalToken(app, { diet: 'veg', allergens: ['peanut'], city: 'Pune' });
    const nonVegToken = await evalToken(app, { diet: 'nonveg', allergens: [], city: 'Delhi' });

    const veg = await request(app)
      .get('/api/me/profile')
      .set('Authorization', `Bearer ${vegToken}`)
      .expect(200);
    const nonVeg = await request(app)
      .get('/api/me/profile')
      .set('Authorization', `Bearer ${nonVegToken}`)
      .expect(200);

    expect(veg.body.data).toMatchObject({ diet: 'veg', city: 'Pune', allergens: ['peanut'] });
    expect(nonVeg.body.data).toMatchObject({ diet: 'nonveg', city: 'Delhi', allergens: [] });
    expect(veg.body.data.userId).not.toBe(nonVeg.body.data.userId);
  });

  it('ignores identity hints in the request: only the credential decides who you are', async () => {
    const alice = await signUpWithProfile(app);
    const bob = await signUpWithProfile(app);
    const bobId = (await bob.agent.get('/api/me/profile')).body.data.userId;

    const res = await alice.agent
      .get(`/api/me/profile?userId=${bobId}`)
      .set('X-User-Id', bobId)
      .expect(200);
    expect(res.body.data.userId).not.toBe(bobId);
  });

  it('treats malformed address ids as not found rather than erroring', async () => {
    const alice = await signUpWithProfile(app);
    await alice.agent
      .patch('/api/me/addresses/not-a-uuid')
      .set('Origin', WEB_ORIGIN)
      .send({ label: 'x' })
      .expect(404);
  });
});
