/**
 * The compact history payload must decode back to the published rows.
 *
 * History and Saved fetch `data/visa_compact.json` instead of the 2.4 MB
 * `data/visa_decisions.json`, so the two must stay identical row for row.
 * These tests encode the committed dataset, decode it through the same script
 * the browser runs, and compare against the source. They also keep the
 * committed payload current (a data update that forgets to rebuild it fails
 * here) and keep the size advantage from silently disappearing.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { buildVisaCompact, encodeVisaRows } from '../tools/build/build-visa-compact.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'data');
const DECODER = path.join(ROOT, 'scripts', 'visa-compact.js');

function loadDecoder() {
  const sandbox = { window: {} };
  // The browser script is a classic script that attaches to `window`, so it is
  // evaluated the same way here instead of being imported as a module.
  new Function('window', fs.readFileSync(DECODER, 'utf8'))(sandbox.window);
  return sandbox.window.IVVisaCompact;
}

function readRows() {
  return JSON.parse(fs.readFileSync(path.join(DATA, 'visa_decisions.json'), 'utf8'));
}

test('compact payload decodes to the published rows', () => {
  const rows = readRows();
  const decoder = loadDecoder();
  const payload = JSON.parse(fs.readFileSync(path.join(DATA, 'visa_compact.json'), 'utf8'));
  assert.deepEqual(decoder.decode(payload), rows);
});

test('a rebuild of unchanged rows rewrites nothing', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'visa-compact-'));
  const outFile = path.join(dir, 'visa_compact.json');
  const first = buildVisaCompact({ dataDir: DATA, outFile });
  assert.equal(first.unchanged, false);
  const written = fs.readFileSync(outFile, 'utf8');
  const second = buildVisaCompact({ dataDir: DATA, outFile });
  assert.equal(second.unchanged, true);
  assert.equal(fs.readFileSync(outFile, 'utf8'), written);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the encoder keeps notice rows and refuses unsorted numbers', () => {
  const payload = encodeVisaRows([
    ['2026-01-02', 'NO_FILE_2026-01-02', 'Saturday/Sunday, Visa Office is closed'],
    ['2026-01-03', '48850812', 'Approved'],
    ['2026-01-03', '48851162', 'Refused'],
  ]);
  const decoder = loadDecoder();
  assert.deepEqual(decoder.decode(payload), [
    ['2026-01-02', 'NO_FILE_2026-01-02', 'Saturday/Sunday, Visa Office is closed'],
    ['2026-01-03', '48850812', 'Approved'],
    ['2026-01-03', '48851162', 'Refused'],
  ]);
  assert.throws(() => encodeVisaRows([
    ['2026-01-03', '48851162', 'Approved'],
    ['2026-01-03', '48850812', 'Refused'],
  ]), /not ascending/);
});

test('a truncated or foreign payload is rejected', () => {
  const decoder = loadDecoder();
  const rows = readRows();
  const payload = encodeVisaRows(rows);
  assert.throws(() => decoder.decode({ rows }), /unsupported payload/);
  payload.total = rows.length + 1;
  assert.throws(() => decoder.decode(payload), /expected/);
});

test('the compact payload stays far smaller than the published file', () => {
  const full = zlib.gzipSync(fs.readFileSync(path.join(DATA, 'visa_decisions.json')), { level: 9 }).length;
  const compact = zlib.gzipSync(fs.readFileSync(path.join(DATA, 'visa_compact.json')), { level: 9 }).length;
  assert.ok(compact * 2 < full, `compact ${compact} B is not 2x smaller than ${full} B`);
});
