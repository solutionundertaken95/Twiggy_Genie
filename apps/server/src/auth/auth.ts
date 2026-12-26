import { betterAuth } from 'better-auth';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import type { AppConfig } from '../config/env.js';
import type { PrismaClient } from '../db/prisma.js';

/**
 * Better Auth handles sign-up, sign-in, sign-out and sessions for the web app.
 * - Passwords are hashed with scrypt by Better Auth; we never see or store plaintext.
 * - Sessions are random tokens stored in the Session table and sent as an HttpOnly cookie,
 *   so JavaScript in the page can never read them.
 * - MCP clients and the evaluator use bearer tokens instead (see access-tokens.ts).
 */
/** Set by app.ts from Express's proxy-aware req.ip (any client-sent value is overwritten). */
export const CLIENT_IP_HEADER = 'x-twiggy-client-ip';

export function createAuth(prisma: PrismaClient, config: AppConfig) {
  const isProduction = config.NODE_ENV === 'production';
  return betterAuth({
    database: prismaAdapter(prisma, { provider: 'postgresql' }),
    secret: config.BETTER_AUTH_SECRET,
    baseURL: config.BETTER_AUTH_URL,
    basePath: '/api/auth',
    trustedOrigins: config.WEB_ORIGINS,
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      maxPasswordLength: 128,
      autoSignIn: true, // signing up logs you in straight away
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7, // 7 days
      updateAge: 60 * 60 * 24, // refresh the expiry at most once a day
    },
    rateLimit: {
      // Brute-force protection on sign-in/sign-up. Off in tests so suites can create many users.
      enabled: config.NODE_ENV !== 'test',
      window: 60,
      max: 30,
    },
    advanced: {
      useSecureCookies: isProduction, // `Secure` flag + __Secure- prefix over HTTPS
      defaultCookieAttributes: { httpOnly: true, sameSite: 'lax' },
      // Rate limiting keys on the client IP that app.ts resolved, not on raw X-Forwarded-For.
      ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
    },
    telemetry: { enabled: false },
  });
}

export type Auth = ReturnType<typeof createAuth>;
