import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

import { PAGES } from '../tools/build/site-chrome.mjs';

test('the page registry has one file and one route per page', () => {
  const files = PAGES.map((page) => page.file);
  const routes = PAGES.map((page) => page.route);
  assert.equal(new Set(files).size, files.length, 'two pages share a file');
  assert.equal(new Set(routes).size, routes.length, 'two pages share a route');
  for (const page of PAGES) assert.match(page.route, /^\//, `${page.file} route must start with /`);
});

test('every built root page is registered or is the internal 404 copy', () => {
  const built = fs.readdirSync('.pages-dist').filter((file) => file.endsWith('.html'));
  const known = new Set(PAGES.map((page) => page.file));
  for (const file of built) {
    assert.ok(known.has(file) || file === '404-internal.html', `${file} is built but not registered`);
  }
});
