import { Router } from 'express';
import type { ApiSuccess, HealthStatus } from '@twiggy/shared';
import type { AppConfig } from '../../config/env.js';
import type { PrismaClient } from '../../db/prisma.js';

const SERVICE_VERSION = process.env.npm_package_version ?? '0.1.0';
const DB_CHECK_TIMEOUT_MS = 5_000;

async function isDatabaseUp(prisma: PrismaClient): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), DB_CHECK_TIMEOUT_MS);
  });
  try {
    return await Promise.race([prisma.$queryRaw`SELECT 1`.then(() => true), timeout]);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** Liveness + database reachability. 503 when the database is down so platforms can react. */
export function healthRouter(config: Pick<AppConfig, 'NODE_ENV'>, prisma: PrismaClient): Router {
  const router = Router();

  router.get('/', async (_req, res) => {
    const databaseUp = await isDatabaseUp(prisma);
    const body: ApiSuccess<HealthStatus> = {
      data: {
        status: databaseUp ? 'ok' : 'degraded',
        checks: { database: databaseUp ? 'up' : 'down' },
        service: 'twiggy-server',
        version: SERVICE_VERSION,
        environment: config.NODE_ENV,
        uptimeSeconds: Math.round(process.uptime()),
        timestamp: new Date().toISOString(),
      },
    };
    res
      .status(databaseUp ? 200 : 503)
      .set('Cache-Control', 'no-store')
      .json(body);
  });

  return router;
}
