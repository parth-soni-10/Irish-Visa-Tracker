import assert from 'node:assert/strict';
import { test } from 'node:test';

import { onRequestGet } from '../functions/api/search.js';
import { buildOfficialFeed, buildJsonFeed } from '../functions/_lib/content/official-feed.js';

test('the search info endpoint advertises the provenance contract', async () => {
  const response = await onRequestGet({
    request: new Request('https://tracker.test/api/search'),
    env: {},
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.ok(Array.isArray(body.modes) && body.modes.includes('fuzzy'));
  for (const key of ['source', 'source_kind', 'official_report_date', 'observed_date', 'checksum', 'date_confidence']) {
    assert.ok(body.provenance.includes(key), `provenance is missing ${key}`);
  }
});

test('the JSON feed keeps its version, item and data-as-of contract', () => {
  const feed = buildOfficialFeed({
    offices: {
      'new-delhi': [{
        report_date: '2026-12-03',
        decisions: 10,
        approved: 8,
        refused: 2,
        source_file: 'https://www.ireland.ie/5424/20261203_NDVO_Visa_Decisions.ods',
        checksum: '0123456789abcdef',
      }],
    },
  }, {
    manifest: { offices: [{ slug: 'new-delhi', name: 'New Delhi' }] },
    baseUrl: 'https://tracker.test',
    generatedAt: '2026-12-04T00:00:00.000Z',
  });
  const json = buildJsonFeed(feed);
  assert.equal(json.version, 'https://jsonfeed.org/version/1.1');
  assert.equal(json.items.length, 1);
  assert.equal(json._data_as_of, '2026-12-03');
  assert.equal(json.items[0]._official_file.checksum, '0123456789abcdef');
});
