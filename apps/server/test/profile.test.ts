import { describe, expect, it } from 'vitest';
import { createTestApp, signUp, signUpWithProfile, WEB_ORIGIN } from './helpers.js';

describe('profile onboarding and updates', () => {
  const { app } = createTestApp();

  it('requires city and diet to complete onboarding', async () => {
    const { agent } = await signUp(app);
    const res = await agent
      .patch('/api/me/profile')
      .set('Origin', WEB_ORIGIN)
      .send({ allergens: ['peanut'] })
      .expect(400);
    expect(res.body.error.details.missing).toEqual(['city', 'diet']);
  });

  it('creates the profile with normalised values', async () => {
    const { agent } = await signUp(app);
    const res = await agent
      .patch('/api/me/profile')
      .set('Origin', WEB_ORIGIN)
      .send({
        name: 'Ravi',
        city: 'bangalore',
        diet: 'Vegetarian',
        allergens: ['Peanuts', 'milk'],
        budgetRupees: 450,
        maxSpiceLevel: 3,
        preferredCuisines: ['South Indian'],
      })
      .expect(200);
    expect(res.body.data).toMatchObject({
      name: 'Ravi',
      onboarded: true,
      city: 'Bengaluru',
      diet: 'veg',
      allergens: ['dairy', 'peanut'],
      budgetRupees: 450,
      maxSpiceLevel: 3,
      preferredCuisines: ['South Indian'],
      profileVersion: 1,
    });
  });

  it('bumps profileVersion only for safety-relevant changes', async () => {
    const { agent } = await signUpWithProfile(app, { city: 'Delhi', diet: 'veg', allergens: [] });
    const patch = (body: object) =>
      agent.patch('/api/me/profile').set('Origin', WEB_ORIGIN).send(body).expect(200);

    expect((await patch({ preferredCuisines: ['Chinese'] })).body.data.profileVersion).toBe(1);
    expect((await patch({ allergens: [] })).body.data.profileVersion).toBe(1); // unchanged set
    expect((await patch({ allergens: ['soy'] })).body.data.profileVersion).toBe(2);
    expect((await patch({ diet: 'jain' })).body.data.profileVersion).toBe(3);
    expect((await patch({ budgetRupees: 300 })).body.data.profileVersion).toBe(4);
    expect((await patch({ budgetRupees: null })).body.data.profileVersion).toBe(5);
    expect((await patch({ city: 'Delhi' })).body.data.profileVersion).toBe(5); // same city
  });

  it('rejects unknown fields (e.g. an attempt to set userId) and invalid values', async () => {
    const { agent } = await signUpWithProfile(app);
    for (const body of [
      { userId: 'someone-else' },
      { isEvalAccount: true },
      { maxSpiceLevel: 9 },
      { allergens: ['fish'] },
    ]) {
      const res = await agent.patch('/api/me/profile').set('Origin', WEB_ORIGIN).send(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
  });
});

describe('delivery addresses', () => {
  const { app } = createTestApp();
  const address = { label: 'Home', line1: '12 MG Road', city: 'Bengaluru', pincode: '560001' };

  it('makes the first address the default and keeps exactly one default', async () => {
    const { agent } = await signUpWithProfile(app);
    const first = await agent
      .post('/api/me/addresses')
      .set('Origin', WEB_ORIGIN)
      .send(address)
      .expect(201);
    expect(first.body.data.isDefault).toBe(true);

    const second = await agent
      .post('/api/me/addresses')
      .set('Origin', WEB_ORIGIN)
      .send({ ...address, label: 'Office', isDefault: true })
      .expect(201);
    expect(second.body.data.isDefault).toBe(true);

    const list = await agent.get('/api/me/addresses').expect(200);
    expect(list.body.data.filter((a: { isDefault: boolean }) => a.isDefault)).toHaveLength(1);
    expect(list.body.data[0].label).toBe('Office');
  });

  it('accepts coordinates inside the city and rejects ones outside it', async () => {
    const { agent } = await signUpWithProfile(app);
    await agent
      .post('/api/me/addresses')
      .set('Origin', WEB_ORIGIN)
      .send({ ...address, lat: 12.9716, lng: 77.5946 }) // central Bengaluru
      .expect(201);
    const res = await agent
      .post('/api/me/addresses')
      .set('Origin', WEB_ORIGIN)
      .send({ ...address, lat: 19.076, lng: 72.8777 }) // Mumbai
      .expect(400);
    expect(res.body.error.message).toMatch(/outside our Bengaluru delivery area/);

    await agent
      .post('/api/me/addresses')
      .set('Origin', WEB_ORIGIN)
      .send({ ...address, lat: 12.97 })
      .expect(400);
  });

  it('updates, deletes and promotes a new default when the default is removed', async () => {
    const { agent } = await signUpWithProfile(app);
    const home = (await agent.post('/api/me/addresses').set('Origin', WEB_ORIGIN).send(address))
      .body.data;
    const office = (
      await agent
        .post('/api/me/addresses')
        .set('Origin', WEB_ORIGIN)
        .send({ ...address, label: 'Office' })
    ).body.data;

    const renamed = await agent
      .patch(`/api/me/addresses/${office.id}`)
      .set('Origin', WEB_ORIGIN)
      .send({ label: 'Work' })
      .expect(200);
    expect(renamed.body.data.label).toBe('Work');

    await agent.delete(`/api/me/addresses/${home.id}`).set('Origin', WEB_ORIGIN).expect(204);
    const list = await agent.get('/api/me/addresses').expect(200);
    expect(list.body.data).toEqual([expect.objectContaining({ id: office.id, isDefault: true })]);
  });

  it('bumps profileVersion when the default delivery address changes', async () => {
    const { agent } = await signUpWithProfile(app);
    const before = (await agent.get('/api/me/profile')).body.data.profileVersion;
    await agent.post('/api/me/addresses').set('Origin', WEB_ORIGIN).send(address).expect(201);
    const after = (await agent.get('/api/me/profile')).body.data.profileVersion;
    expect(after).toBe(before + 1);
  });
});
