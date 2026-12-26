import { randomUUID } from 'node:crypto';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import type { Logger } from 'pino';
import { pinoHttp } from 'pino-http';
import { toNodeHandler } from 'better-auth/node';
import { createGoogle } from '@ai-sdk/google';
import type { LanguageModel } from 'ai';
import type { Auth } from './auth/auth.js';
import { createAuthenticate, requireAuth } from './auth/identity.js';
import type { AppConfig } from './config/env.js';
import type { PrismaClient } from './db/prisma.js';
import { genieRouter } from './genie/genie.routes.js';
import { mcpRouter } from './mcp/mcp.routes.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';
import { cartRouter } from './modules/cart/cart.routes.js';
import { catalogRouter } from './modules/catalog/catalog.routes.js';
import { evalRouter } from './modules/eval/eval.routes.js';
import { healthRouter } from './modules/health/health.routes.js';
import { checkoutRouter, ordersRouter } from './modules/orders/orders.routes.js';
import { profileRouter } from './modules/profile/profile.routes.js';

const REQUEST_ID_PATTERN = /^[\w-]{8,64}$/;

export interface AppDependencies {
  config: AppConfig;
  logger: Logger;
  prisma: PrismaClient;
  auth: Auth;
  /** Test hooks: a scripted model instead of Gemini, and the URL of /mcp on a random port. */
  genie?: { model?: LanguageModel | null; mcpUrl?: () => string };
}

/**
 * Builds the Express application without starting it, so tests can drive it with
 * supertest and index.ts can attach it to a real HTTP server.
 *
 * Middleware order matters: security headers → CORS → request logging → Better Auth
 * (it parses its own bodies, so it goes BEFORE express.json) → body parsing → routes
 * → 404 → error handler (always last).
 */
export function createApp({ config, logger, prisma, auth, genie }: AppDependencies): Express {
  const app = express();

  // Railway terminates TLS at a proxy; trust exactly one hop so req.ip is the real client.
  if (config.NODE_ENV === 'production') app.set('trust proxy', 1);

  app.use(helmet());
  app.use(
    cors({
      origin: config.WEB_ORIGINS, // exact allowlist; requests without an Origin (curl, MCP clients) are unaffected
      credentials: true, // allow the auth session cookie on cross-origin requests
    }),
  );
  app.use(
    pinoHttp({
      logger,
      genReqId: (req, res) => {
        const incoming = req.headers['x-request-id'];
        const id =
          typeof incoming === 'string' && REQUEST_ID_PATTERN.test(incoming)
            ? incoming
            : randomUUID();
        res.setHeader('X-Request-Id', id);
        return id;
      },
      // Log only what is needed to trace a request. Headers (cookies, bearer tokens) are never logged.
      serializers: {
        req: (req: { id: unknown; method: string; url: string }) => ({
          id: req.id,
          method: req.method,
          url: req.url,
        }),
        res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
      },
    }),
  );
  app.all('/api/auth/*splat', toNodeHandler(auth));
  app.use(express.json({ limit: '100kb' }));

  const authenticate = createAuthenticate(prisma, auth);

  app.use('/api/health', healthRouter(config, prisma));
  app.use('/api/eval', evalRouter(prisma, config));
  app.use('/api/me', authenticate, requireAuth, profileRouter(prisma));
  app.use('/api/cart', authenticate, requireAuth, cartRouter(prisma, config));
  app.use('/api/checkout', authenticate, requireAuth, checkoutRouter(prisma, config));
  app.use('/api/orders', authenticate, requireAuth, ordersRouter(prisma, config));
  // MCP (Streamable HTTP, bearer only): thin adapter over the same services as the REST API.
  app.use('/mcp', mcpRouter({ prisma, config, logger }));
  // Genie reaches commerce only through /mcp over HTTP (see genie/mcp-connection.ts).
  const genieModel =
    genie?.model !== undefined
      ? genie.model
      : config.GEMINI_API_KEY
        ? createGoogle({ apiKey: config.GEMINI_API_KEY })(config.GEMINI_MODEL)
        : null;
  const mcpUrl =
    genie?.mcpUrl ?? (() => config.MCP_INTERNAL_URL ?? `http://127.0.0.1:${config.PORT}/mcp`);
  app.use(
    '/api/genie',
    authenticate,
    requireAuth,
    genieRouter(
      { prisma, config, logger, model: genieModel, mcpUrl, cooldownMs: config.GENIE_COOLDOWN_MS },
      config.GENIE_RATE_LIMIT_PER_MINUTE,
    ),
  );
  // Catalogue is public; `authenticate` only personalises it when credentials are present.
  app.use('/api', authenticate, catalogRouter(prisma, config));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
