import { defineConfig, devices } from '@playwright/test';

/*
 * Browser E2E against the REAL API (spec §14: no mocks in integration runs).
 * Prerequisites (see CLAUDE.md): API running on 127.0.0.1:3001 (`npm run dev` at the repo root). Its first start on
 * a fresh database writes role logins to `.local/dev/credentials.json` (gitignored) or to PM_E2E_CREDENTIALS.
 * Uses the installed Chrome channel; set PM_E2E_BROWSER=chromium to use Playwright's bundled build.
 */
const channel = process.env.PM_E2E_BROWSER === 'chromium' ? undefined : 'chrome';

export default defineConfig({
  testDir: '../../tests/e2e',
  outputDir: './test-results/e2e',
  globalSetup: '../../tests/e2e/global-setup.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list'], ['html', { outputFolder: 'playwright-report', open: 'never' }]],
  use: {
    baseURL: process.env.PM_E2E_BASE_URL ?? 'http://localhost:5173',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    ...devices['Desktop Chrome'],
    channel,
  },
  webServer: {
    command: 'npx vite --port 5173 --strictPort',
    url: 'http://localhost:5173',
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
