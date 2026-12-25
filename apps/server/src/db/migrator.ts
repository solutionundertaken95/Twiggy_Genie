import { createHash, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Pool } from '@neondatabase/serverless';

/**
 * Applies Prisma migration folders (prisma/migrations/<timestamp>_<name>/migration.sql)
 * over Neon's WebSocket driver.
 *
 * Why not just `prisma migrate deploy`? Prisma's migration engine only speaks the Postgres
 * TCP protocol, which the development network blocks. This runner writes exactly the same
 * bookkeeping rows into `_prisma_migrations` (same table, SHA-256 checksum of the file),
 * so `prisma migrate deploy` in CI/Railway sees these migrations as already applied — the
 * two tools are interchangeable.
 */

export const MIGRATIONS_DIR = resolve(import.meta.dirname, '../../prisma/migrations');

const CREATE_TABLE = `
CREATE TABLE IF NOT EXISTS "_prisma_migrations" (
  "id"                  VARCHAR(36) PRIMARY KEY NOT NULL,
  "checksum"            VARCHAR(64) NOT NULL,
  "finished_at"         TIMESTAMPTZ,
  "migration_name"      VARCHAR(255) NOT NULL,
  "logs"                TEXT,
  "rolled_back_at"      TIMESTAMPTZ,
  "started_at"          TIMESTAMPTZ NOT NULL DEFAULT now(),
  "applied_steps_count" INTEGER NOT NULL DEFAULT 0
)`;

// Arbitrary constant: a Postgres advisory lock so two runners never migrate at once.
const MIGRATION_LOCK_ID = 727_001;

interface MigrationFile {
  name: string;
  sql: string;
  checksum: string;
}

export function readMigrations(dir = MIGRATIONS_DIR): MigrationFile[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(dir, entry.name, 'migration.sql')))
    .map((entry) => entry.name)
    .sort()
    .map((name) => {
      const bytes = readFileSync(join(dir, name, 'migration.sql'));
      return {
        name,
        sql: bytes.toString('utf8'),
        checksum: createHash('sha256').update(bytes).digest('hex'),
      };
    });
}

export interface MigrationResult {
  applied: string[];
  alreadyApplied: string[];
}

export async function applyMigrations(
  connectionString: string,
  log: (message: string) => void = () => {},
  dir = MIGRATIONS_DIR,
): Promise<MigrationResult> {
  const pool = new Pool({ connectionString });
  const client = await pool.connect();
  const result: MigrationResult = { applied: [], alreadyApplied: [] };
  try {
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_ID]);
    await client.query(CREATE_TABLE);

    const { rows } = await client.query<{
      migration_name: string;
      checksum: string;
      finished_at: Date | null;
    }>(
      'SELECT migration_name, checksum, finished_at FROM "_prisma_migrations" WHERE rolled_back_at IS NULL',
    );
    const recorded = new Map(rows.map((row) => [row.migration_name, row]));

    for (const migration of readMigrations(dir)) {
      const existing = recorded.get(migration.name);
      if (existing) {
        if (!existing.finished_at) {
          throw new Error(
            `Migration ${migration.name} previously failed; fix the database manually before retrying.`,
          );
        }
        if (existing.checksum !== migration.checksum) {
          throw new Error(
            `Migration ${migration.name} was edited after being applied (checksum mismatch).`,
          );
        }
        result.alreadyApplied.push(migration.name);
        continue;
      }

      log(`Applying ${migration.name}…`);
      // The migration and its bookkeeping row commit together, or not at all.
      await client.query('BEGIN');
      try {
        await client.query(migration.sql);
        await client.query(
          `INSERT INTO "_prisma_migrations" (id, checksum, migration_name, started_at, finished_at, applied_steps_count)
           VALUES ($1, $2, $3, now(), now(), 1)`,
          [randomUUID(), migration.checksum, migration.name],
        );
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
      result.applied.push(migration.name);
    }
    return result;
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_ID]).catch(() => {});
    client.release();
    await pool.end();
  }
}
