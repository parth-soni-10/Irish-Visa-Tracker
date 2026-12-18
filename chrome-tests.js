/**
 * Shared header tests for the current site bar.
 *
 * The header has one desktop nav (`nav.sitebar-nav`), one menu sheet
 * (`details.sitebar-menu`) below 960px, and a Preferences disclosure inside
 * the desktop nav. These tests check the current page marker, Escape and
 * outside-click close, focus return, theme persistence, reduced motion and the
 * phone sheet at normal and landscape height.
 */

import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test.describe('shared header semantics', () => {
  for (const [route, currentHref] of [
    ['/', '/'],
    ['/about', '/about'],
    ['/visa-processing-times', '/visa-processing-times'],
  ]) {
    test(`marks exactly one current page on ${route}`, async ({ page }) => {
      await page.goto(route);
      const nav = page.locator('nav.sitebar-nav');
      const current = nav.locator('[aria-current="page"]');
      await expect(current).toHaveCount(1);
      await expect(current).toHaveAttribute('href', currentHref);

      // The menu summary is a control, not the page. Marking it current made
      // assistive tech announce two current pages inside one header.
      const summary = page.locator('details.sitebar-menu > summary');
      expect(await summary.getAttribute('aria-current')).toBeNull();
    });
  }

  test('does not mark a current page where the header has no match', async ({ page }) => {
    await page.goto('/privacy');
    await expect(page.locator('nav.sitebar-nav [aria-current="page"]')).toHaveCount(0);
  });
});

test.describe('shared header interaction', () => {
  // These exercise the desktop navigation and the Preferences disclosure. The
  // menu sheet has its own tests below.
  test.use({ viewport: { width: 1280, height: 800 } });

  test('Escape closes Preferences and returns focus to its summary', async ({ page }) => {
    await page.goto('/');
    const prefs = page.locator('details.sitebar-prefs');
    const summary = prefs.locator('summary');
    await summary.click();
    await expect(prefs).toHaveAttribute('open', '');

    await page.keyboard.press('Escape');
    await expect(prefs).not.toHaveAttribute('open', '');
    await expect(summary).toBeFocused();
  });

  test('clicking outside closes Preferences', async ({ page }) => {
    await page.goto('/');
    const prefs = page.locator('details.sitebar-prefs');
    await prefs.locator('summary').click();
    await expect(prefs).toHaveAttribute('open', '');

    await page.locator('h1').first().click();
    await expect(prefs).not.toHaveAttribute('open', '');
  });

  test('theme choice persists across the site', async ({ page }) => {
    await page.goto('/');
    await page.locator('details.sitebar-prefs > summary').click();
    const toggle = page.locator('details.sitebar-prefs [data-theme-toggle]');
    await expect(toggle).toContainText('Light');
    await expect(toggle).toHaveAttribute('aria-label', /^Light theme\. Switch to dark theme\.$/);
    await toggle.click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(toggle).toContainText('Dark');
    await expect(toggle).toHaveAttribute('aria-label', /^Dark theme\. Switch to light theme\.$/);

    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    await page.goto('/about');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    // The script also sets color-scheme inline, which is what the page uses to
    // paint form controls and scrollbars dark. Do not pin the theme's colour:
    // the Blueprint palette owns it, and it changes independently of this test.
    const scheme = await page.evaluate(() => document.documentElement.style.colorScheme);
    expect(scheme).toBe('dark');
  });

  test('respects prefers-reduced-motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    const summary = page.locator('details.sitebar-prefs > summary');
    const transition = await summary.evaluate((element) => getComputedStyle(element).transitionDuration);
    // Chromium reports a disabled transition as 0.01ms (1e-05s), so compare
    // the number, not the formatted string.
    expect(Number.parseFloat(transition)).toBeLessThan(0.05);
  });
});

test.describe('menu sheet contrast', () => {
  test.use({ viewport: { width: 375, height: 667 } });

  test('keeps the open menu labels readable on Blueprint pages', async ({ page }) => {
    await page.goto('/new-delhi-visa-decisions');
    await page.locator('details.sitebar-menu > summary').click();
    await expect(page.locator('details.sitebar-menu .sitebar-menu-panel')).toBeVisible();

    const results = await new AxeBuilder({ page })
      .include('details.sitebar-menu')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    const serious = results.violations
      .filter((violation) => violation.impact === 'serious' || violation.impact === 'critical')
      .map((violation) => ({ id: violation.id, targets: violation.nodes.map((node) => node.target) }));
    expect(serious).toEqual([]);
  });
});

test.describe('menu sheet on a short viewport', () => {
  test.use({ viewport: { width: 667, height: 375 } });

  test('Escape closes the menu and returns focus to its summary', async ({ page }) => {
    await page.goto('/privacy');
    await page.waitForFunction(() => document.documentElement.hasAttribute('data-theme'));
    const menu = page.locator('details.sitebar-menu');
    const summary = menu.locator('summary');
    await summary.click();
    await expect(menu).toHaveAttribute('open', '');

    await page.keyboard.press('Escape');
    await expect(menu).not.toHaveAttribute('open', '');
    await expect(summary).toBeFocused();
  });

  test('stays inside a landscape phone and scrolls its overflow', async ({ page }) => {
    await page.goto('/privacy');
    await page.locator('details.sitebar-menu > summary').click();
    const panel = page.locator('details.sitebar-menu .sitebar-menu-panel');
    await expect(panel).toBeVisible();

    const box = await panel.boundingBox();
    expect(box).not.toBeNull();
    expect(box.y).toBeGreaterThanOrEqual(-1);
    expect(box.y + box.height).toBeLessThanOrEqual(376);

    const scrollable = await panel.evaluate((element) => element.scrollHeight > element.clientHeight);
    expect(scrollable).toBe(true);
  });
});
