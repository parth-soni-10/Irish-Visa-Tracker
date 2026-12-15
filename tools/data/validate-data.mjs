#!/usr/bin/env node
/**
 * Validate the public data files against the Zod boundary schemas.
 *
 *   node tools/data/validate-data.mjs
 *
 * Exit code 1 means a public file no longer matches the shape its readers use.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { DATA_SCHEMAS, validate } from '../../functions/_lib/data/_schemas.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export function validateData({ root = ROOT } = {}) {
  const results = [];
  for (const [relative, schema] of Object.entries(DATA_SCHEMAS)) {
    const file = path.join(root, relative);
    if (!fs.existsSync(file)) {
      results.push({ file: relative, ok: false, details: [{ path: '', message: 'missing file' }] });
      continue;
    }
    let value;
    try {
      value = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (error) {
      results.push({ file: relative, ok: false, details: [{ path: '', message: `invalid JSON: ${error.message}` }] });
      continue;
    }
    const checked = validate(schema, value);
    results.push({ file: relative, ok: checked.ok, details: checked.details });
  }
  return { ok: results.every((result) => result.ok), results };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const report = validateData();
  for (const result of report.results) {
    console.log(`${result.ok ? 'ok  ' : 'FAIL'} ${result.file}` +
      (result.ok ? '' : ` (${result.details.map((detail) => `${detail.path || 'root'}: ${detail.message}`).join('; ')})`));
  }
  if (!report.ok) process.exit(1);
}
