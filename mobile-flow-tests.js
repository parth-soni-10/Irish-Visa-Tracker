/**
 * Mobile product flows with an axe check at each state.
 *
 * These walk the journeys phone users actually take - search, save, alerts and
 * the no-result recovery path - rather than only checking that the landing
 * page renders at 375px. Search responses are mocked so the assertions do not
 * depend on whichever office published last.
 */

import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

async function openTab(page, tab) {
  const mobileSelect = page.locator('#tracker-section');
  if (await mobileSelect.isVisible()) {
    await mobileSelect.selectOption(tab);
  } else {
    await page.locator(`.navpill[data-tab="${tab}"]`).click();
  }
}

async function seriousA11yViolations(page, selector) {
  // The dashboard cards fade in and the tab label changes colour with a short
  // transition. A scan that lands mid-change reads the old colour as a
  // contrast fault. Wait for two idle animation frames twice: the first pair
  // lets a transition that starts after the call actually begin, and the
  // second proves it has finished.
  await page.evaluate(async () => {
    const twoFrames = () => new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(resolve));
    });
    const idle = () => document.getAnimations().every((animation) => animation.playState !== 'running');
    for (let attempt = 0; attempt < 20; attempt += 1) {
      await twoFrames();
      if (!idle()) continue;
      await twoFrames();
      if (idle()) return;
    }
  });
  const results = await new AxeBuilder({ page })
    .include(selector)
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  return results.violations
    .filter((violation) => violation.impact === 'serious' || violation.impact === 'critical')
    .map((violation) => ({
      id: violation.id,
      impact: violation.impact,
      targets: violation.nodes.map((node) => node.target),
      detail: violation.nodes.map((node) => node.failureSummary),
    }));
}

async function expectNoSeriousA11y(page, selector, state) {
  expect(await seriousA11yViolations(page, selector), `axe at ${state}`).toEqual([]);
}

test.describe.configure({ retries: 1 });
test.use({ viewport: { width: 375, height: 667 }, serviceWorkers: 'block' });

