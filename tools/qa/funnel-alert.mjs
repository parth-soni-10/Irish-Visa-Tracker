#!/usr/bin/env node
/**
 * Fail when a watched conversion event dropped 25% week over week.
 *
 * Reads `data/product-metrics.json`, which is only written from a real event
 * export. An `insufficient` artifact is a skip, not a pass: the monitor says so
 * instead of treating an unmeasured week as healthy.
 *
 *   node tools/qa/funnel-alert.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FILE = path.join(ROOT, 'data', 'product-metrics.json');

export function evaluateFunnel(data) {
  const drops = (data && data.week_over_week && data.week_over_week.drops) || [];
  return {
    status: data && data.status === 'ok' ? (drops.length ? 'drop' : 'ok') : 'insufficient',
    drops,
    generated_at: (data && data.generated_at) || null,
  };
}

export function checkFunnel() {
  let data;
  try {
    data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch {
    return { status: 'missing', drops: [] };
  }
  return evaluateFunnel(data);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const report = checkFunnel();
  if (report.status === 'drop') {
    for (const row of report.drops) {
      console.error(`funnel drop: ${row.event} ${row.previous} -> ${row.current} (${row.change_pct}%)`);
    }
    process.exit(1);
  }
  if (report.status === 'insufficient' || report.status === 'missing') {
    console.log(`Funnel check skipped: ${report.status}; export conversion events to measure it.`);
    process.exit(0);
  }
  console.log('Funnel check: no watched event dropped 25% week over week.');
}
