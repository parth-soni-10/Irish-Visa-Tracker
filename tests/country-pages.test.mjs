import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { buildCountryPages, MIN_SAMPLES } from '../tools/build/country-pages.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('no country page is invented without an official aggregate', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iv-country-'));
  try {
    fs.mkdirSync(path.join(dir, 'data'));
    const report = buildCountryPages({ root: dir });
    assert.deepEqual(report.pages, []);
    assert.match(report.reason, /No official per-country aggregate/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a country page is emitted only above the official sample gate', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iv-country-'));
  try {
    fs.mkdirSync(path.join(dir, 'data'));
    fs.writeFileSync(path.join(dir, 'data', 'country-coverage.json'), JSON.stringify({
      countries: [
        { country: 'India', decisions: MIN_SAMPLES, approved: 40, refused: 10 },
        { country: 'Nepal', decisions: MIN_SAMPLES - 1, approved: 2, refused: 1 },
      ],
    }));
    const report = buildCountryPages({ root: dir });
    assert.equal(report.pages.length, 1);
    assert.equal(report.pages[0].country, 'India');
    assert.equal(report.pages[0].route, '/countries/india');
    assert.equal(report.pages[0].approval_rate, 80);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the committed report documents the empty decision', () => {
  const report = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'country-pages.json'), 'utf8'));
  assert.deepEqual(report.pages, []);
  assert.equal(report.minimum_samples, MIN_SAMPLES);
});
