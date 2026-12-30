import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { checkedStamp } from '../tools/data/freshness.mjs';
import { stampInfo } from '../tools/build/site-chrome.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, '.pages-dist');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const readDist = (file) => fs.readFileSync(path.join(DIST, file), 'utf8');

const FULL_MONTH = '(?:January|February|March|April|May|June|July|August|September|October|November|December)';
// May is spelled the same in short and long form, so it cannot show a mismatch.
const SHORT_MONTH = '(?:Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Oct|Nov|Dec)';

test('25-point audit: phone tap targets for office pins and saved-search chips are at least 44px high', () => {
  const indexCss = read('styles/index.css');
  assert.match(indexCss, /@media \(max-width: 760px\) \{[\s\S]*?\.office-directory-list li \.office-pin \{ min-height: 44px;/);
  const pagesCss = read('pages.css');
  assert.match(pagesCss, /\.case-chip \{[^}]*min-height: 44px;/);
});

test('25-point audit: anchor scrolling clears the 57px sticky header', () => {
  const css = read('styles/blueprint.css');
  assert.match(css, /html \{[\s\S]*?scroll-padding-top: var\(--s57\);/);
  assert.match(read('styles/design-tokens.css'), /--s57:\s*80px;/);
});

test('25-point audit: full year dates use the full month name, not a three-letter month', () => {
  assert.match(checkedStamp('2026-11-21T14:53:00.000Z'), new RegExp(`^21 ${FULL_MONTH} 2026, 14:53 UTC$`));
  const stamp = stampInfo();
  assert.ok(stamp.checkedLabel, 'the local build has a checked time to format');
  assert.match(stamp.checkedLabel, new RegExp(`^\\d{1,2} ${FULL_MONTH} \\d{4}, `));
  assert.doesNotMatch(stamp.checkedLabel, new RegExp(`\\b${SHORT_MONTH} \\d{4}`));
  assert.match(read('scripts/time-mode.js'), /full: \{ day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' \}/);
});

test('25-point audit: built audit pages have no short-month year dates in visible HTML', () => {
  const files = [
    'index.html',
    'new-delhi-visa-decisions.html',
    'beijing-visa-decisions.html',
    'abu-dhabi-visa-decisions.html',
    'abuja-visa-decisions.html',
    'ankara-visa-decisions.html',
    'dublin-visa-decisions.html',
    'check.html',
    'data-study.html',
    'how-to-read-irish-visa-decision-list.html',
    'decisions/2026-12-28.html',
    'privacy.html',
  ];
  for (const file of files) {
    const html = readDist(file);
    const body = html.slice(html.indexOf('</head>'))
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<[^>]+>/g, ' ');
    const short = body.match(new RegExp(`\\b\\d{1,2} ${SHORT_MONTH} 20\\d{2}\\b`, 'g'));
    assert.equal(short, null, `${file}: visible short date remains: ${short && short.slice(0, 5).join(', ')}`);
  }
});

test('25-point audit: rendered chrome icons share one stroke width', () => {
  const chrome = read('tools/build/site-chrome.mjs');
  assert.doesNotMatch(chrome, /sitebar-pref-icon-(?:sun|moon)[^>]*stroke-width="2"/);
  assert.match(chrome, /sitebar-pref-icon-sun[^>]*stroke-width="1\.8"/);
  assert.match(chrome, /sitebar-pref-icon-moon[^>]*stroke-width="1\.8"/);
  const app = read('scripts/index.js');
  assert.doesNotMatch(app, /stroke-width="2"/);
  for (const file of ['index.html', 'check.html', 'dublin-visa-decisions.html']) {
    const html = readDist(file);
    const chromeHtml = html.slice(html.indexOf('<header'), html.indexOf('</header>')) + html.slice(html.indexOf('class="mobile-tabbar"'));
    assert.doesNotMatch(chromeHtml, /stroke-width="2"/, `${file}: chrome has a 2px icon stroke`);
  }
});

test('25-point audit: /check hint is linked to the application input', () => {
  const html = read('check.html');
  assert.match(html, /<input id="check-q"[^>]*aria-describedby="check-q-hint"/);
  assert.match(html, /<span id="check-q-hint" class="visually-hidden">Enter an 8-digit application number/);
  assert.doesNotMatch(read('functions/_lib/content/_check-page.js'), /id="check-q-hint"/);
});

test('25-point audit: runtime date labels use full month names', () => {
  for (const file of ['scripts/my-case.js', 'scripts/cohort.js', 'scripts/wait-times.js', 'scripts/product-metrics.js', 'scripts/status-1.js', 'scripts/corrections.js']) {
    assert.doesNotMatch(read(file), /month: 'short'/, `${file}: short month still used`);
  }
});
