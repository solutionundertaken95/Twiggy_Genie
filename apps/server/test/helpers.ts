import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { pino, type Logger } from 'pino';
import request from 'supertest';
import { afterAll } from 'vitest';
import { createApp, type AppDependencies } from '../src/app.js';
import { createAuth } from '../src/auth/auth.js';
import { parseEnv, type AppConfig } from '../src/config/env.js';
import { createPrisma, type PrismaClient } from '../src/db/prisma.js';
import { REDACTED_PATHS } from '../src/lib/logger.js';
import { loadTestDatabaseUrl } from './test-env.js';

export const WEB_ORIGIN = 'http://localhost:5173';

export function testConfig(overrides: NodeJS.ProcessEnv = {}): AppConfig {
  return parseEnv({
    NODE_ENV: 'test',
    WEB_ORIGINS: WEB_ORIGIN,
    DATABASE_URL: loadTestDatabaseUrl(),
    BETTER_AUTH_SECRET: 'test-secret-that-is-at-least-32-characters-long',
    BETTER_AUTH_URL: 'http://localhost:4000',
    ...overrides,
  });
}

/** One Prisma client per test file, closed automatically at the end of the file. */
let sharedPrisma: PrismaClient | undefined;
export function testPrisma(): PrismaClient {
  if (!sharedPrisma) {
    sharedPrisma = createPrisma(loadTestDatabaseUrl());
    afterAll(async () => {
      await sharedPrisma?.$disconnect();
      sharedPrisma = undefined;
    });
  }
  return sharedPrisma;
}

/** A logger that writes JSON lines into an array, so tests can assert on what gets logged. */
export function captureLogger(): { logger: Logger; lines: string[] } {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      lines.push(chunk.toString());
      callback();
    },
  });
  const logger = pino(
    { level: 'info', redact: { paths: REDACTED_PATHS, censor: '[Redacted]' } },
    stream,
  );
  return { logger, lines };
}

export function createTestApp(
  overrides: NodeJS.ProcessEnv = {},
  genie: AppDependencies['genie'] = { model: null },
) {
  const config = testConfig(overrides);
  const prisma = testPrisma();
  const { logger, lines } = captureLogger();
  const auth = createAuth(prisma, config);
  // Tests never call the real Gemini API: Genie is off unless a test passes a scripted model.
  const app = createApp({ config, logger, prisma, auth, genie });
  return { app, prisma, config, logLines: lines };
}

export type TestApp = ReturnType<typeof createTestApp>['app'];

export const uniqueEmail = (prefix = 'user') => `${prefix}-${randomUUID()}@example.test`;

/** Signs up through Better Auth and returns a supertest agent that carries the session cookie. */
export async function signUp(
  app: TestApp,
  overrides: { email?: string; password?: string; name?: string } = {},
) {
  const email = overrides.email ?? uniqueEmail();
  const password = overrides.password ?? 'correct-horse-battery';
  const agent = request.agent(app);
  const res = await agent
    .post('/api/auth/sign-up/email')
    .set('Origin', WEB_ORIGIN)
    .send({ name: overrides.name ?? 'Test User', email, password });
  if (res.status !== 200)
    throw new Error(`sign-up failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { agent, email, password, userId: (res.body as { user: { id: string } }).user.id };
}

/** Creates an onboarded user with a profile in one step. */
export async function signUpWithProfile(
  app: TestApp,
  profile: Record<string, unknown> = { city: 'Bengaluru', diet: 'veg', allergens: [] },
) {
  const user = await signUp(app);
  const res = await user.agent.patch('/api/me/profile').set('Origin', WEB_ORIGIN).send(profile);
  if (res.status !== 200)
    throw new Error(`profile setup failed: ${res.status} ${JSON.stringify(res.body)}`);
  return user;
}

export async function evalToken(app: TestApp, body: Record<string, unknown>): Promise<string> {
  const res = await request(app).post('/api/eval/token').send(body);
  if (res.status !== 200)
    throw new Error(`eval token failed: ${res.status} ${JSON.stringify(res.body)}`);
  return (res.body as { token: string }).token;
}
