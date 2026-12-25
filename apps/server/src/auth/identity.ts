import type { Request, RequestHandler } from 'express';
import { fromNodeHeaders } from 'better-auth/node';
import { unauthenticated } from '../lib/errors.js';
import type { PrismaClient } from '../db/prisma.js';
import type { Auth } from './auth.js';
import { verifyAccessToken } from './access-tokens.js';

/**
 * Works out WHO is calling, from verified credentials only:
 *   1. `Authorization: Bearer tg_…`  → our hashed access tokens (MCP clients, evaluator)
 *   2. otherwise the Better Auth session cookie (web app)
 * A user id is never taken from the request body, query or tool arguments.
 *
 * If a bearer header is present but invalid we reject immediately rather than falling
 * back to the cookie, so a broken token can never silently act as someone else.
 */
export function createAuthenticate(prisma: PrismaClient, auth: Auth): RequestHandler {
  return async (req, _res, next) => {
    const header = req.headers.authorization;
    if (header !== undefined) {
      const match = /^Bearer\s+(\S+)$/i.exec(header);
      const verified = match ? await verifyAccessToken(prisma, match[1]!) : null;
      if (!verified)
        throw unauthenticated('The access token is missing, invalid, expired or revoked');
      req.auth = { userId: verified.userId, method: 'bearer', tokenKind: verified.kind };
      return next();
    }

    const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
    if (session) req.auth = { userId: session.user.id, method: 'session' };
    next();
  };
}

/** Guards a route: 401 unless `authenticate` identified the caller. */
export const requireAuth: RequestHandler = (req, _res, next) => {
  if (!req.auth) throw unauthenticated();
  next();
};

/** Convenience for handlers that run after requireAuth. */
export function currentUserId(req: Request): string {
  if (!req.auth) throw unauthenticated();
  return req.auth.userId;
}
