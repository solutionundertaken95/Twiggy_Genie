import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'prisma/config';

// The Prisma CLI does not read .env files itself in Prisma 7, so load the repository-root one.
const rootEnv = resolve(import.meta.dirname, '../../.env');
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

/**
 * Which database the Prisma CLI (migrate deploy / migrate dev) talks to:
 * - MIGRATE_DATABASE_URL: set by scripts/migrate-new.ts to Prisma's local dev database
 *   (used to author migrations, because the corporate proxy blocks Postgres TCP to Neon);
 * - DIRECT_DATABASE_URL: the normal direct Neon URL (used by `prisma migrate deploy` in CI / Railway).
 * `prisma generate` needs no database, so an empty URL is fine there.
 */
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    url: process.env.MIGRATE_DATABASE_URL ?? process.env.DIRECT_DATABASE_URL ?? '',
    shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL,
  },
});
