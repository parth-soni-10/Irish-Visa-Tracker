#!/usr/bin/env node
/**
 * Per-route JavaScript budget.
 *
 * The Lighthouse budgets are page-level scores; this checks the bytes a route
 * actually loads before interaction. The landing and tracker share one bundle,
 * so they get one budget; content pages keep a much smaller one.
 *
 *   node tools/qa/check-js-budget.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export const ROUTE_BUDGETS = Object.freeze([
  { route: '/', file: 'index.html', maxKiB: 220 },
  { route: '/visa', file: 'visa.html', maxKiB: 220 },
  { route: '/status', file: 'status.html', maxKiB: 80 },
  { route: '/data', file: 'data.html', maxKiB: 80 },
  { route: '/help', file: 'help.html', maxKiB: 80 },
  { route: '/new-delhi-visa-decisions', file: 'new-delhi-visa-decisions.html', maxKiB: 80 },
]);

export function checkJsBudget(distDir = path.join(ROOT, '.pages-dist')) {
  const rows = [];
  for (const { route, file, maxKiB } of ROUTE_BUDGETS) {
    const target = path.join(distDir, file);
    if (!fs.existsSync(target)) {
      rows.push({ route, file, bytes: 0, maxKiB, ok: false, reason: 'missing page' });
      continue;
    }
    const html = fs.readFileSync(target, 'utf8');
    const sources = [...new Set([...html.matchAll(/<script[^>]+src="([^"]+)"/g)]
      .map((match) => match[1])
      .filter((url) => url.startsWith('/')))];
    let bytes = 0;
    for (const url of sources) {
      const asset = path.join(distDir, url.split('?')[0]);
      if (fs.existsSync(asset)) bytes += fs.statSync(asset).size;
    }
    rows.push({ route, file, bytes, maxKiB, ok: bytes <= maxKiB * 1024 });
  }
  return rows;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const rows = checkJsBudget();
  let failed = 0;
  for (const row of rows) {
    const label = `${row.route} ${(row.bytes / 1024).toFixed(1)} KiB / ${row.maxKiB} KiB`;
    if (row.ok) console.log(`ok   ${label}`);
    else {
      failed += 1;
      console.error(`over ${label}${row.reason ? ` (${row.reason})` : ''}`);
    }
  }
  if (failed) process.exit(1);
}
