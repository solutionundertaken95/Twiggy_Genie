import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    // Migrates + seeds the Neon *test* branch once and wipes user data before the run.
    globalSetup: ['./test/global-setup.ts'],
    // Test files share one database, so run them one after another.
    fileParallelism: false,
    // Every test talks to a remote Neon database; a busy network can make one test slow.
    testTimeout: 60_000,
    hookTimeout: 180_000,
  },
});
