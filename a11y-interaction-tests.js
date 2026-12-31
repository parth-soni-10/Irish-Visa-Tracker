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

  test('the landing page first Tab reaches the skip link, not the search field', async ({ page }) => {
    await page.goto('/');
    // The core bundle wires the landing form after the first paint. Wait for
    // that moment so a late focus call cannot pass between goto and Tab.
    await page.waitForSelector('#visa-dash[data-landing-ready="true"]');
    await expect(page.locator('#landing-q')).not.toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.locator('a.skip-link').first()).toBeFocused();

    // The search still takes a click and works; focus is not moved on load.
    await page.locator('#landing-q').click();
    await page.locator('#landing-q').fill('12345678');
    await expect(page.locator('#landing-q')).toHaveValue('12345678');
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

  // The "Latest figures" panel is a light card inside the dark cover. At
  // desktop width no rule set its text colour, so it inherited the cover's
  // near-white ink and measured 1.11:1 against its own background (12.69:1 at
  // 390 px, where the phone block did set the dark ink). The axe colour check
  // on / did not report it, so this also reads the computed colours itself, at
  // both widths. It runs in the required chrome job, which greps for "axe".
  test('latest figures panel keeps readable contrast at desktop and phone width (axe and computed colours)', async ({ page }) => {
    await page.goto('/');
    const panel = page.locator('section.home-today');
    await expect(panel).toBeVisible();

    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 900 });

      const results = await new AxeBuilder({ page }).include('section.home-today').withTags(['wcag2aa']).analyze();
      expect(results.violations.map((item) => `${width}px:${item.id}`), 'axe').toEqual([]);

      const measured = await page.evaluate(() => {
        const canvas = document.createElement('canvas');
        canvas.width = 1;
        canvas.height = 1;
        const context = canvas.getContext('2d');
        const toRgb = (value) => {
          context.clearRect(0, 0, 1, 1);
          context.fillStyle = '#000000';
          context.fillStyle = value;
          context.fillRect(0, 0, 1, 1);
          const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
          return [r, g, b];
        };
        const luminance = ([r, g, b]) => {
          const channel = (value) => {
            const c = value / 255;
            return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
          };
          return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
        };
        const ratio = (foreground, background) => {
          const one = luminance(toRgb(foreground));
          const two = luminance(toRgb(background));
          return Number(((Math.max(one, two) + 0.05) / (Math.min(one, two) + 0.05)).toFixed(2));
        };

        const section = document.querySelector('section.home-today');
        const background = getComputedStyle(section).backgroundColor;
        const output = { background };
        for (const [name, element] of [
          ['summary', section.querySelector('.static-summary')],
          ['newest', section.querySelector('.static-newest')],
          ['label', section.querySelector('.home-today-label')],
        ]) {
          if (!element) continue;
          const colour = getComputedStyle(element).color;
          output[name] = { colour, ratio: ratio(colour, background) };
        }
        return output;
      });

      // 4.5:1 is the WCAG AA floor for body text.
      expect(measured.summary.ratio, `summary text at ${width}px on ${measured.background}`).toBeGreaterThanOrEqual(4.5);
      expect(measured.newest.ratio, `newest line at ${width}px on ${measured.background}`).toBeGreaterThanOrEqual(4.5);
      expect(measured.label.ratio, `label at ${width}px on ${measured.background}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  // The office cover carries the freshness line and the share buttons as
  // well as the refusal/search panels. In the light palette the page ink used
  // by those controls turns dark on the cobalt cover (measured 1.05:1 for the
  // share buttons and 2.51:1 for the freshness line), and axe does not flag
  // the oklch text behind the pseudo-element grid. Read the computed colours
  // on the built page so both stay on the cover palette.
  test('New Delhi office cover keeps readable contrast in light theme (axe and computed colours)', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('/new-delhi-visa-decisions');
    const cover = page.locator('.bp-page-cover');
    await expect(cover).toBeVisible();
    // The office CSS is the late stylesheet; wait until it paints the cover.
    await page.waitForFunction(() => {
      const element = document.querySelector('.bp-page-cover');
      return element && getComputedStyle(element).backgroundColor !== 'rgba(0, 0, 0, 0)';
    });

    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 900 });
      const results = await new AxeBuilder({ page })
        .include('.bp-page-cover')
        .withTags(['wcag2aa'])
        .analyze();
      expect(results.violations.map((item) => `${width}px:${item.id}`), 'axe').toEqual([]);

      const measured = await page.evaluate(() => {
        const canvas = document.createElement('canvas');
        canvas.width = 1;
        canvas.height = 1;
        const context = canvas.getContext('2d');
        const toRgb = (value) => {
          context.clearRect(0, 0, 1, 1);
          context.fillStyle = '#000000';
          context.fillStyle = value;
          context.fillRect(0, 0, 1, 1);
          return Array.from(context.getImageData(0, 0, 1, 1).data.slice(0, 3));
        };
        const luminance = ([r, g, b]) => {
          const channel = (value) => {
            const c = value / 255;
            return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
          };
          return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
        };
        const ratio = (foreground, background) => {
          const one = luminance(toRgb(foreground));
          const two = luminance(toRgb(background));
          return Number(((Math.max(one, two) + 0.05) / (Math.min(one, two) + 0.05)).toFixed(2));
        };

        const cover = document.querySelector('.bp-page-cover');
        const background = getComputedStyle(cover).backgroundColor;
        const output = { background, freshness: null, share: [] };
        const freshness = cover.querySelector('.office-top-freshness');
        if (freshness) {
          output.freshness = {
            colour: getComputedStyle(freshness).color,
            ratio: ratio(getComputedStyle(freshness).color, background),
          };
        }
        for (const button of cover.querySelectorAll('.share-links .btn')) {
          const style = getComputedStyle(button);
          output.share.push({
            label: button.textContent.trim(),
            colour: style.color,
            ratio: ratio(style.color, background),
          });
        }
        return output;
      });

      expect(measured.freshness, `${width}px freshness line present`).not.toBeNull();
      expect(measured.freshness.ratio, `freshness line at ${width}px on ${measured.background}`).toBeGreaterThanOrEqual(4.5);
      expect(measured.share.length, `${width}px share buttons present`).toBeGreaterThanOrEqual(4);
      for (const button of measured.share) {
        expect(button.ratio, `${button.label} at ${width}px on ${measured.background}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  test('office pins keep keyboard focus on the toggled control (axe and keyboard)', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => {
      const footer = document.querySelector('.sitebar-footer');
      return footer && getComputedStyle(footer).backgroundColor !== 'rgba(0, 0, 0, 0)';
    });
    const directory = page.locator('.office-directory-list');
    await directory.scrollIntoViewIfNeeded();
    const pin = page.locator('[data-office-pin="dublin"]');
    await expect(pin).toBeVisible();
    await pin.focus();
    await expect(pin).toBeFocused();

    await page.keyboard.press('Enter');
    await expect(pin).toHaveAttribute('aria-pressed', 'true');
    await expect(pin).toBeFocused();
    await expect(page.locator('#office-pin-status')).toContainText('Dublin');

    await page.keyboard.press('Enter');
    await expect(pin).toHaveAttribute('aria-pressed', 'false');
    await expect(pin).toBeFocused();

    // Let the reveal and pressed-state transitions settle before axe reads the
    // computed colours; checking mid-transition can sample an intermediate pair.
    await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== 'running'));
    const results = await new AxeBuilder({ page })
      .include('.office-directory')
      .withTags(['wcag2aa'])
      .analyze();
    expect(results.violations.map((item) => item.id), 'axe').toEqual([]);
  });

  test('saved search removal keeps keyboard focus and updates the live status (axe and keyboard)', async ({ page }) => {
    await page.goto('/check');
    const saved = page.locator('#saved');
    await saved.scrollIntoViewIfNeeded();
    const query = page.locator('#my-case-saved-query');
    const submit = page.locator('#my-case-saved-form button[type="submit"]');
    const list = page.locator('#my-case-saved-list');
    const status = page.locator('#my-case-saved-status');
    await expect(list.locator('.case-empty')).toHaveText('No saved searches yet.');

    for (const term of ['11112222', '33334444']) {
      await query.fill(term);
      await submit.click();
      await expect(query).toHaveValue('');
      // The form ignores a double submit inside 400ms.
      await page.waitForTimeout(450);
    }
    const remove = list.locator('[data-remove]');
    await expect(remove).toHaveCount(2);

    // Remove the first saved search; focus moves to the remaining Remove button.
    await remove.first().focus();
    await page.keyboard.press('Enter');
    await expect(remove).toHaveCount(1);
    await expect(remove.first()).toBeFocused();
    await expect(status).toHaveText('Removed saved search 33334444.');

    // Removing the last saved search moves focus to the add field and says so.
    await page.keyboard.press('Enter');
    await expect(list.locator('.case-empty')).toHaveText('No saved searches yet.');
    await expect(query).toBeFocused();
    await expect(status).toHaveText('Removed saved search 11112222. No saved searches left.');

    const results = await new AxeBuilder({ page }).include('#saved').withTags(['wcag2aa']).analyze();
    expect(results.violations.map((item) => item.id), 'axe').toEqual([]);
  });

  test('copy link announces success and failure in the live region (axe and clipboard)', async ({ page }) => {
    await page.goto('/new-delhi-visa-decisions');
    await page.waitForFunction(() => document.documentElement.classList.contains('ui'));
    const share = page.locator('nav[data-share-links]');
    const button = share.locator('[data-copy-url]');
    const status = share.locator('[data-copy-status]');
    await expect(button).toBeVisible();
    await expect(status).toHaveAttribute('role', 'status');
    await expect(status).toHaveAttribute('aria-live', 'polite');

    await page.evaluate(() => {
      window.__ivCopyOk = true;
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: () => window.__ivCopyOk ? Promise.resolve() : Promise.reject(new Error('denied')) },
      });
    });

    await button.click();
    await expect(button).toHaveText('Copied');
    await expect(status).toHaveText('Link copied to clipboard.');
    await expect(button).toHaveText('Copy link', { timeout: 4000 });
    await expect(status).toHaveText('');

    await page.evaluate(() => { window.__ivCopyOk = false; });
    await button.click();
    await expect(button).toHaveText('Copy failed');
    await expect(status).toHaveText('Copy failed. Copy the link from the address bar.');

    const results = await new AxeBuilder({ page }).include('nav[data-share-links]').withTags(['wcag2aa']).analyze();
    expect(results.violations.map((item) => item.id), 'axe').toEqual([]);
  });

  test('breadcrumb Home is a 44px target on phone layouts (axe and target size)', async ({ page }) => {
    for (const path of ['/new-delhi-visa-decisions', '/reports', '/monthly-report']) {
      await page.goto(path);
      for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: 844 });
        await page.waitForFunction(() => {
          const link = document.querySelector('.breadcrumbs a');
          if (!link) return false;
          return link.getBoundingClientRect().height >= 44;
        });
        const home = page.locator('.breadcrumbs a').first();
        const box = await home.boundingBox();
        expect(box, `${path} at ${width}px breadcrumb box`).not.toBeNull();
        expect(box.width, `${path} at ${width}px Home width`).toBeGreaterThanOrEqual(44);
        expect(box.height, `${path} at ${width}px Home height`).toBeGreaterThanOrEqual(44);
      }
      const results = await new AxeBuilder({ page }).include('.breadcrumbs').withTags(['wcag2aa']).analyze();
      expect(results.violations.map((item) => item.id), `${path} axe`).toEqual([]);
    }
  });

  test('table links on data study and check meet 44px targets (axe and target size)', async ({ page }) => {
    for (const path of ['/data-study', '/check']) {
      await page.goto(path);
      await page.waitForSelector('main table a:visible');
      for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: 844 });
        const small = await page.evaluate(() => [...document.querySelectorAll('main table a')]
          .filter((link) => {
            const box = link.getBoundingClientRect();
            return box.width > 0 && box.height > 0;
          })
          .map((link) => {
            const box = link.getBoundingClientRect();
            return { text: link.textContent.trim().slice(0, 30), width: Number(box.width.toFixed(1)), height: Number(box.height.toFixed(1)) };
          })
          .filter((link) => link.width < 44 || link.height < 44));
        expect(small, `${path} table links at ${width}px`).toEqual([]);
      }
      const results = await new AxeBuilder({ page }).include('main table').withTags(['wcag2aa']).analyze();
      expect(results.violations.map((item) => item.id), `${path} axe`).toEqual([]);
    }
  });

  test('check answer links are 44px tall on phone layouts (axe and target size)', async ({ page }) => {
    await page.goto('/check');
    await page.waitForSelector('.answer-links a:visible');
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      const small = await page.evaluate(() => [...document.querySelectorAll('.answer-links a')]
        .filter((link) => {
          const box = link.getBoundingClientRect();
          return box.width > 0 && box.height > 0;
        })
        .map((link) => {
          const box = link.getBoundingClientRect();
          return { text: link.textContent.trim().slice(0, 30), height: Number(box.height.toFixed(1)) };
        })
        .filter((link) => link.height < 44));
      expect(small, `/check answer links at ${width}px`).toEqual([]);
    }
    const results = await new AxeBuilder({ page }).include('.answer-links').withTags(['wcag2aa']).analyze();
    expect(results.violations.map((item) => item.id), 'axe').toEqual([]);
  });

  test('header menu summary is a 44px target at 320px (axe and target size)', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 844 });
    await page.goto('/');
    const summary = page.locator('details.sitebar-menu > summary');
    await expect(summary).toBeVisible();
    const box = await summary.boundingBox();
    expect(box, 'menu summary box').not.toBeNull();
    expect(box.width, 'menu summary width at 320px').toBeGreaterThanOrEqual(44);
    expect(box.height, 'menu summary height at 320px').toBeGreaterThanOrEqual(44);
    const results = await new AxeBuilder({ page }).include('header.sitebar').withTags(['wcag2aa']).analyze();
    expect(results.violations.map((item) => item.id), 'axe').toEqual([]);
  });

  test('home share X link is a 44px target on phone layouts (axe and target size)', async ({ page }) => {
    await page.goto('/');
    const share = page.locator('nav[data-share-links]');
    const x = share.locator('a').filter({ hasText: /^X$/ });
    await expect(x).toBeVisible();
    // The share-link sizing is in the deferred homepage stylesheet.
    await page.waitForFunction(() => {
      const link = [...document.querySelectorAll('nav[data-share-links] a')]
        .find((item) => item.textContent.trim() === 'X');
      return link && getComputedStyle(link).minWidth === '44px';
    });
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      const box = await x.boundingBox();
      expect(box, `share X box at ${width}px`).not.toBeNull();
      expect(box.width, `share X width at ${width}px`).toBeGreaterThanOrEqual(44);
      expect(box.height, `share X height at ${width}px`).toBeGreaterThanOrEqual(44);
    }
    const results = await new AxeBuilder({ page }).include('nav[data-share-links]').withTags(['wcag2aa']).analyze();
    expect(results.violations.map((item) => item.id), 'axe').toEqual([]);
  });

  test('long unbroken text wraps without clipping at 320px (stress and axe)', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 844 });
    const long = 'Supercalifragilisticexpialidocious1234567890UnbrokenTokenWithoutSpacesAtAll';
    const cases = [
      ['/', ['h1', '.page-task', '.home-today-label', '.share-links .btn', '.office-directory-list strong', '.office-directory-list span']],
      ['/check', ['h1', '.page-lede', '.answer-links a', '.check-tabs a']],
      ['/new-delhi-visa-decisions', ['.bp-page-cover h1', '.office-refusal .small-note', '.office-search label']],
      ['/404', ['h1', '.notfound-search button']],
    ];
    for (const [path, selectors] of cases) {
      await page.goto(path);
      await page.waitForFunction(() => {
        const footer = document.querySelector('.sitebar-footer');
        return footer && getComputedStyle(footer).backgroundColor !== 'rgba(0, 0, 0, 0)';
      });
      const failures = await page.evaluate(({ selectors, long }) => {
        const root = document.documentElement;
        const viewport = root.clientWidth;
        const out = [];
        for (const selector of selectors) {
          for (const element of document.querySelectorAll(selector)) {
            const original = element.innerHTML;
            element.textContent = long;
            const box = element.getBoundingClientRect();
            const style = getComputedStyle(element);
            const overflow = root.scrollWidth - viewport;
            const clipped = element.scrollWidth > element.clientWidth + 1
              && (/(hidden|clip)/.test(style.overflowX) || style.textOverflow === 'ellipsis');
            let right = box.right;
            for (const child of element.querySelectorAll('*')) right = Math.max(right, child.getBoundingClientRect().right);
            if (overflow > 1 || clipped || right > viewport + 2) {
              out.push({ selector, overflow, clipped, right: Math.round(right) });
            }
            element.innerHTML = original;
          }
        }
        return out;
      }, { selectors, long });
      expect(failures, `${path} long-text stress at 320px`).toEqual([]);
      const results = await new AxeBuilder({ page }).include('main').withTags(['wcag2aa']).analyze();
      expect(results.violations.map((item) => item.id), `${path} axe`).toEqual([]);
    }
  });

  test('dark theme paints before delayed external scripts (pre-paint and axe)', async ({ page }) => {
    await page.addInitScript(() => {
      try { localStorage.setItem('visa-theme', 'dark'); } catch (error) { /* private mode */ }
    });
    await page.route(/\.js(\?|$)/, (route) => route.abort());
    for (const path of ['/', '/check']) {
      await page.goto(path, { waitUntil: 'domcontentloaded' });
      const state = await page.evaluate(() => {
        const root = document.documentElement;
        const dash = document.querySelector('#visa-dash');
        return {
          theme: root.getAttribute('data-theme'),
          scheme: root.style.colorScheme,
          meta: document.querySelector('meta[name="theme-color"]')?.getAttribute('content') || '',
          bodyBg: getComputedStyle(document.body).backgroundColor,
          dashBg: dash ? getComputedStyle(dash).backgroundColor : '',
        };
      });
      expect(state.theme, `${path} theme before scripts`).toBe('dark');
      expect(state.scheme, `${path} color-scheme before scripts`).toBe('dark');
      expect(state.meta, `${path} theme-color before scripts`).toBe('#0b1220');
      for (const value of [state.bodyBg, state.dashBg].filter(Boolean)) {
        const [r, g, b] = (value.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
        expect((r + g + b) / 3, `${path} background ${value} is dark`).toBeLessThan(80);
      }
      const results = await new AxeBuilder({ page }).include('main').withTags(['wcag2aa']).analyze();
      expect(results.violations.map((item) => item.id), `${path} axe`).toEqual([]);
    }
  });

  test('case, saved, appeal and finder results have working dismiss controls (axe and controls)', async ({ page }) => {
    await page.goto('/check?q=48850812');
    const answer = page.locator('#check-answer .check-result');
    await expect(answer).toBeVisible();
    const answerDismiss = page.locator('#check-answer-dismiss');
    await expect(answerDismiss).toHaveText('Dismiss result');
    await answerDismiss.click();
    await expect(page).toHaveURL(/\/check#case$/);
    await expect(page.locator('#check-answer .check-empty')).toBeVisible();
    await expect(page.locator('#check-q')).toHaveValue('');

    await page.goto('/check#saved');
    await expect(page.locator('#my-case-saved-list .case-empty')).toBeVisible();
    await page.locator('#my-case-saved-query').fill('48850812');
    await page.locator('#my-case-saved-form button[type="submit"]').click();
    await expect(page.locator('#my-case-saved-status')).toHaveText('Saved on this device.');
    const savedDismiss = page.locator('#my-case-saved-status-dismiss');
    await expect(savedDismiss).toBeVisible();
    await savedDismiss.click();
    await expect(page.locator('#my-case-saved-status')).toHaveText('');
    await expect(savedDismiss).toBeHidden();
    await expect(page.locator('#my-case-saved-query')).toBeFocused();

    await page.locator('#my-case-appeal-date').fill('2026-12-01');
    await page.locator('#my-case-appeal-days').fill('30');
    await page.locator('#my-case-appeal-form button[type="submit"]').click();
    await expect(page.locator('#my-case-appeal-result')).toContainText('Deadline:');
    const appealDismiss = page.locator('#my-case-appeal-result-dismiss');
    await expect(appealDismiss).toBeVisible();
    await appealDismiss.click();
    await expect(page.locator('#my-case-appeal-result')).toHaveText('');
    await expect(appealDismiss).toBeHidden();
    await expect(page.locator('#my-case-appeal-date')).toHaveValue('');
    await expect(page.locator('#my-case-appeal-date')).toBeFocused();

    await page.locator('#office-finder select[name="country"]').selectOption('india');
    await page.locator('#office-finder select[name="category"]').selectOption('study');
    await page.locator('#office-finder button[type="submit"]').click();
    await expect(page.locator('#office-finder-result .office-finder-card')).toBeVisible();
    const finderDismiss = page.locator('#office-finder-result-dismiss');
    await expect(finderDismiss).toBeVisible();
    await finderDismiss.click();
    await expect(page.locator('#office-finder-result')).toHaveText('');
    await expect(finderDismiss).toBeHidden();
    await expect(page.locator('#office-finder select[name="country"]')).toHaveValue('');
    await expect(page.locator('#office-finder select[name="country"]')).toBeFocused();

    await page.locator('#my-case-bulk-numbers').fill('48850812\n99999999');
    await page.locator('#my-case-bulk-form button[type="submit"]').click();
    await expect(page.locator('#my-case-bulk-status')).toHaveText('Checked 2; 1 matched.');
    await expect(page.locator('#my-case-bulk-results .case-row')).toHaveCount(2);
    const bulkDismiss = page.locator('#my-case-bulk-status-dismiss');
    await expect(bulkDismiss).toBeVisible();
    await bulkDismiss.click();
    await expect(page.locator('#my-case-bulk-status')).toHaveText('');
    await expect(page.locator('#my-case-bulk-results')).toHaveText('');
    await expect(bulkDismiss).toBeHidden();
    await expect(page.locator('#my-case-bulk-numbers')).toHaveValue('');
    await expect(page.locator('#my-case-bulk-numbers')).toBeFocused();

    await page.evaluate(() => {
      localStorage.setItem('visa-watchlist', JSON.stringify([{ number: '48850812', office: 'new-delhi' }]));
    });
    await page.reload();
    await expect(page.locator('#my-case-watchlist .case-row')).toHaveCount(1);
    await expect(page.locator('#my-case-watchlist')).toContainText('not checked');
    await page.locator('#my-case-recheck').click();
    await expect(page.locator('#my-case-recheck-status')).toHaveText('Checked 1; 1 matched a current file.');
    await expect(page.locator('#my-case-watchlist .case-status')).toHaveClass(/is-ok/);
    const recheckDismiss = page.locator('#my-case-recheck-status-dismiss');
    await expect(recheckDismiss).toBeVisible();
    await recheckDismiss.click();
    await expect(page.locator('#my-case-recheck-status')).toHaveText('');
    await expect(recheckDismiss).toBeHidden();
    await expect(page.locator('#my-case-watchlist')).toContainText('not checked');
    await expect(page.locator('#my-case-recheck')).toBeFocused();

    const results = await new AxeBuilder({ page })
      .include('#case')
      .include('#saved')
      .include('#bulk')
      .include('#office')
      .withTags(['wcag2aa'])
      .analyze();
    expect(results.violations.map((item) => item.id), 'axe').toEqual([]);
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
