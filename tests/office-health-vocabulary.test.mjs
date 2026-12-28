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

test('a readable source with no new file stays healthy after cadence + 1 days', () => {
  // The report file was fetched on 24 December and has not changed, but the
  // source has been read successfully every day since. Only the read time may
  // decide operational health.
  const health = officeHealth({
    slug: 'new-delhi',
    status: 'official',
    report_date: '2026-12-23',
    last_success_at: '2026-12-24T08:46:34.246Z',
    last_read_at: '2026-12-27T15:07:32.254Z',
    cadence_days: 3,
    snapshot: false,
  }, Date.parse('2026-12-28T12:00:00Z'));

  assert.equal(health.operational, 'healthy');
  assert.notEqual(health.operational, 'down');
  assert.equal(health.publication, 'overdue');
  assert.equal(health.label, 'Report overdue');
});

test('a readable source whose check is genuinely late is stale, never down', () => {
  const health = officeHealth({
    slug: 'new-delhi',
    status: 'official',
    report_date: '2026-12-23',
    last_success_at: '2026-12-24T08:46:34.246Z',
    last_read_at: '2026-12-22T00:00:00.000Z',
    cadence_days: 3,
    snapshot: false,
  }, Date.parse('2026-12-28T12:00:00Z'));

  assert.equal(health.operational, 'stale');
  assert.notEqual(health.operational, 'down');
});

test('a genuinely failed read still goes down', () => {
  const health = officeHealth({
    slug: 'new-delhi',
    status: 'error',
    report_date: '2026-12-23',
    last_success_at: '2026-12-24T08:46:34.246Z',
    last_read_at: '2026-12-27T15:07:32.254Z',
    cadence_days: 3,
    snapshot: false,
  }, Date.parse('2026-12-28T12:00:00Z'));

  assert.equal(health.operational, 'down');
  assert.equal(health.label, 'Source unavailable');
});

test('New Delhi current shape: old file fetch, fresh ingest success, report overdue', () => {
  const health = officeHealth({
    slug: 'new-delhi',
    status: 'official',
    report_date: '2026-12-23',
    last_success_at: '2026-12-24T08:46:34.246Z',
    last_read_at: '2026-12-27T15:07:32.254Z',
    cadence_days: 3,
    snapshot: false,
  }, Date.parse('2026-12-28T12:00:00Z'));

  assert.equal(health.operational, 'healthy');
  assert.notEqual(health.operational, 'down');
  assert.equal(health.publication, 'overdue');
  assert.equal(health.label, 'Report overdue');
});
