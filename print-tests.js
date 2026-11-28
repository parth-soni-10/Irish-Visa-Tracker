/**
 * Print styles for the decision pages.
 *
 * Office, report-archive and after-decision pages should print their content,
 * tables and official source links without the site header, footer or forms.
 * The print timestamp is written by site-chrome.js.
 */

import { test, expect } from '@playwright/test';

const CASES = [
  {
    name: 'office page',
    path: '/new-delhi-visa-decisions',
    table: '.office-table',
    source: 'a[data-office="source-file"]',
  },
  {
    name: 'report archive',
    path: '/reports',
    table: '.office-table',
    source: 'a[href^="https://www.ireland.ie"], a[href^="https://www.irishimmigration.ie"]',
  },
  {
    name: 'after approval',
    path: '/after-approval',
    source: 'a[href^="https://www.irishimmigration.ie"]',
  },
  {
    name: 'after refusal',
    path: '/after-refusal',
    source: 'a[href^="https://www.irishimmigration.ie"]',
  },
];

test.describe('Print styles', () => {
  for (const item of CASES) {
    test(`${item.name} prints its content and official sources`, async ({ page }) => {
      await page.goto(item.path, { waitUntil: 'domcontentloaded' });
      await page.emulateMedia({ media: 'print' });

      await expect(page.locator('header.sitebar')).toBeHidden();
      await expect(page.locator('footer.sitebar-footer')).toBeHidden();
      await expect(page.locator('main.page')).toBeVisible();
      await expect(page.locator('main.page h1').first()).toBeVisible();

      const printDate = await page.locator('body').getAttribute('data-print-date');
      expect(printDate, 'print date is stamped onto the body').toMatch(/\d{4}/);
      const before = await page.evaluate(() => getComputedStyle(document.body, '::before').content);
      expect(before).toContain('printed');
      expect(before).toContain(printDate);

      if (item.table) {
        await expect(page.locator(item.table).first()).toBeVisible();
      }
      await expect(page.locator(item.source).first()).toBeVisible();
    });
  }
});
