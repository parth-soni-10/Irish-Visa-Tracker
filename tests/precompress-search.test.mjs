import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { test } from 'node:test';

import { precompressSearch } from '../tools/search/precompress-search.mjs';

test('search payloads get brotli and gzip siblings and round-trip', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iv-precompress-'));
  try {
    const body = JSON.stringify({ version: 2, rows: [[1, 2, 3, 4, 5]] });
    fs.writeFileSync(path.join(dir, 'search_preview.json'), body);
    fs.writeFileSync(path.join(dir, 'search_fallback.json'), body);
    fs.writeFileSync(path.join(dir, 'search_index.json'), body);

    const report = precompressSearch({ dir });
    assert.equal(report.length, 3);
    for (const entry of report) {
      assert.equal(entry.overBudget, false);
      const br = fs.readFileSync(path.join(dir, entry.name + '.br'));
      const gz = fs.readFileSync(path.join(dir, entry.name + '.gz'));
      assert.equal(zlib.brotliDecompressSync(br).toString('utf8'), body);
      assert.equal(zlib.gunzipSync(gz).toString('utf8'), body);
      assert.ok(br.length < Buffer.byteLength(body) || Buffer.byteLength(body) < 64,
        'compressed output should not be larger than the payload');
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a missing payload is reported, not fatal', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iv-precompress-missing-'));
  try {
    const report = precompressSearch({ dir });
    assert.ok(report.every((entry) => entry.skipped === 'missing'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
