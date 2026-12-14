import assert from 'node:assert/strict';
import test from 'node:test';

import { PAGES, chromeIsStale, spliceChrome, stampMarkup } from '../tools/site-chrome.mjs';

const PAGE = [
  '<header>',
  '<p class="sitebar-date"><span class="sitebar-date-label">Data</span> <time datetime="2026-12-10">10 Dec</time></p>',
  '<p class="iv-stamp" data-iv-stamp><span class="iv-stamp-label">Last updated</span> <time datetime="2026-12-10">10 December 2026</time> <span aria-hidden="true">&middot;</span> checked <time datetime="2026-12-11T08:46:26.910Z">11 Dec 2026, 08:46 UTC</time></p>',
  '<nav><a href="/about">About</a></nav>',
  '</header>',
].join('\n');

// A page shell with the markers the build splices into. It keeps this test on
// the generator, not on a checked-in page that a data publish may rewrite.
const SHELL = [
  '<html><body>',
  '<!-- site-chrome:start -->',
  '<!-- site-chrome:end -->',
  '<main id="main-content">x</main>',
  '<!-- site-footer:start -->',
  '<!-- site-footer:end -->',
  '</body></html>',
].join('\n');

test('the stamp is a named landmark, so no page content sits outside one', () => {
  const stamp = stampMarkup({
    report: '2026-12-14',
    long: '14 December 2026',
    short: '14 Dec',
    checked: '2026-12-14T09:00:00.000Z',
    checkedLabel: '14 Dec 2026, 09:00 UTC',
  });
  assert.match(stamp, /^<p class="iv-stamp"[^>]*role="complementary"[^>]*aria-label="Data freshness"/);
  assert.match(stamp, /Last updated/);
  assert.match(stamp, /checked/);

  const html = spliceChrome(SHELL, PAGES[0]);
  assert.match(html, /<p class="iv-stamp"[^>]*role="complementary"[^>]*aria-label="Data freshness"/,
    'the served stamp must carry the landmark role');
  assert.equal((html.match(/class="iv-stamp"/g) || []).length, 1, 'one stamp per page');
});

test('the brand link is named by its visible text, not by a fixed label', () => {
  const html = spliceChrome(SHELL, PAGES[0]);
  const headerBrand = html.match(/<a class="brand"[^>]*>[\s\S]*?<\/a>/);
  assert.ok(headerBrand, 'the header brand link is missing');
  assert.doesNotMatch(headerBrand[0], /aria-label=/,
    'a fixed label cannot match both visible brand texts, so axe reports a mismatch');
  assert.match(headerBrand[0], /<span class="brand-full">Irish Visa Decision Tracker<\/span>/);
  assert.match(headerBrand[0], /<span class="brand-short">Irish Visa Tracker<\/span>/,
    'the short brand text must be exposed, or a phone reader hears no link name');
  assert.doesNotMatch(html, /Irish Visa Decision Tracker home/);

  const footerBrand = html.match(/<div class="sitebar-footer-brand">[\s\S]*?<\/a>/);
  assert.ok(footerBrand, 'the footer brand link is missing');
  assert.doesNotMatch(footerBrand[0], /aria-label=/);
});

test('a moved data stamp is not stale chrome, but a shared link edit is', () => {
  const moved = PAGE
    .replace('datetime="2026-12-10">10 Dec', 'datetime="2026-12-11">11 Dec')
    .replace('datetime="2026-12-10">10 December', 'datetime="2026-12-11">11 December')
    .replace('2026-12-11T08:46:26.910Z', '2026-12-12T08:25:42.951Z');

  assert.equal(chromeIsStale(PAGE, PAGE), false);
  assert.equal(chromeIsStale(PAGE, moved), false);
  assert.equal(chromeIsStale(PAGE, PAGE.replace(/\n/g, '\r\n')), false);
  assert.equal(chromeIsStale(PAGE, PAGE.replace('href="/about"', 'href="/about-us"')), true);
});
