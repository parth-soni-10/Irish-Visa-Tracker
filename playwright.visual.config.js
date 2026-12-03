/**
 * Dedicated Playwright config for the wide-viewport visual sweep.
 *
 * Run:  npm run test:visual
 *
 * This is kept separate from playwright.config.js so the 166-page x 3-width
 * sweep does not run in every PR's focused e2e job; it is a fuller, on-demand
 * layout gate. It serves the built tree the same way Pages does, via wrangler.
 */
import { defineConfig, devices } from '@playwright/test';

const baseURL = process.env.E2E_BASE_URL || 'http://127.0.0.1:8788';
const port = new URL(baseURL).port || '8788';

export default defineConfig({
  testDir: '.',
  testMatch: ['visual-sweep-tests.js'],
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : 4,
  reporter: [['list']],
  use: {
    baseURL,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    actionTimeout: 10000,
    navigationTimeout: 30000,
    serviceWorkers: 'block',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: `npx wrangler@4.170.0 pages dev .pages-dist --port ${port} --binding CF_PAGES_BRANCH=main`,
        url: baseURL + '/',
        reuseExistingServer: !process.env.CI,
        timeout: 120000,
        stdout: 'pipe',
        stderr: 'pipe',
      },
  timeout: 60000,
  expect: { timeout: 10000 },
});
