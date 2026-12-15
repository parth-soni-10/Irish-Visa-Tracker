#!/usr/bin/env node
/**
 * Precompress the search payloads at build time.
 *
 * `search_preview.json`, `search_fallback.json` and `search_index.json` are the
 * three largest files the browser and the search API read. Cloudflare will
 * compress them on the way out, but producing the brotli and gzip bytes in the
 * build means the edge serves a ready artifact, the compressed size is visible
 * in the build log, and a payload that grew can fail a budget instead of
 * quietly costing every visitor bytes.
 *
 * The router serves the `.br`/`.gz` sibling when the request accepts it and
 * falls back to the plain file otherwise.
 *
 *   node tools/search/precompress-search.mjs [dist-dir]
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export const PRECOMPRESSED = [
  'search_preview.json',
  'search_fallback.json',
  'search_index.json',
];

// The budgets are compressed bytes. They are generous relative to the current
// sizes and catch a payload that doubled, not a routine data increment.
export const BUDGETS = {
  'search_preview.json': 16 * 1024,
  'search_fallback.json': 400 * 1024,
  'search_index.json': 2 * 1024 * 1024,
};

export function precompressSearch({ dir, write = true } = {}) {
  const target = dir || path.join(ROOT, '.pages-dist', 'data');
  const report = [];
  for (const name of PRECOMPRESSED) {
    const file = path.join(target, name);
    if (!fs.existsSync(file)) {
      report.push({ name, skipped: 'missing' });
      continue;
    }
    const raw = fs.readFileSync(file);
    const brotli = zlib.brotliCompressSync(raw, {
      params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 },
    });
    const gzip = zlib.gzipSync(raw, { level: 9 });
    if (write) {
      fs.writeFileSync(file + '.br', brotli);
      fs.writeFileSync(file + '.gz', gzip);
    }
    const budget = BUDGETS[name];
    const over = budget != null && brotli.length > budget;
    report.push({
      name,
      raw: raw.length,
      brotli: brotli.length,
      gzip: gzip.length,
      budget: budget != null ? budget : null,
      overBudget: over,
    });
    if (over) {
      throw new Error(
        `${name} compresses to ${brotli.length} bytes, over the ${budget}-byte brotli budget`
      );
    }
  }
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
  const report = precompressSearch({ dir });
  for (const entry of report) {
    if (entry.skipped) {
      console.log(`Precompress ${entry.name}: skipped (${entry.skipped})`);
      continue;
    }
    console.log(
      `Precompress ${entry.name}: ${(entry.raw / 1024).toFixed(0)} KB -> ` +
      `br ${(entry.brotli / 1024).toFixed(1)} KB / gz ${(entry.gzip / 1024).toFixed(1)} KB`
    );
  }
}
