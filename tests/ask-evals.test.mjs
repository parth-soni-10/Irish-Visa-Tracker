import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { interpretQuestion, onRequestPost } from '../functions/api/ask.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EVALS = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'evals', 'ask-evals.json'), 'utf8'));

function assetsEnv() {
  return {
    DB: { prepare() { return { async run() {} }; } },
    ASSETS: {
      async fetch(request) {
        const relative = decodeURIComponent(new URL(request.url).pathname.replace(/^\/+/, ''));
        if (relative.startsWith('data/search_index/') ||
            ['data/search_index.json', 'data/data_manifest.json', 'data/freshness.json', 'data/reports/index.json'].includes(relative)) {
          try {
            return new Response(fs.readFileSync(path.join(ROOT, relative)), { status: 200 });
          } catch {
            return new Response('missing', { status: 404 });
          }
        }
        return new Response('missing', { status: 404 });
      },
    },
  };
}

test('the natural-language parser matches every eval case', () => {
  const now = new Date(EVALS.now);
  for (const entry of EVALS.cases) {
    const parsed = interpretQuestion(entry.question, now);
    for (const [key, value] of Object.entries(entry.expect || {})) {
      assert.equal(parsed.filters[key], value, `${entry.question}: ${key}`);
    }
    if (entry.hasDateRange) {
      assert.ok(parsed.filters.date_from, `${entry.question}: expected a date range`);
    }
    if (entry.queryDigits) {
      assert.match(parsed.query, new RegExp(entry.queryDigits), `${entry.question}: query`);
    }
    if (entry.interpretation) {
      assert.equal(parsed.interpretation, entry.interpretation, `${entry.question}: interpretation`);
    }
  }
});

test('POST /api/ask returns cited rows and revalidates with an ETag', async () => {
  const request = new Request('https://tracker.test/api/ask', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question: 'approved decisions in Beijing in December 2026', limit: 3 }),
  });
  const response = await onRequestPost({ request, env: assetsEnv() });
  assert.equal(response.status, 200);
  const etag = response.headers.get('ETag');
  assert.ok(etag, 'an ETag is returned');
  const body = await response.json();
  assert.equal(body.success, true);
  assert.ok(body.results.length > 0);
  assert.ok(body.results.every((row) => row.office === 'beijing'));
  assert.ok(body.results.every((row) => row.decision === 'Approved'));
  assert.ok(body.citations.length > 0);
  assert.ok(body.citations.every((citation) => citation.checksum || citation.source_url));
  assert.match(body.answer, /Found \d+/);

  const again = await onRequestPost({
    request: new Request('https://tracker.test/api/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'If-None-Match': etag },
      body: JSON.stringify({ question: 'approved decisions in Beijing in December 2026', limit: 3 }),
    }),
    env: assetsEnv(),
  });
  assert.equal(again.status, 304);
});
