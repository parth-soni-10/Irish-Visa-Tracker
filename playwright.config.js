/**
 * Playwright Configuration for E2E Tests
 *
 * With no E2E_BASE_URL, Playwright starts its own server on a free port (port
 * 0) and serves `.pages-dist`, then stops it after the run. A fixed port could
 * hold a stale local server that serves the source tree, so the suite would
 * test the wrong site. The global setup also checks that the served page is
 * the built one, including when E2E_BASE_URL points at an existing server.
 */

import { defineConfig, devices } from '@playwright/test';
import { freePort } from './tools/qa/playwright-server.mjs';

const externalBaseURL = process.env.E2E_BASE_URL;
// Playwright loads this config more than once (the runner and each worker or
// retry). Choose the free port once and pass it down, or every load gets a
// different port and the tests hit a server that is not there.
const chosenPort = process.env.PLAYWRIGHT_SERVER_PORT;
const port = externalBaseURL ? null : (chosenPort || String(await freePort()));
if (!externalBaseURL && !chosenPort) process.env.PLAYWRIGHT_SERVER_PORT = port;
const baseURL = externalBaseURL || `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: '.',
  testMatch: ['e2e-tests.js', 'chrome-tests.js', 'mobile-flow-tests.js', 'mobile-layout-tests.js', 'print-tests.js', 'a11y-interaction-tests.js', 'micro-ux-tests.js'],
  // Local worktrees carry their own node_modules and Playwright copy. They are
  // not part of this checkout's test suite (CI has no .worktrees directory).
  testIgnore: ['**/.worktrees/**'],

  // Fail before a test if the server is not serving the build in .pages-dist.
  globalSetup: './tools/qa/playwright-global-setup.mjs',

  // Run tests in parallel
  fullyParallel: true,

  // Fail the build on CI if you accidentally left test.only in the source code
  forbidOnly: !!process.env.CI,

  // Retry on CI only
  retries: process.env.CI ? 2 : 1,

  // Opt out of parallel tests on CI
  workers: process.env.CI ? 1 : 2,

  // Reporter
  reporter: [
    ['html', { outputFolder: 'playwright-report', open: 'never' }],
    ['list'],
    ['json', { outputFile: 'test-results.json' }]
  ],

  // Shared settings
  use: {
    baseURL,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    actionTimeout: 10000,
    navigationTimeout: 30000,
  },

  // Projects for different browsers
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'firefox',
      use: { ...devices['Desktop Firefox'] },
    },
    {
      name: 'webkit',
      use: { ...devices['Desktop Safari'] },
    },

    // Mobile viewports
    {
      name: 'Mobile Chrome',
      use: { ...devices['Pixel 5'] },
    },
    {
      name: 'Mobile Safari',
      use: { ...devices['iPhone 12'] },
    },
  ],

  // An existing server (CI starts one, or a developer sets E2E_BASE_URL) is
  // reused after the built-tree check above. Otherwise this config owns the
  // server on a free port, and Playwright stops it when the run ends.
  webServer: externalBaseURL ? undefined : {
    command: `npx wrangler@4.170.0 pages dev .pages-dist --port ${port} --binding CF_PAGES_BRANCH=main`,
    url: baseURL + '/',
    reuseExistingServer: false,
    timeout: 180000,
    stdout: 'pipe',
    stderr: 'pipe',
  },

  // Global timeout
  timeout: 180000,
  expect: {
    timeout: 10000,
  }
});
