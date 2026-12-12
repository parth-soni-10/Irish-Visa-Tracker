import assert from 'node:assert/strict';
import test from 'node:test';

import { chromeIsStale } from '../tools/site-chrome.mjs';

const PAGE = [
  '<header>',
  '<p class="sitebar-date"><span class="sitebar-date-label">Data</span> <time datetime="2026-12-10">10 Dec</time></p>',
  '<p class="iv-stamp" data-iv-stamp><span class="iv-stamp-label">Last updated</span> <time datetime="2026-12-10">10 December 2026</time> <span aria-hidden="true">&middot;</span> checked <time datetime="2026-12-11T08:46:26.910Z">11 Dec 2026, 08:46 UTC</time></p>',
  '<nav><a href="/about">About</a></nav>',
  '</header>',
].join('\n');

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
