/**
 * Applies pending migrations over Neon's WebSocket driver.
 *   npm run db:migrate                 # dev branch
 *   npm run db:migrate -- --target test
 */
import { applyMigrations } from '../src/db/migrator.js';
import { resolveTargetUrl } from './target.js';

const { label, url } = resolveTargetUrl(process.argv.slice(2));
try {
  const result = await applyMigrations(url, (message) => console.log(message));
  console.log(
    `${label}: ${result.applied.length} migration(s) applied, ${result.alreadyApplied.length} already up to date.`,
  );
} catch (error) {
  console.error(`Migration failed on ${label}:`, error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
