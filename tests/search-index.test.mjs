import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { buildSearchIndex } from '../tools/search/build-search-index.mjs';
import { onRequestGet, onRequestPost } from '../functions/api/search.js';

const ROOT = fileURLToPath(new URL('../', import.meta.url));

test("the compact index covers every office and keeps tracker rows distinct (+2 more)", async () => {
  await (async () => {
  const outFile = path.join(ROOT, '.cache', 'search-index-test.json');
  await fs.mkdir(path.dirname(outFile), { recursive: true });
  try {
    const result = buildSearchIndex({ outFile });
    const payload = JSON.parse(await fs.readFile(outFile, 'utf8'));
    assert.deepEqual(payload.offices.sort(), ['abu-dhabi', 'abuja', 'ankara', 'beijing', 'dublin', 'new-delhi']);
    assert.ok(result.rows > 50000, 'index should hold the full published archive');
    for (const row of payload.rows) {
      assert.equal(row.length, 6);
      assert.ok(Number.isInteger(row[0]));
      assert.match(String(row[2]), /^\d{4}-\d{2}-\d{2}$/);
      assert.ok(['A', 'R'].includes(row[3]));
    }
    // Tracker-only rows exist exactly while the official file lags the
    // tracker. A scrape that ingests those dates leaves none behind, and that
    // is a data state, not a broken index.
    const freshness = JSON.parse(await fs.readFile(path.join(ROOT, 'data/freshness.json'), 'utf8'));
    const newDelhi = (freshness.offices || []).find((office) => office.slug === 'new-delhi') || {};
    const visaRows = JSON.parse(await fs.readFile(path.join(ROOT, 'data/visa_decisions.json'), 'utf8'));
    const trackerOnly = visaRows.some((row) => Array.isArray(row) &&
      row[0] > newDelhi.official_data_through &&
      /^(approved|refused)$/i.test(String(row[2])));
    const trackerRows = payload.rows.filter((row) => row[5] === 2);
    if (trackerOnly) {
      assert.ok(trackerRows.length > 0, 'New Delhi tracker observations must stay in the index');
    }
    const officialRows = payload.rows.filter((row) => row[5] === 0);
    assert.ok(officialRows.length > 0, 'official report rows must stay in the index');
  } finally {
    await fs.rm(outFile, { force: true });
  }
})();
  await (async () => {
  const outFile = path.join(ROOT, '.cache', 'search-index-determinism.json');
  await fs.mkdir(path.dirname(outFile), { recursive: true });
  try {
    buildSearchIndex({ outFile });
    const first = JSON.parse(await fs.readFile(outFile, 'utf8'));
    await new Promise((resolve) => setTimeout(resolve, 20));
    buildSearchIndex({ outFile });
    const second = JSON.parse(await fs.readFile(outFile, 'utf8'));
    assert.equal(second.generated_at, first.generated_at);
    assert.equal(second.rows.length, first.rows.length);
  } finally {
    await fs.rm(outFile, { force: true });
  }
})();
  await (async () => {
  const env = {
    DB: { prepare() { return { async run() {} }; } },
    ASSETS: { async fetch() { return new Response('missing', { status: 404 }); } },
  };
  const post = async (body) => onRequestPost({
    request: new Request('https://tracker.test/api/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
    env,
  });

  const office = await post({ query: '86826162', office: 'toronto' });
  assert.equal(office.status, 400);
  const officeBody = await office.json();
  assert.match(officeBody.error, /Unknown office/);
  assert.ok(officeBody.offices.includes('new-delhi'));

  const mode = await post({ query: 'x', mode: 'magic' });
  assert.equal(mode.status, 400);
  assert.match((await mode.json()).error, /Unknown mode/);

  const date = await post({ filters: { date_from: 'last-week' } });
  assert.equal(date.status, 400);
  assert.match((await date.json()).error, /date_from/);

  const range = await post({ filters: { number_range: [9000, 1000] } });
  assert.equal(range.status, 400);
  assert.match((await range.json()).error, /number_range/);

  const broken = await post('{not json');
  assert.equal(broken.status, 400);
  assert.match((await broken.json()).error, /valid JSON/);
})();
});

test("the search API advertises the office alias and accepts a well-formed range (+2 more)", async () => {
  await (async () => {
  const response = await onRequestGet({
    env: {
      DB: { prepare() { return { async run() {} }; } },
      ASSETS: { async fetch() { return new Response('missing', { status: 404 }); } },
    },
  });
  const body = await response.json();
  assert.ok(body.filters.includes('office'));
  assert.equal(body.aliases.office, 'embassy');
})();
  await (async () => {
  const env = {
    DB: { prepare() { return { async run() {} }; } },
    ASSETS: {
      async fetch(request) {
        const relative = new URL(request.url).pathname.replace(/^\/+/, '');
        if (!['data/search_index.json', 'data/data_manifest.json', 'data/freshness.json'].includes(relative)) {
          return new Response('missing', { status: 404 });
        }
        return new Response(await fs.readFile(path.join(ROOT, relative)), { status: 200 });
      },
    },
  };
  const response = await onRequestPost({
    request: new Request('https://tracker.test/api/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: '86826162', office: 'beijing', limit: 5 }),
    }),
    env,
  });
  const payload = await response.json();
  assert.ok(payload.results.length > 0);
  assert.ok(payload.results.every((row) => row.embassy === 'beijing'));
})();
  await (async () => {
  const env = {
    DB: { prepare() { return { async run() {} }; } },
    ASSETS: {
      async fetch(request) {
        const relative = new URL(request.url).pathname.replace(/^\/+/, '');
        // Only the compact index and its two small companions are available;
        // every full office archive deliberately 404s.
        if (!['data/search_index.json', 'data/data_manifest.json', 'data/freshness.json'].includes(relative)) {
          return new Response('missing', { status: 404 });
        }
        const body = await fs.readFile(path.join(ROOT, relative));
        return new Response(body, { status: 200, headers: { 'Content-Type': 'application/json' } });
      },
    },
  };
  // Look up a tracker observation the official file does not cover yet. The
  // index resolves a same-number, same-date tie to the official row by
  // design, so a hard-coded number stops being a tracker row as soon as a
  // scrape ingests it - which is exactly what turned this test red.
  const freshness = JSON.parse(await fs.readFile(path.join(ROOT, 'data/freshness.json'), 'utf8'));
  const newDelhi = (freshness.offices || []).find((office) => office.slug === 'new-delhi') || {};
  const trackerRows = JSON.parse(await fs.readFile(path.join(ROOT, 'data/visa_decisions.json'), 'utf8'));
  const trackerRow = trackerRows.find((row) => Array.isArray(row) &&
    row[0] > newDelhi.official_data_through &&
    /^(approved|refused)$/i.test(String(row[2])));
  // The official file catches up with the tracker from time to time. Then the
  // index holds no tracker-only row and there is nothing of this kind to look
  // up - a data state, not a broken build.
  if (!trackerRow) return;
  const trackerNumber = String(trackerRow[1]).replace(/\D/g, '');

  const request = new Request('https://tracker.test/api/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: trackerNumber, limit: 5 }),
  });
  const response = await onRequestPost({ request, env });
  assert.equal(response.status, 200);
  const payload = await response.json();
  const hit = payload.results.find((row) => String(row.number).replace(/\D/g, '') === trackerNumber);
  assert.ok(hit, 'tracker observation should be findable in the compact index');
  assert.equal(hit.embassy, 'new-delhi');
  assert.equal(hit.source, 'tracker');
})();
});

