/**
 * Playwright Configuration for E2E Tests
 */

import { defineConfig, devices } from '@playwright/test';

const baseURL = process.env.E2E_BASE_URL || 'http://127.0.0.1:8788';
const port = new URL(baseURL).port || '8788';

export default defineConfig({
  testDir: '.',
  testMatch: ['e2e-tests.js', 'chrome-tests.js', 'mobile-flow-tests.js', 'mobile-layout-tests.js', 'print-tests.js', 'a11y-interaction-tests.js', 'micro-ux-tests.js'],
  // Local worktrees carry their own node_modules and Playwright copy. They are
  // not part of this checkout's test suite (CI has no .worktrees directory).
  testIgnore: ['**/.worktrees/**'],
  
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
  
  // Global setup - start dev server. The tests exercise the built site, the
  // same tree the deploy uploads; serving the source directory skips the
  // generated bundle and the status-page wiring that production ships.
  webServer: {
    command: `npx wrangler@4.170.0 pages dev .pages-dist --port ${port} --binding CF_PAGES_BRANCH=main`,
    url: baseURL + '/',
    // The required chrome gate starts its own server on the target port and
    // asks Playwright to reuse it; the nightly job may start one too.
    reuseExistingServer: Boolean(process.env.E2E_BASE_URL) || !process.env.CI,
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