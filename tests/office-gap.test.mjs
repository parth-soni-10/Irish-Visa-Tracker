/**
 * A reviewed source gap for one office report.
 *
 * On 14 December 2026 the daily monitor was red only because Abuja and Ankara
 * still showed the 2026-12-06 report. The official pages answer HTTP 403 to the
 * cloud machine, so neither a newer file nor its absence could be checked from
 * there. The monitor must not accuse an office of a missed report on a fact
 * nobody could read, and it must start checking again by itself.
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
  report_date: '2026-12-06',
  reason: 'The official Abuja page answers HTTP 403 to the cloud machine.',
  owner: 'parth-soni-10',
  reviewed_at: '2026-12-14',
  expires_at: '2026-12-28',
};

const NOW = Date.parse('2026-12-14T12:00:00Z');

function office(extra = {}) {
  return {
    slug: 'abuja',
    name: 'Abuja',
    report_date: '2026-12-06',
    due_at: '2026-12-13',
    publication_status: 'overdue',
    status: 'official',
    last_success_at: '2026-12-09T11:59:32.054Z',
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
  assert.equal(covered.report_date, '2026-12-06');
  assert.equal(covered.publication_status, 'overdue');
});

test('a newer official file, an expired review or a future review brings the check back', () => {
  assert.equal(officePublicationOverdue(office({ report_date: '2026-12-13', reviewed_gap: GAP }), NOW), true);
  assert.equal(officePublicationOverdue(office({ reviewed_gap: GAP }), Date.parse('2026-12-29T00:00:00Z')), true);
  assert.equal(officePublicationOverdue(office({ reviewed_gap: GAP }), Date.parse('2026-12-13T00:00:00Z')), true);
  assert.equal(officeGapActive(office({ reviewed_gap: { ...GAP, expires_at: '2026-12-13' } }), NOW), false);
});

test('only the exact office and report date match', () => {
  const ledger = { offices: [GAP] };
  assert.equal(officeReviewedGap(ledger, 'abuja', '2026-12-06'), GAP);
  assert.equal(officeReviewedGap(ledger, 'ankara', '2026-12-06'), null);
  assert.equal(officeReviewedGap(ledger, 'abuja', '2026-12-13'), null);
  assert.equal(officeReviewedGap({ streams: {} }, 'abuja', '2026-12-06'), null);
});

test('the checked-in ledger names both offices and the reason nobody could verify them', () => {
  const ledger = JSON.parse(fs.readFileSync(new URL('../data/known-gaps.json', import.meta.url), 'utf8'));
  const bySlug = new Map((ledger.offices || []).map((entry) => [entry.slug, entry]));
  for (const slug of ['abuja', 'ankara']) {
    const entry = bySlug.get(slug);
    assert.ok(entry, `${slug} must have a reviewed gap`);
    assert.equal(entry.report_date, '2026-12-06');
    assert.match(entry.reason, /403/, 'the reason must name the block that stopped the check');
    assert.match(entry.reason, /next official file clears/, "the reason must say how the gap ends");
    assert.ok(entry.owner && entry.reviewed_at && entry.expires_at, 'a gap must be owned, dated and expiring');
    assert.match(entry.source_url, /^https:\/\//);
  }
});
