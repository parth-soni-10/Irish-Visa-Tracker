#!/usr/bin/env node
/**
 * Asset byte budget.
 *
 * The JS budget covers scripts per route; this covers the shared bytes that
 * every page or most pages carry: fonts, social cards, CSS, the script
 * directory and the data directory. A jump here is a regression even when a
 * single page still passes Lighthouse.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const ASSET_BUDGETS = Object.freeze([
  { dir: 'fonts', maxKiB: 260 },
  { dir: 'assets/social', maxKiB: 2560 },
  { dir: 'styles', maxKiB: 750 },
  { dir: 'scripts', maxKiB: 900 },
  { dir: 'data', maxKiB: 32768 },
]);

function dirBytes(dir) {
  if (!fs.existsSync(dir)) return 0;
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) total += dirBytes(file);
    else total += fs.statSync(file).size;
  }
  return total;
}

export function checkAssetBudget(distDir = path.join(ROOT, '.pages-dist')) {
  return ASSET_BUDGETS.map(({ dir, maxKiB }) => {
    const bytes = dirBytes(path.join(distDir, dir));
    return { dir, bytes, maxKiB, ok: bytes <= maxKiB * 1024 };
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let failed = 0;
  for (const row of checkAssetBudget()) {
    const label = `${row.dir} ${(row.bytes / 1024).toFixed(0)} KiB / ${row.maxKiB} KiB`;
    if (row.ok) console.log(`ok   ${label}`);
    else {
      failed += 1;
      console.error(`over ${label}`);
    }
  }
  if (failed) process.exit(1);
}
