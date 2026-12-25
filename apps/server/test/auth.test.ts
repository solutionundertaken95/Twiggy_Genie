import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { generateRawToken, hashToken, issueAccessToken } from '../src/auth/access-tokens.js';
import { createTestApp, signUp, uniqueEmail, WEB_ORIGIN } from './helpers.js';

describe('email/password authentication (Better Auth)', () => {
  const { app, prisma } = createTestApp();

  it('signs a user up, starts a session cookie and serves their (not yet onboarded) profile', async () => {
    const { agent, email } = await signUp(app, { name: 'Asha' });
    const res = await agent.get('/api/me/profile').expect(200);
    expect(res.body.data).toMatchObject({
      name: 'Asha',
      email,
      onboarded: false,
      city: null,
      diet: null,
    });
  });

  it('sets the session cookie as HttpOnly', async () => {
    const res = await request(app)
      .post('/api/auth/sign-up/email')
      .set('Origin', WEB_ORIGIN)
      .send({ name: 'Cookie Check', email: uniqueEmail(), password: 'correct-horse-battery' })
      .expect(200);
    const cookies = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
    const session = cookies.find((c) => c.includes('session_token'));
    expect(session).toBeDefined();
    expect(session).toMatch(/HttpOnly/i);
    expect(session).toMatch(/SameSite=Lax/i);
  });

  it('stores only a password hash, never the plaintext', async () => {
    const { userId, password } = await signUp(app);
    const account = await prisma.account.findFirstOrThrow({
      where: { userId, providerId: 'credential' },
    });
    expect(account.password).toBeTruthy();
    expect(account.password).not.toContain(password);
  });

  it('logs in with the right password and rejects the wrong one', async () => {
    const { email, password } = await signUp(app);

    await request(app)
      .post('/api/auth/sign-in/email')
      .set('Origin', WEB_ORIGIN)
      .send({ email, password: 'wrong-password' })
      .expect(401);

    const agent = request.agent(app);
    await agent
      .post('/api/auth/sign-in/email')
      .set('Origin', WEB_ORIGIN)
      .send({ email, password })
      .expect(200);
    await agent.get('/api/me/profile').expect(200);
  });

  it('rejects too-short passwords and duplicate emails at sign-up', async () => {
    await request(app)
      .post('/api/auth/sign-up/email')
      .set('Origin', WEB_ORIGIN)
      .send({ name: 'Short', email: uniqueEmail(), password: 'short' })
      .expect(400);

    const { email } = await signUp(app);
    const duplicate = await request(app)
      .post('/api/auth/sign-up/email')
      .set('Origin', WEB_ORIGIN)
      .send({ name: 'Again', email, password: 'another-long-password' });
    expect(duplicate.status).toBeGreaterThanOrEqual(400);
  });

  it('ends the session on sign-out', async () => {
    const { agent } = await signUp(app);
    await agent.post('/api/auth/sign-out').set('Origin', WEB_ORIGIN).send({}).expect(200);
    await agent.get('/api/me/profile').expect(401);
  });

  it('requires authentication for /api/me routes', async () => {
    const res = await request(app).get('/api/me/profile').expect(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });
});

describe('bearer access tokens', () => {
  const { app, prisma } = createTestApp();

  it('authenticates a valid token and stores only its SHA-256 hash', async () => {
    const { userId } = await signUp(app);
    const { token } = await issueAccessToken(prisma, { userId, kind: 'PERSONAL', ttlMs: 60_000 });

    await request(app).get('/api/me/profile').set('Authorization', `Bearer ${token}`).expect(200);

    const stored = await prisma.mcpAccessToken.findMany({ where: { userId } });
    expect(stored).toHaveLength(1);
    expect(stored[0]!.tokenHash).toBe(hashToken(token));
    expect(JSON.stringify(stored)).not.toContain(token);
  });

  it('rejects unknown, malformed, expired and revoked tokens', async () => {
    const { userId } = await signUp(app);
    const expired = await issueAccessToken(prisma, { userId, kind: 'PERSONAL', ttlMs: -1_000 });
    const revoked = await issueAccessToken(prisma, { userId, kind: 'PERSONAL', ttlMs: 60_000 });
    await prisma.mcpAccessToken.updateMany({
      where: { tokenHash: hashToken(revoked.token) },
      data: { revokedAt: new Date() },
    });

    for (const header of [
      `Bearer ${generateRawToken()}`, // well-formed but unknown
      'Bearer not-a-twiggy-token',
      'Basic dXNlcjpwYXNz',
      'Bearer',
      `Bearer ${expired.token}`,
      `Bearer ${revoked.token}`,
    ]) {
      const res = await request(app).get('/api/me/profile').set('Authorization', header);
      expect(res.status, header).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHENTICATED');
    }
  });

  it('does not fall back to the session cookie when a bad bearer token is sent', async () => {
    const { agent } = await signUp(app);
    await agent.get('/api/me/profile').set('Authorization', 'Bearer tg_invalid').expect(401);
  });
});
