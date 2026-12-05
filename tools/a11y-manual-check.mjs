#!/usr/bin/env node
/**
 * Manual accessibility pass, with the machine-checkable parts automated.
 *
 * Item 96 is a human pass on search -> result -> alert -> status. This script
 * does the reproducible part: it records the first tab stops, whether the skip
 * link is first, whether focus moves to the result heading, and captures 200%
 * zoom and forced-colour screenshots. It writes a checklist that a person signs
 * off; it does not claim the visual and screen-reader checks are done.
 *
 *   AUDIT_BASE_URL=http://127.0.0.1:8788 node tools/a11y-manual-check.mjs
 *   node tools/a11y-manual-check.mjs --base https://irishvisaupdatetracker.pages.dev
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'docs', 'a11y');

function option(name, fallback) {
  const flag = process.argv.find((arg) => arg.startsWith(`--${name}=`));
  return flag ? flag.split('=').slice(1).join('=') : fallback;
}

function exampleNumber() {
  try {
    const index = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'search_index.json'), 'utf8'));
    const number = (index.rows || []).map((row) => String(row[1] || '')).find((value) => /^\d{6,}$/.test(value));
    if (number) return number;
  } catch { /* fall through */ }
  try {
    const preview = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'search_preview.json'), 'utf8'));
    const number = (preview.rows || []).map((row) => String(row[1] || '')).find((value) => /^\d{6,}$/.test(value));
    if (number) return number;
  } catch { /* fall through */ }
  return '12345678';
}

async function active(page) {
  return page.evaluate(() => {
    const el = document.activeElement;
    if (!el) return null;
    return {
      tag: el.tagName.toLowerCase(),
      id: el.id || null,
      className: typeof el.className === 'string' ? el.className : null,
      text: (el.textContent || '').trim().slice(0, 60),
      href: el.getAttribute && el.getAttribute('href'),
    };
  });
}

async function tabStops(page, count = 10) {
  const stops = [];
  for (let index = 0; index < count; index += 1) {
    await page.keyboard.press('Tab');
    stops.push(await active(page));
  }
  return stops;
}

async function main() {
  const base = String(option('base', process.env.AUDIT_BASE_URL || 'http://127.0.0.1:8788')).replace(/\/+$/, '');
  const report = {
    base,
    generated_at: new Date().toISOString(),
    checks: [],
    tab_order: [],
    screenshots: [],
  };
  let browser;
  try {
    browser = await chromium.launch();
  } catch (error) {
    console.error(`Manual a11y check needs a Playwright Chromium build: ${error.message}`);
    process.exit(1);
  }
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
    await page.keyboard.press('Tab');
    const first = await active(page);
    report.checks.push({
      id: 'skip-link',
      pass: Boolean(first && (first.className || '').includes('skip-link')),
      detail: first ? `${first.tag} ${first.className || ''}` : 'no focusable element',
    });

    // The core bundle is inert until after the first contentful paint (the
    // LCP fix), so wait for the loader to swap it in before using the form.
    await page.waitForTimeout(2500);
    const input = page.locator('#landing-q');
    if (await input.count()) {
      await input.fill(exampleNumber());
      await input.press('Enter');
      try {
        await page.waitForSelector('[data-lookup-result]', { timeout: 20000 });
        const focused = await active(page);
        report.checks.push({
          id: 'result-focus',
          pass: Boolean(focused && (focused.className || '').includes('lookup-result-title')),
          detail: focused ? `${focused.tag} ${focused.className || ''}` : 'focus not recorded',
        });
        report.tab_order = await tabStops(page, 12);
      } catch {
        report.checks.push({ id: 'result-focus', pass: false, detail: 'no result card appeared' });
      }
    }

    await page.goto(`${base}/status`, { waitUntil: 'domcontentloaded' });
    report.tab_order_status = await tabStops(page, 8);

    await page.setViewportSize({ width: 640, height: 900 });
    const zoomShot = path.join(OUT_DIR, 'zoom-200-home.png');
    await page.screenshot({ path: zoomShot, fullPage: false });
    report.screenshots.push(path.relative(ROOT, zoomShot));

    const forced = await browser.newPage({ viewport: { width: 1280, height: 900 }, forcedColors: 'active' });
    await forced.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
    const forcedShot = path.join(OUT_DIR, 'forced-colours-home.png');
    await forced.screenshot({ path: forcedShot, fullPage: false });
    report.screenshots.push(path.relative(ROOT, forcedShot));
    await forced.close();
    await page.close();
  } finally {
    await browser.close();
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const markdown = render(report);
  const file = path.join(OUT_DIR, `manual-${report.generated_at.slice(0, 10)}.md`);
  fs.writeFileSync(file, markdown);
  console.log(`Manual a11y evidence: ${path.relative(ROOT, file)}`);
  const failed = report.checks.filter((check) => !check.pass);
  if (failed.length) {
    console.error(`Automated checks failed: ${failed.map((check) => check.id).join(', ')}`);
    process.exit(1);
  }
}

function render(report) {
  const lines = [];
  lines.push(`# Manual accessibility pass — ${report.generated_at.slice(0, 10)}`);
  lines.push('');
  lines.push(`Base: ${report.base}`);
  lines.push('');
  lines.push('## Automated evidence');
  lines.push('');
  lines.push('| Check | Result | Detail |');
  lines.push('| --- | --- | --- |');
  for (const check of report.checks) {
    lines.push(`| ${check.id} | ${check.pass ? 'pass' : 'FAIL'} | ${check.detail} |`);
  }
  lines.push('');
  lines.push('## Recorded tab order');
  lines.push('');
  lines.push('| # | Element | Text |');
  lines.push('| --- | --- | --- |');
  report.tab_order.forEach((stop, index) => {
    if (!stop) return;
    lines.push(`| ${index + 1} | ${stop.tag}${stop.id ? '#' + stop.id : ''} ${stop.className || ''} | ${String(stop.text || '').replace(/\r?\n/g, ' ').replace(/\|/g, '&#124;')} |`);
  });
  lines.push('');
  lines.push('## Human sign-off (still required)');
  lines.push('');
  lines.push('- [ ] Tab through search -> result -> save/alert -> status without a trap.');
  lines.push('- [ ] Escape closes the mobile menu and returns focus to the opener.');
  lines.push('- [ ] A screen reader announces the result count, the result heading and any error.');
  lines.push('- [ ] 200% zoom and 320 px: no clipping, no horizontal page scroll, all controls reachable.');
  lines.push('- [ ] Windows High Contrast: decision states are still distinguishable without colour.');
  lines.push('- [ ] Reduced motion: tab switches and charts do not animate when the preference is set.');
  lines.push('');
  lines.push('Screenshots:');
  for (const shot of report.screenshots) lines.push(`- ${shot}`);
  lines.push('');
  lines.push('A person must review the list above. The script only records the tab order, focus target, zoom and forced-colour evidence.');
  return lines.join('\n');
}

main().catch((error) => {
  console.error('Manual a11y check failed:', error);
  process.exit(1);
});
