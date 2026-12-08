import { test } from 'node:test';
import assert from 'node:assert/strict';
import { officeHealth } from '../shared/office-health.js';

// One health vocabulary: "was the source read?" (operational) and "is the
// report overdue?" (publication) are separate facts. This guards the wording
// that used to call Abuja "down" on one surface and "official + overdue" on
// another.
//
// A fixed fixture, not the live manifest: the live Abuja report is current
// for part of every week, and this test would then be asserting the wrong
// thing. The evaluation moment is pinned for the same reason.
const AT = Date.parse('2026-12-04T12:00:00Z');
const overdueAbuja = {
  slug: 'abuja',
  status: 'official',
  report_date: '2026-11-22',
  last_success_at: '2026-12-04T00:00:00Z',
  cadence_days: 14,
  snapshot: false,
};

test('Abuja is operationally healthy while its weekly report is overdue', () => {
  const health = officeHealth(overdueAbuja, AT);

  assert.equal(health.operational, 'healthy', 'a successful read must not be called down');
  assert.equal(health.publication, 'overdue', 'a late weekly report is overdue, not down');
  assert.notEqual(health.operational, health.publication);
});
