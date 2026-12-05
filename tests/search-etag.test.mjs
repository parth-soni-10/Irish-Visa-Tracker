import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { onRequestPost } from '../functions/api/search.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function env() {
  return {
    DB: { prepare() { return { async run() {} }; } },
    ASSETS: {
      async fetch(request) {
        const relative = decodeURIComponent(new URL(request.url).pathname.replace(/^\/+/, ''));
        if (['data/search_index.json', 'data/data_manifest.json', 'data/freshness.json', 'data/reports/index.json'].includes(relative)) {
          return new Response(fs.readFileSync(path.join(ROOT, relative)), { status: 200 });
        }
        return new Response('missing', { status: 404 });
      },
    },
  };
}

function post(headers = {}) {
  return onRequestPost({
    request: new Request('https://tracker.test/api/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({ query: '86826162', limit: 5 }),
    }),
    env: env(),
  });
}

test('search returns an ETag and honours If-None-Match', async () => {
  const first = await post();
  assert.equal(first.status, 200);
  const etag = first.headers.get('ETag');
  assert.match(etag, /^"[a-f0-9]+"$/);
  await first.text();

  const second = await post({ 'If-None-Match': etag });
  assert.equal(second.status, 304);
  assert.equal(await second.text(), '');
  assert.equal(second.headers.get('ETag'), etag);

  const changed = await post({ 'If-None-Match': '"stale"' });
  assert.equal(changed.status, 200);
});
