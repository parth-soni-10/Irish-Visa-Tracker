import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

import { LEGACY_REDIRECTS } from '../functions/_router.js';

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

test('no static redirect rule points at another redirect', () => {
  const rules = new Map();
  for (const line of fs.readFileSync('_redirects', 'utf8').split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const [from, to] = line.trim().split(/\s+/);
    if (from && to) rules.set(from, to);
  }
  for (const [from, to] of rules) {
    const target = pathOf(to);
    assert.ok(!rules.has(target) || target === from, `${from} -> ${to} chains through ${target}`);
  }
});
