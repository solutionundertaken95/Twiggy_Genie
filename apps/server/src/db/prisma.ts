import { PrismaNeon } from '@prisma/adapter-neon';
import { PrismaClient } from '../generated/prisma/client.js';

/**
 * Creates the Prisma client.
 *
 * We use Neon's WebSocket driver (port 443) instead of a plain TCP Postgres driver
 * (port 5432): it works through corporate proxies that block the Postgres wire
 * protocol, and it supports real interactive transactions (BEGIN … SELECT … FOR UPDATE … COMMIT),
 * which checkout relies on. It works the same locally, in CI and on Railway.
 */
export function createPrisma(connectionString: string): PrismaClient {
  const adapter = new PrismaNeon({ connectionString });
  return new PrismaClient({ adapter });
}

export type { PrismaClient };
