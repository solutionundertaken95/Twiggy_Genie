import { randomUUID } from 'node:crypto';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import type { Logger } from 'pino';
import { pinoHttp } from 'pino-http';
import type { AppConfig } from './config/env.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';
import { healthRouter } from './modules/health/health.routes.js';

const REQUEST_ID_PATTERN = /^[\w-]{8,64}$/;

export interface AppDependencies {
  config: AppConfig;
  logger: Logger;
}

/**
 * Builds the Express application without starting it, so tests can drive it with
 * supertest and index.ts can attach it to a real HTTP server.
 *
 * Middleware order matters: security headers → CORS → request logging → body parsing
 * → routes → 404 → error handler (always last).
 */
export function createApp({ config, logger }: AppDependencies): Express {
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
  app.use(express.json({ limit: '100kb' }));

  app.use('/api/health', healthRouter(config));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
