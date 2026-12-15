import assert from 'node:assert/strict';
import { test } from 'node:test';

import { officeHealth } from '../shared/office-health.js';

// Pin the evaluation moment. These tests describe the health vocabulary, so
// they must not flip when the live offices publish their next report.
const AT = Date.parse('2026-12-04T12:00:00Z');

// A dated office whose source was read hours ago, but whose previous weekly
// report has already missed its expected date. Abuja is the office that
// exposed the original "down" vs "official + overdue" split.
const overdueAbuja = {
  slug: 'abuja',
  status: 'official',
  report_date: '2026-11-22',
  last_success_at: '2026-12-04T00:00:00Z',
  cadence_days: 14,
  snapshot: false,
};

test('operational health and publication health are separate answers', () => {
  const health = officeHealth(overdueAbuja, AT);
  assert.equal(health.operational, 'healthy');
  assert.equal(health.publication, 'overdue');
  assert.equal(health.label, 'Report overdue');
});

test('a source error is down on both surfaces', () => {
  const health = officeHealth({
    slug: 'dublin',
    status: 'error',
    report_date: '2026-11-20',
    last_success_at: '2026-11-20T00:00:00Z',
    cadence_days: 14,
    snapshot: true,
  }, AT);
  assert.equal(health.operational, 'down');
  assert.equal(health.publication, 'error');
  assert.equal(health.label, 'Source unavailable');
});

test('a snapshot office is not called overdue', () => {
  for (const slug of ['beijing', 'dublin']) {
    const health = officeHealth({
      slug,
      status: 'official',
      report_date: '2026-11-20',
      last_success_at: '2026-12-04T00:00:00Z',
      cadence_days: 14,
      snapshot: true,
    }, AT);
    assert.equal(health.publication, 'snapshot', `${slug} is a snapshot`);
  }
});
