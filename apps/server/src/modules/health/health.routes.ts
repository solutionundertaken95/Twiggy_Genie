import { Router } from 'express';
import type { ApiSuccess, HealthStatus } from '@twiggy/shared';
import type { AppConfig } from '../../config/env.js';

const SERVICE_VERSION = process.env.npm_package_version ?? '0.1.0';

/** Liveness check used by Railway and uptime monitors. A database check is added in Phase 2. */
export function healthRouter(config: Pick<AppConfig, 'NODE_ENV'>): Router {
  const router = Router();

  router.get('/', (_req, res) => {
    const body: ApiSuccess<HealthStatus> = {
      data: {
        status: 'ok',
        service: 'twiggy-server',
        version: SERVICE_VERSION,
        environment: config.NODE_ENV,
        uptimeSeconds: Math.round(process.uptime()),
        timestamp: new Date().toISOString(),
      },
    };
    res.set('Cache-Control', 'no-store').json(body);
  });

  return router;
}
