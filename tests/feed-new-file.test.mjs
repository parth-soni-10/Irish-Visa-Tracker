import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildOfficialFeed, buildJsonFeed } from '../functions/_lib/content/official-feed.js';

const options = {
  manifest: { offices: [{ slug: 'new-delhi', name: 'New Delhi' }] },
  baseUrl: 'https://tracker.test',
  generatedAt: '2026-12-04T00:00:00.000Z',
};

const report = (date, checksum) => ({
  report_date: date,
  decisions: 10,
  approved: 8,
  refused: 2,
  source_file: `https://www.ireland.ie/5424/${date.replaceAll('-', '')}_NDVO_Visa_Decisions.ods`,
  checksum,
  fetched_at: `${date}T08:00:00.000Z`,
});

test('a newly published file becomes one new feed item and moves data_as_of', () => {
  const before = buildOfficialFeed({ offices: { 'new-delhi': [report('2026-12-01', 'a'.repeat(16))] } }, options);
  const after = buildOfficialFeed({
    offices: { 'new-delhi': [report('2026-12-03', 'b'.repeat(16)), report('2026-12-01', 'a'.repeat(16))] },
  }, options);

  assert.equal(before.entries.length, 1);
  assert.equal(before.data_as_of, '2026-12-01');
  assert.equal(after.entries.length, 2);
  assert.equal(after.entries[0].report_date, '2026-12-03');
  assert.equal(after.data_as_of, '2026-12-03');
  assert.notEqual(after.entries[0].id, before.entries[0].id);

  const json = buildJsonFeed(after);
  assert.equal(json.items.length, 2);
  assert.equal(json._data_as_of, '2026-12-03');
});
