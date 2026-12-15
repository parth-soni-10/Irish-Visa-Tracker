import assert from 'node:assert/strict';
import test from 'node:test';

import { isBlockedSourceNote } from '../tools/qa/blocked-source.mjs';
import { markOfficeFailed } from '../tools/data/scrape-embassies.mjs';

const dublin = {
  name: 'Dublin',
  page: 'https://www.irishimmigration.ie/visa-decisions/',
};

function manifestWith(office) {
  return new Map([['dublin', office]]);
}

test('a failed refresh keeps the date of the data it still publishes', () => {
  // Regression: the error path stamped today's date on as_of, so Dublin
  // claimed data as of the failed attempt while its snapshot was a week old.
  const offices = manifestWith({
    slug: 'dublin',
    name: 'Dublin',
    report_date: '2026-11-30',
    as_of: '2026-11-30',
    fetched_at: '2026-11-30T10:19:32.968Z',
    decisions: 4848,
  });
  const { blocked, note } = markOfficeFailed({
    manifestBySlug: offices,
    slug: 'dublin',
    config: dublin,
    error: new Error('HTTP 403 for https://www.irishimmigration.ie/visa-decisions/'),
  });
  const record = offices.get('dublin');
  assert.equal(blocked, true);
  assert.match(note, /HTTP 403/);
  assert.equal(record.status, 'error');
  assert.equal(record.as_of, '2026-11-30', 'as_of must stay on the published data date');
  assert.equal(record.report_date, '2026-11-30');
  assert.equal(record.fetched_at, '2026-11-30T10:19:32.968Z');
  assert.equal(record.decisions, 4848, 'the published snapshot is kept');
});

test('only an upstream block is treated as a gap, never a real ingest failure', () => {
  for (const note of [
    'HTTP 403 for https://www.irishimmigration.ie/visa-decisions/',
    'the Internet Archive lookup failed (fetch failed)',
    'the newest Internet Archive capture (2026-11-22) is not newer than the stored snapshot',
    'Save Page Now also failed: Save Page Now request failed: fetch failed',
    'Cloudflare challenge: Just a moment...',
  ]) {
    assert.equal(isBlockedSourceNote(note), true, note);
  }
  for (const note of [
    'Dublin table empty',
    'report date moved backwards',
    'unexpected column count',
    '',
    undefined,
  ]) {
    assert.equal(isBlockedSourceNote(note), false, String(note));
  }
});

test('the first-ever failure records no data date it does not have', () => {
  const offices = new Map();
  const { blocked } = markOfficeFailed({
    manifestBySlug: offices,
    slug: 'dublin',
    config: dublin,
    error: new Error('Dublin table empty'),
  });
  const record = offices.get('dublin');
  assert.equal(blocked, false, 'a shape failure must keep the run red');
  assert.equal(record.status, 'error');
  assert.equal(record.name, 'Dublin');
  assert.equal(record.source_url, dublin.page);
  assert.equal('as_of' in record, false, 'no invented date for data that was never read');
});
