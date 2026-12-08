import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

// Keyboard, zoom/reflow and an INP proxy. These run in the nightly deep suite,
// not the two required PR checks.
test.describe('keyboard, reflow and interaction latency', () => {
  test('skip link moves focus and Escape closes a menu back to its trigger', async ({ page }) => {
    await page.goto('/visa');
    // The shared chrome script arrives with the post-paint bundle; until it
    // runs the static <details> has no Escape handler. Wait for its theme
    // write, which is the first thing it does.
    await page.waitForFunction(() => document.documentElement.hasAttribute('data-theme'));
    const skip = page.locator('a.skip-link').first();
    await skip.focus();
    await expect(skip).toBeFocused();
    await skip.press('Enter');
    await expect(page.locator('#visa-dash')).toBeFocused();

    const details = page.locator('details.sitebar-more').first();
    if (await details.count()) {
      const summary = details.locator('summary').first();
      await summary.focus();
      await summary.press('Enter');
      await expect(details).toHaveAttribute('open', '');
      await page.keyboard.press('Escape');
      await expect(details).not.toHaveAttribute('open', '');
      await expect(summary).toBeFocused();
    }
  });

  test('320px and 200% text do not create horizontal overflow', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    for (const path of ['/', '/visa', '/help', '/status']) {
      await page.goto(path);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `${path} at 320px`).toBeLessThanOrEqual(1);
    }
    await page.goto('/help');
    await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, '/help at 200% text').toBeLessThanOrEqual(1);
  });

  test('a tab switch paints within the interaction budget', async ({ page }) => {
    await page.goto('/visa');
    await page.waitForSelector('.navpill[data-tab="alerts"]');
    const elapsed = await page.evaluate(async () => {
      const button = document.querySelector('.navpill[data-tab="alerts"]');
      const body = document.getElementById('tab-body');
      const start = performance.now();
      button.click();
      await new Promise((resolve) => {
        const observer = new MutationObserver(() => {
          observer.disconnect();
          requestAnimationFrame(() => resolve());
        });
        observer.observe(body, { childList: true, subtree: true });
        setTimeout(resolve, 3000);
      });
      return performance.now() - start;
    });
    expect(elapsed, 'tab switch to first paint').toBeLessThan(1500);
  });

  test('alerts tab shows a sample, Telegram delivery, office watch and announces the switch', async ({ page }) => {
    await page.goto('/visa');
    // The navpill exists in the static shell before its click handler does.
    await page.waitForSelector('#visa-dash[data-visa-ready="search"]');
    await page.locator('.navpill[data-tab="alerts"]').click();
    await expect(page.locator('#tab-announcer')).toHaveText('Showing Alerts tab.');
    await expect(page.getByRole('heading', { name: 'What an alert looks like' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Telegram alerts' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Watch an office' })).toBeVisible();
  });

  test('an invalid contact form announces one summary', async ({ page }) => {
    await page.goto('/contact');
    await page.locator('#correction-form button[type="submit"]').click();
    const summary = page.locator('#correction-form .contact-error-summary');
    await expect(summary).toBeVisible();
    await expect(summary).toHaveAttribute('role', 'alert');
  });

  test('core pages have no serious or critical axe violations, including the 1G labels', async ({ page }) => {
    for (const path of ['/', '/visa', '/status', '/help', '/stamp-1g-processing-dates']) {
      await page.goto(path);
      await page.waitForTimeout(1500);
      const results = await new AxeBuilder({ page }).withTags(['wcag2aa']).analyze();
      const blocking = results.violations.filter((item) => item.impact === 'serious' || item.impact === 'critical');
      expect(blocking.map((item) => `${path}:${item.id}`), path).toEqual([]);
      const contrast = results.violations.filter((item) => item.id === 'color-contrast');
      expect(contrast.map((item) => `${path}:${item.target}`), path).toEqual([]);
    }
  });
});
