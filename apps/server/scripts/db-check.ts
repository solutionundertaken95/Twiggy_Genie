/**
 * Connectivity and status check for the database branches. Prints names and results only, never secrets.
 *   npm run db:check
 */
import { Pool } from '@neondatabase/serverless';
import { readMigrations } from '../src/db/migrator.js';
import { resolveTargetUrl } from './target.js';

resolveTargetUrl([]); // loads .env
const targets = ['DATABASE_URL', 'DIRECT_DATABASE_URL', 'TEST_DATABASE_URL'] as const;
const expectedMigrations = readMigrations().map((m) => m.name);
let failures = 0;

for (const variable of targets) {
  const url = process.env[variable];
  if (!url) {
    console.log(`FAIL  ${variable} is not set`);
    failures++;
    continue;
  }
  const pool = new Pool({ connectionString: url });
  const started = Date.now();
  try {
    const version = await pool.query<{ v: string }>(
      `SELECT current_setting('server_version') AS v`,
    );
    const hasTable = await pool.query<{ exists: boolean }>(
      `SELECT to_regclass('"_prisma_migrations"') IS NOT NULL AS exists`,
    );
    let migrationInfo = 'no migrations applied yet';
    let catalogue = '';
    if (hasTable.rows[0]?.exists) {
      const applied = await pool.query<{ migration_name: string }>(
        `SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`,
      );
      const names = new Set(applied.rows.map((r) => r.migration_name));
      const pending = expectedMigrations.filter((n) => !names.has(n));
      migrationInfo =
        pending.length === 0 ? 'migrations up to date' : `${pending.length} migration(s) pending`;
      const counts = await pool.query<{ r: number; d: number }>(
        `SELECT (SELECT count(*)::int FROM "Restaurant") AS r, (SELECT count(*)::int FROM "Dish") AS d`,
      );
      catalogue = ` · ${counts.rows[0]?.r ?? 0} restaurants, ${counts.rows[0]?.d ?? 0} dishes`;
    }
    console.log(
      `PASS  ${variable}: connected in ${Date.now() - started} ms · Postgres ${version.rows[0]?.v} · ${migrationInfo}${catalogue}`,
    );
  } catch (error) {
    failures++;
    const message =
      error instanceof Error
        ? error.message.replace(/postgres(ql)?:\/\/\S+/g, '<url>')
        : String(error);
    console.log(`FAIL  ${variable}: ${message.slice(0, 160)}`);
  } finally {
    await pool.end();
  }
}
process.exitCode = failures > 0 ? 1 : 0;
console.log(failures > 0 ? `\n${failures} check(s) failed` : '\nAll database checks passed');
