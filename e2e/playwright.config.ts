import { defineConfig, devices } from '@playwright/test';

/**
 * Browser smoke tests. Playwright starts the API (:4000) and the web dev server (:5173)
 * unless it is already running. They use the database in the root .env.
 * Opening hours are switched off so the run does not depend on the time of day.
 * Genie is never messaged here, so the suite spends no Gemini quota.
 */
export default defineConfig({
  testDir: '.',
  outputDir: '../test-results',
  timeout: 90_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never', outputFolder: '../playwright-report' }]],
  use: {
    baseURL: 'http://localhost:5173',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] }, testIgnore: /mobile/ },
    { name: 'mobile', use: { ...devices['Pixel 7'] }, testMatch: /mobile/ },
  ],
  // Two servers, each with its own readiness URL, so tests never start before the API is up.
  webServer: [
    {
      command: 'npm run build:shared && npx tsx apps/server/src/index.ts',
      cwd: '..',
      url: 'http://localhost:4000/api/health',
      reuseExistingServer: true,
      timeout: 180_000,
      env: { ENFORCE_OPENING_HOURS: 'false' },
    },
    {
      command: 'npm run dev -w @twiggy/web',
      cwd: '..',
      url: 'http://localhost:5173',
      reuseExistingServer: true,
      timeout: 120_000,
    },
  ],
});
