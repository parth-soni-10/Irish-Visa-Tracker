import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

import router, { LEGACY_REDIRECTS } from '../functions/_lib/core/_router.js';

const pathOf = (value) => {
  try {
    return new URL(value, 'https://tracker.test').pathname;
  } catch {
    return value;
  }
};

test('no legacy redirect points at another redirect', () => {
  for (const [from, to] of LEGACY_REDIRECTS) {
    const target = pathOf(to);
    assert.ok(!LEGACY_REDIRECTS.has(target) || target === from, `${from} -> ${to} chains through ${target}`);
  }
});

const staticRules = () => {
  const rules = new Map();
  for (const line of fs.readFileSync('_redirects', 'utf8').split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const [from, to] = line.trim().split(/\s+/);
    if (from && to) rules.set(from, to);
  }
  return rules;
};

test('no static redirect rule points at another redirect', () => {
  const rules = staticRules();
  for (const [from, to] of rules) {
    const target = pathOf(to);
    assert.ok(!rules.has(target) || target === from, `${from} -> ${to} chains through ${target}`);
  }
});

test('the retired reports sitemap points at the current sitemap index', () => {
  const rules = staticRules();
  assert.equal(rules.get('/sitemap-reports.xml'), '/sitemap.xml');
  const line = fs.readFileSync('_redirects', 'utf8').split(/\r?\n/)
    .find((entry) => entry.trim().startsWith('/sitemap-reports.xml '));
  assert.equal(line?.trim(), '/sitemap-reports.xml /sitemap.xml 301');
});

test('every legacy route and its .html form still answers with a 301', async () => {
  const rules = staticRules();
  for (const [from, to] of LEGACY_REDIRECTS) {
    assert.equal(rules.get(from), to, `${from} is missing from _redirects`);
    const response = await router.fetch(
      new Request(`https://tracker.test${from}`, { headers: { Accept: 'text/html' } }),
      {},
      {},
    );
    assert.equal(response.status, 301, `${from} did not redirect`);
    assert.equal(response.headers.get('Location'), new URL(to, 'https://tracker.test').href,
      `${from} redirected to the wrong location`);
  }
});
