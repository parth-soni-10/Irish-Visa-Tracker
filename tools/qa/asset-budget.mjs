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

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export const ASSET_BUDGETS = Object.freeze([
  { dir: 'fonts', maxKiB: 260 },
  // 18 office/month cards plus 14 surface cards (one per major route, item
  // 171). Each PNG is ~100 KiB, so the directory sits near 3.3 MiB; 4 MiB
  // leaves room for a new office or month without hiding a real jump.
  { dir: 'assets/social', maxKiB: 4096 },
  // The six office pages inline 57 KiB of first-screen CSS and share a
  // 104 KiB deferred sheet. The sheet replaces the same bytes of inline CSS
  // on every office page, so the shared directory grows once while each
  // 100 KiB office page shrinks by about 104 KiB.
  { dir: 'styles', maxKiB: 900 },
  // The email alert form and shared freshness promise add about 6 KiB across
  // the raw scripts and the minified index bundle, the plain copy-link handler
  // adds about 2.5 KiB, and /data-study adds a tree-shaken Chart.js 4.6.4
  // bundle (183 KiB) plus its local renderer (about 10 KiB); 1120 keeps the
  // same guard tight around the new total.
  { dir: 'scripts', maxKiB: 1120 },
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
