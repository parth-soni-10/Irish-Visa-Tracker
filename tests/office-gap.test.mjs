/**
 * A reviewed source gap for one office report.
 *
 * On 14 December 2026 the daily monitor was red only because Abuja and Ankara
 * still showed the 2026-12-06 report. The official pages answered HTTP 403 to
 * the cloud machine, so neither a newer file nor its absence could be checked
 * from there. On 21 December 2026 the monitor was red for the same two offices
 * and the 2026-12-13 report: both official pages answered HTTP 200 and their
 * newest file was still the 13 December report, so the overdue window was a
 * late official publication, not a missed ingest. The monitor must not accuse
 * an office of a missed report on a fact nobody could check, and it must start
 * checking again by itself.
 *
 * The rule: a gap names one office and one exact report date; it expires; and a
 * newer official file moves the report date so the entry stops matching. The
 * page keeps the overdue window and prints the reason, so the gap is visible,
 * not hidden.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

import { officeGapActive, officePublicationOverdue, staleOffices } from '../tools/lib/dead-man.mjs';
import { officeReviewedGap } from '../tools/data/freshness.mjs';

const GAP = {
  slug: 'abuja',
  report_date: '2026-12-13',
  reason: 'The official Abuja page answered HTTP 200 and its newest file is still the 13 December report.',
  owner: 'parth-soni-10',
  reviewed_at: '2026-12-21',
  expires_at: '2026-12-28',
};

const NOW = Date.parse('2026-12-21T12:00:00Z');

function office(extra = {}) {
  return {
    slug: 'abuja',
    name: 'Abuja',
    report_date: '2026-12-13',
    due_at: '2026-12-20',
    publication_status: 'overdue',
    status: 'official',
    last_success_at: '2026-12-17T21:54:18.172Z',
    cadence_days: 14,
    ...extra,
  };
}

test('without a reviewed gap the overdue report still fails the monitor', () => {
  assert.equal(officePublicationOverdue(office(), NOW), true);
  assert.equal(staleOffices({ offices: [office()] }, NOW).length, 1);
});

test('an active reviewed gap clears the missed-report alert and nothing else', () => {
  const covered = office({ reviewed_gap: GAP });
  assert.equal(officeGapActive(covered, NOW), true);
  assert.equal(officePublicationOverdue(covered, NOW), false);
  assert.equal(staleOffices({ offices: [covered] }, NOW).length, 0);

  // The report is still old and the page still says so: a gap excuses the
  // alert, not the age of the file.
  assert.equal(covered.report_date, '2026-12-13');
  assert.equal(covered.publication_status, 'overdue');
});

test('a newer official file, an expired review or a future review brings the check back', () => {
  // A newer report date no longer matches the gap; keep the gap unexpired so
  // only the changed report date can excuse it.
  const later = office({
    report_date: '2026-12-20',
    due_at: '2026-12-27',
    reviewed_gap: { ...GAP, expires_at: '2027-01-05' },
  });
  assert.equal(officePublicationOverdue(later, Date.parse('2026-12-28T12:00:00Z')), true);
  assert.equal(officePublicationOverdue(office({ reviewed_gap: GAP }), Date.parse('2026-12-29T00:00:00Z')), true);
  assert.equal(officePublicationOverdue(office({ reviewed_gap: GAP }), Date.parse('2026-12-13T00:00:00Z')), true);
  assert.equal(officeGapActive(office({ reviewed_gap: { ...GAP, expires_at: '2026-12-13' } }), NOW), false);
  assert.equal(officeGapActive(office({ reviewed_gap: { ...GAP, reviewed_at: '2026-12-22' } }), NOW), false);
});

test('only the exact office and report date match', () => {
  const ledger = { offices: [GAP] };
  assert.equal(officeReviewedGap(ledger, 'abuja', '2026-12-13'), GAP);
  assert.equal(officeReviewedGap(ledger, 'ankara', '2026-12-13'), null);
  assert.equal(officeReviewedGap(ledger, 'abuja', '2026-12-20'), null);
  assert.equal(officeReviewedGap({ streams: {} }, 'abuja', '2026-12-13'), null);
});

test('every checked-in gap names a real office, date, owner and expiry', () => {
  const ledger = JSON.parse(fs.readFileSync(new URL('../data/known-gaps.json', import.meta.url), 'utf8'));
  const manifest = JSON.parse(fs.readFileSync(new URL('../data/data_manifest.json', import.meta.url), 'utf8'));
  const slugs = new Set(manifest.offices.map((office) => office.slug));
  assert.ok(Array.isArray(ledger.offices), 'the reviewed-gap ledger needs an offices list');
  for (const entry of ledger.offices) {
    assert.ok(slugs.has(entry.slug), `${entry.slug} is not an office in the manifest`);
    assert.match(String(entry.report_date || ''), /^\d{4}-\d{2}-\d{2}$/, 'a gap needs an exact report date');
    assert.ok(String(entry.reason || '').trim().length > 20, `${entry.slug} gap needs a reason`);
    assert.ok(entry.owner, `${entry.slug} gap needs an owner`);
    assert.match(String(entry.reviewed_at || ''), /^\d{4}-\d{2}-\d{2}$/, `${entry.slug} gap needs a review date`);
    assert.match(String(entry.expires_at || ''), /^\d{4}-\d{2}-\d{2}$/, `${entry.slug} gap needs an expiry date`);
    assert.ok(entry.expires_at >= entry.reviewed_at, `${entry.slug} gap expires before it was reviewed`);
    assert.match(String(entry.source_url || ''), /^https:\/\//, `${entry.slug} gap needs an https source`);
  }
});
