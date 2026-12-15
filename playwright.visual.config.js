/**
 * Dedicated Playwright config for the wide-viewport visual sweep.
 *
 * Run:  npm run test:visual
 *
 * This is kept separate from playwright.config.js so the 166-page x 3-width
 * sweep does not run in every PR's focused e2e job; it is a fuller, on-demand
 * layout gate. It serves the built tree the same way Pages does, via wrangler,
 * on a free port so a stale fixed-port server cannot answer instead.
 */
import { defineConfig, devices } from '@playwright/test';
import { freePort } from './tools/qa/playwright-server.mjs';

const externalBaseURL = process.env.E2E_BASE_URL;
// One port for every load of this config (runner and workers).
const chosenPort = process.env.PLAYWRIGHT_SERVER_PORT;
const port = externalBaseURL ? null : (chosenPort || String(await freePort()));
if (!externalBaseURL && !chosenPort) process.env.PLAYWRIGHT_SERVER_PORT = port;
const baseURL = externalBaseURL || `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: '.',
  testMatch: ['visual-sweep-tests.js'],
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : 4,
  reporter: [['list']],
  globalSetup: './tools/qa/playwright-global-setup.mjs',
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
  webServer: externalBaseURL
    ? undefined
    : {
        command: `npx wrangler@4.170.0 pages dev .pages-dist --port ${port} --binding CF_PAGES_BRANCH=main`,
        url: baseURL + '/',
        reuseExistingServer: false,
        timeout: 120000,
        stdout: 'pipe',
        stderr: 'pipe',
      },
  timeout: 60000,
  expect: { timeout: 10000 },
});