test('the index shards per office and a filtered lookup reads one shard', async () => {
  const outFile = path.join(ROOT, '.cache', 'search-index-shard.json');
  const shardDir = path.join(ROOT, '.cache', 'search-index-shards');
  await fs.mkdir(path.dirname(outFile), { recursive: true });
  try {
    const result = buildSearchIndex({ outFile, shardDir });
    assert.equal(result.shards, 6);
    const manifest = JSON.parse(await fs.readFile(path.join(shardDir, 'manifest.json'), 'utf8'));
    assert.equal(manifest.offices.length, 6);
    const beijing = JSON.parse(await fs.readFile(path.join(shardDir, 'beijing.json'), 'utf8'));
    assert.equal(beijing.office, 'beijing');
    assert.ok(beijing.rows.length > 0);
    // A shard row is [number, date, decision, reportDate, source].
    assert.equal(beijing.rows[0].length, 5);

    // Serve only the shard and the small companions. If the API read the
    // combined index this request would find nothing.
    const { __searchInternals } = await import('../functions/api/search.js');
    __searchInternals.resetCache();
    const env = {
      DB: { prepare() { return { async run() {} }; } },
      ASSETS: {
        async fetch(request) {
          const relative = decodeURIComponent(new URL(request.url).pathname.replace(/^\/+/, ''));
          if (relative === 'data/search_index/beijing.json') {
            return new Response(await fs.readFile(path.join(shardDir, 'beijing.json')), { status: 200 });
          }
          if (['data/data_manifest.json', 'data/freshness.json', 'data/reports/index.json'].includes(relative)) {
            return new Response(await fs.readFile(path.join(ROOT, relative)), { status: 200 });
          }
          return new Response('missing', { status: 404 });
        },
      },
    };
    const number = String(beijing.rows[0][0]);
    const response = await onRequestPost({
      request: new Request('https://tracker.test/api/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: number, embassy: 'beijing', limit: 5 }),
      }),
      env,
    });
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.ok(payload.results.length > 0);
    assert.ok(payload.results.every((row) => row.embassy === 'beijing'));
  } finally {
    await fs.rm(outFile, { force: true });
    await fs.rm(shardDir, { recursive: true, force: true });
  }
});
