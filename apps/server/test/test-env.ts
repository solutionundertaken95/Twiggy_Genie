import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

/** Loads the root .env and returns the test database URL, refusing to point tests at the dev branch. */
export function loadTestDatabaseUrl(): string {
  const rootEnv = resolve(import.meta.dirname, '../../../.env');
  if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

  const testUrl = process.env.TEST_DATABASE_URL;
  if (!testUrl)
    throw new Error(
      'TEST_DATABASE_URL is not set. Add the Neon "test" branch URL to the root .env.',
    );

  // Guard: tests TRUNCATE tables. Never let them run against the development branch.
  const endpoint = (url: string | undefined) =>
    url ? new URL(url).hostname.split('.')[0]?.replace(/-pooler$/, '') : null;
  const testEndpoint = endpoint(testUrl);
  if (
    testEndpoint === endpoint(process.env.DATABASE_URL) ||
    testEndpoint === endpoint(process.env.DIRECT_DATABASE_URL)
  ) {
    throw new Error(
      'TEST_DATABASE_URL points at the same Neon branch as the dev database. Refusing to run tests.',
    );
  }
  return testUrl;
}
