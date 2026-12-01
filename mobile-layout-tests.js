/**
 * Layout invariants for the phone experience. Product-flow tests prove that a
 * journey works; these assertions stop it becoming cramped or undiscoverable
 * again while the markup and cascade evolve.
 */
import { test, expect } from '@playwright/test';

const BASE_URL = process.env.E2E_BASE_URL || 'http://127.0.0.1:8788';
const ROUTES = ['/', '/status', '/daily-summaries', '/visa-processing-times', '/contact'];

test.describe.configure({ retries: 1 });
test.use({ serviceWorkers: 'block' });

for (const width of [360, 390, 414]) {
  test(`phone layout holds at ${width}px`, async ({ page }) => {
    test.setTimeout(90000);
    await page.setViewportSize({ width, height: 740 });
    for (const route of ROUTES) {
      await page.goto(BASE_URL + route, { waitUntil: 'domcontentloaded' });
      await page.evaluate(() => (document.fonts ? document.fonts.ready : Promise.resolve()));
      await page.waitForTimeout(350);
      const result = await page.evaluate(() => {
        const visible = (element) => {
          const style = getComputedStyle(element);
          const rect = element.getBoundingClientRect();
          return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
        };
        const smallFields = [...document.querySelectorAll(
          'main input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]), main select, main textarea',
        )].filter(visible).filter((element) => parseFloat(getComputedStyle(element).fontSize) < 16)
          .map((element) => element.id || element.name || element.tagName);
        const smallControls = [...document.querySelectorAll('main button, main select, main details > summary')]
          .filter(visible).filter((element) => element.getBoundingClientRect().height < 43.5)
          .map((element) => `${element.tagName}.${element.className}`);
        const cover = document.querySelector('.bp-page-cover');
        return {
          overflow: document.documentElement.scrollWidth > innerWidth,
          smallFields,
          smallControls,
          coverRatio: cover ? cover.getBoundingClientRect().height / innerHeight : 0,
        };
      });
      expect(result.overflow, `${route} overflows horizontally at ${width}px`).toBe(false);
      expect(result.smallFields, `${route} has fields that trigger iOS input zoom`).toEqual([]);
      expect(result.smallControls, `${route} has controls below 44px`).toEqual([]);
      expect(result.coverRatio, `${route} cover crowds out the content`).toBeLessThan(0.7);
    }
  });

  test(`all tracker sections stay visible at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 740 });
    await page.goto(`${BASE_URL}/?tracker=visa&tab=search`, { waitUntil: 'domcontentloaded' });
    const pills = page.locator('.navpills .navpill');
    await expect(pills).toHaveCount(5);
    await expect(pills.first()).toBeVisible({ timeout: 15000 });
    await expect(page.locator('#tracker-section')).toBeHidden();
    const sizes = await pills.evaluateAll((elements) => elements.map((element) => ({
      height: element.getBoundingClientRect().height,
      right: element.getBoundingClientRect().right,
    })));
    for (const size of sizes) {
      expect(size.height).toBeGreaterThanOrEqual(44);
      expect(size.right).toBeLessThanOrEqual(width + 1);
    }
    await page.locator('.navpill[data-tab="history"]').click();
    await expect(page.locator('.navpill[data-tab="history"]')).toHaveClass(/active/);
  });
}

test('content pages keep search, daily and alerts within thumb reach', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 740 });
  await page.goto(BASE_URL + '/status', { waitUntil: 'domcontentloaded' });
  const quicknav = page.locator('.mobile-quicknav');
  await expect(quicknav).toBeVisible();
  await expect(quicknav.locator('a')).toHaveCount(3);
  const metrics = await quicknav.evaluate((element) => ({
    position: getComputedStyle(element).position,
    bottom: element.getBoundingClientRect().bottom,
    viewport: innerHeight,
    heights: [...element.querySelectorAll('a')].map((link) => link.getBoundingClientRect().height),
  }));
  expect(metrics.position).toBe('fixed');
  expect(metrics.bottom).toBeLessThanOrEqual(metrics.viewport + 1);
  for (const height of metrics.heights) expect(height).toBeGreaterThanOrEqual(44);

  await page.goto(BASE_URL + '/', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.mobile-quicknav')).toBeHidden();
});
