import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Shared by the database scripts: loads the root .env and picks the database to act on.
 * `--target dev` (default) → DIRECT_DATABASE_URL, `--target test` → TEST_DATABASE_URL.
 * Only the target label is ever printed, never the URL (it contains a password).
 */
export function resolveTargetUrl(argv: string[]): { label: string; url: string } {
  const rootEnv = resolve(import.meta.dirname, '../../../.env');
  if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

  const flagIndex = argv.indexOf('--target');
  const target = flagIndex >= 0 ? argv[flagIndex + 1] : 'dev';
  const variable =
    target === 'test' ? 'TEST_DATABASE_URL' : target === 'dev' ? 'DIRECT_DATABASE_URL' : null;
  if (!variable) throw new Error(`Unknown --target "${target}". Use "dev" or "test".`);

  const url = process.env[variable];
  if (!url) throw new Error(`${variable} is not set. Add it to the repository-root .env file.`);
  return { label: `${target} database (${variable})`, url };
}
