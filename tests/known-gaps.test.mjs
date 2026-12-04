import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  formatMissingCompletedDay,
  reviewableKnownGaps,
  stamp1gIsStale,
  stamp1gMissingCompletedDays,
} from '../tools/dead-man.mjs';

const GAP_LEDGER = {
  streams: {
    'stamp-1g': [
      { date: '2026-12-01', reviewed_at: '2026-12-04', expires_at: '2026-12-31' },
      { date: '2026-12-03', reviewed_at: '2026-12-04', expires_at: '2026-12-31' },
    ],
  },
};

const ROWS = [
  { run_date: '2026-11-30', category: '1G', processing_date: '2026-10-03' },
  { run_date: '2026-12-01', category: '1G', processing_date: '2026-10-03', carried_forward: true },
  { run_date: '2026-12-02', category: '1G', processing_date: '2026-10-04' },
  { run_date: '2026-12-03', category: '1G', processing_date: '2026-10-04', carried_forward: true },
];

const NOW = Date.parse('2026-12-04T18:10:00Z');

test('a reviewed ledger suppresses only the two reviewed dates', () => {
  assert.deepEqual(stamp1gMissingCompletedDays(ROWS, NOW), ['2026-12-01', '2026-12-03']);
  const gaps = reviewableKnownGaps(GAP_LEDGER, { now: NOW });
  assert.deepEqual([...gaps].sort(), ['2026-12-01', '2026-12-03']);
  assert.deepEqual(stamp1gMissingCompletedDays(ROWS, NOW, { knownGaps: gaps }), []);
  assert.equal(stamp1gIsStale(ROWS, NOW), true);
  assert.equal(stamp1gIsStale(ROWS, NOW, { knownGaps: gaps }), false);
});

test('an unreviewed day still fails while reviewed gaps stay quiet', () => {
  const partial = { streams: { 'stamp-1g': [GAP_LEDGER.streams['stamp-1g'][0]] } };
  const gaps = reviewableKnownGaps(partial, { now: NOW });
  assert.deepEqual(stamp1gMissingCompletedDays(ROWS, NOW, { knownGaps: gaps }), ['2026-12-03']);
  assert.match(
    formatMissingCompletedDay(ROWS, NOW, { knownGaps: gaps }),
    /2026-12-03/,
  );

  // A new, unreviewed completed day is still the alert even when every older
  // gap was reviewed.
  const later = Date.parse('2026-12-05T18:10:00Z');
  const fullGaps = reviewableKnownGaps(GAP_LEDGER, { now: later });
  assert.deepEqual(
    stamp1gMissingCompletedDays(ROWS, later, { knownGaps: fullGaps }),
    ['2026-12-04'],
  );
});

test('expired, future-dated or other-stream reviews never suppress a gap', () => {
  const expired = { streams: { 'stamp-1g': GAP_LEDGER.streams['stamp-1g'] } };
  assert.equal(reviewableKnownGaps(expired, { now: Date.parse('2027-01-02T00:00:00Z') }).size, 0);

  const futureReview = {
    streams: { 'stamp-1g': [{ date: '2026-12-01', reviewed_at: '2026-12-09', expires_at: '2026-12-31' }] },
  };
  assert.equal(reviewableKnownGaps(futureReview, { now: NOW }).size, 0);

  const otherStream = {
    streams: { 'work-permits': [{ date: '2026-12-01', reviewed_at: '2026-12-04', expires_at: '2026-12-31' }] },
  };
  assert.equal(reviewableKnownGaps(otherStream, { now: NOW }).size, 0);
});
