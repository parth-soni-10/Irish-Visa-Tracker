import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { officeHealth } from '../shared/office-health.js';
import { loadFreshness } from '../tools/freshness.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const AT = Date.parse('2026-12-04T12:00:00Z');

test('operational health and publication health are separate answers', () => {
  const freshness = loadFreshness(ROOT);
  const abuja = freshness.bySlug.abuja;

  // The report is overdue, but the office file itself was read recently.
  assert.equal(abuja.publication_status, 'overdue');
  assert.equal(abuja.status, 'official');
  assert.ok(['healthy', 'stale', 'down'].includes(abuja.operational_status));

  const health = officeHealth(abuja, AT);
  assert.equal(health.operational, 'healthy');
  assert.equal(health.publication, 'overdue');
  assert.equal(health.label, 'Report overdue');
});

test('a source error is down on both surfaces', () => {
  const freshness = loadFreshness(ROOT);
  const dublin = freshness.bySlug.dublin;
  assert.equal(dublin.status, 'error');
  assert.equal(dublin.operational_status, 'down');
  assert.equal(dublin.publication_status, 'error');
  assert.equal(dublin.health_label, 'Source unavailable');
});

test('a snapshot office is not called overdue', () => {
  const freshness = loadFreshness(ROOT);
  for (const slug of ['beijing', 'dublin']) {
    const office = freshness.bySlug[slug];
    if (office.status === 'error') continue;
    assert.equal(office.publication_status, 'snapshot', `${slug} is a snapshot`);
  }
});