test.describe('Mobile product flows', () => {
  test('searches, saves and moves to alerts without losing the result', async ({ page }) => {
    await page.route('**/api/search', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        results: [{
          date: '2026-11-01',
          number: '44078322',
          decision: 'Refused',
          embassy: 'beijing',
          date_basis: 'report_period_end',
          report_date: '2026-11-01',
          source: 'official',
        }],
        pagination: { total: 1, limit: 100, offset: 0, has_more: false },
        query: '44078322',
        mode: 'fuzzy',
        filters: {},
        sort: 'date_desc',
      }),
    }));

    // Start from the landing page as a real visitor does; the install listener
    // is bound during the landing render before the tracker is opened.
    await page.goto(`/`, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('.tracker-card').first()).toBeVisible({ timeout: 15000 });
    await page.locator('.tracker-card').first().click();
    const search = page.locator('#home-search');
    await expect(search).toBeVisible({ timeout: 15000 });
    await expectNoSeriousA11y(page, '#visa-dash', 'search form');

    // Simulate the browser's install prompt so the post-search nudge has the
    // same shape it would have in a supported browser.
    await page.evaluate(() => {
      const event = new Event('beforeinstallprompt');
      event.prompt = () => {};
      event.userChoice = Promise.resolve({ outcome: 'dismissed' });
      window.dispatchEvent(event);
    });

    await search.fill('44078322');
    await search.press('Enter');
    const card = page.locator('.lookup-result-card').first();
    await expect(card).toBeVisible({ timeout: 15000 });
    await expect(card).toContainText('Refused');
    const installNudge = page.locator('[data-pwa-install-nudge]');
    await expect(installNudge).toBeVisible();
    await expectNoSeriousA11y(page, '.lookup-result-card', 'search result');
    await installNudge.locator('[data-pwa-dismiss]').click();
    await expect(installNudge).toHaveCount(0);

    const watch = card.locator('[data-lookup-watch]');
    await watch.click();
    await expect(watch).toHaveAttribute('aria-pressed', 'true');
    await expect(watch).toContainText('Tracking');
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('visa-watchlist') || '[]'));
    expect(saved).toEqual(expect.arrayContaining([
      expect.objectContaining({ number: '44078322', office: 'beijing' }),
    ]));
    await expectNoSeriousA11y(page, '.lookup-result-card', 'saved result');

    await openTab(page, 'alerts');
    await expect(page.locator('#alert-form')).toBeVisible({ timeout: 15000 });
    await expect(page.locator('#alert-form input[name="application_number"]')).toHaveValue('');
    await expectNoSeriousA11y(page, '#visa-dash', 'alerts form');

    await openTab(page, 'saved');
    await expect(page.locator('#watch-add-form')).toBeVisible({ timeout: 15000 });
    await expect(page.locator('#watch-local-rows')).toContainText('44078322');
    await expectNoSeriousA11y(page, '#visa-dash', 'saved applications');
  });

  test('flags an invalid application number before searching', async ({ page }) => {
    await page.goto(`/?tracker=visa&tab=search`, { waitUntil: 'domcontentloaded' });
    const search = page.locator('#home-search');
    await expect(search).toBeVisible({ timeout: 15000 });
    // The static shell paints before the post-paint bundle binds its input
    // handlers; filling sooner drops the input event on the floor.
    await page.waitForSelector('#visa-dash[data-visa-ready="search"]', { timeout: 15000 });

    await search.fill('not-a-number');
    await expect(search).toHaveAttribute('aria-invalid', 'true');
    await expect(page.locator('[data-home-search-format]')).toHaveAttribute('data-format-state', 'error');
    await expect(page.locator('[data-home-search-format]')).toContainText('digits');
    await expectNoSeriousA11y(page, '#visa-dash', 'invalid format');

    await search.fill('1234567890123');
    await expect(search).toHaveAttribute('aria-invalid', 'true');
    await expect(page.locator('[data-home-search-format]')).toContainText('longer than 12 digits');

    await search.fill('44078322');
    await expect(search).toHaveAttribute('aria-invalid', 'false');
    await expect(page.locator('[data-home-search-format]')).toHaveAttribute('data-format-state', 'valid');
    await expectNoSeriousA11y(page, '#visa-dash', 'valid format');
  });

  test('recovers from a no-result search into an alert', async ({ page }) => {
    // This journey is the unavailable-provider fallback. Do not let a local
    // Telegram token turn it into the separate successful hand-off journey.
    await page.route('**/api/telegram/start', (route) => route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ ok: false, error: 'Telegram alerts are not available in this test.' }),
    }));
    await page.route('**/api/search', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        results: [],
        pagination: { total: 0, limit: 100, offset: 0, has_more: false },
        query: '99999999',
        mode: 'fuzzy',
        filters: {},
        sort: 'date_desc',
      }),
    }));

    await page.goto(`/?tracker=visa&tab=search`, { waitUntil: 'domcontentloaded' });
    const search = page.locator('#home-search');
    await expect(search).toBeVisible({ timeout: 15000 });
    await search.fill('99999999');
    await search.press('Enter');

    await expect(page.locator('.home-lookup-empty h3')).toBeVisible({ timeout: 15000 });
    await expectNoSeriousA11y(page, '.home-lookup-empty', 'no-result state');

    await page.selectOption('[data-home-noresult-office]', 'beijing');
    const watch = page.locator('[data-home-noresult-watch]');
    await watch.click();
    await expect(watch).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('[data-home-noresult-status]')).toContainText('Saved');
    await expectNoSeriousA11y(page, '.home-lookup-empty', 'no-result saved');

    await page.locator('[data-home-noresult-alert]').click();
    await expect(page.locator('.navpill[data-tab="alerts"]')).toHaveClass(/active/);
    await expect(page.locator('#alert-form input[name="application_number"]')).toHaveValue('99999999');
    await expect(page.locator('#alert-form select[name="embassy"]')).toHaveValue('beijing');
    await expectNoSeriousA11y(page, '#visa-dash', 'alert form from no-result');
  });
});
