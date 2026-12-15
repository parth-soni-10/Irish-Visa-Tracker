#!/usr/bin/env node
/**
 * Cost guard.
 *
 * Compares a usage export with `data/cost-budget.json` and fails when a budget
 * is over, warns when it is at 80%. With no usage export it reports
 * `insufficient` and exits 0: an unmeasured month is not a cheap month.
 *
 *   node tools/ops/cost-guard.mjs
 *   node tools/ops/cost-guard.mjs --usage usage.json
 *
 * Usage file shape: `{ "pages_builds_per_month": 120, ... }`.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const readJson = (file, fallback) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
};

export function evaluateCost(budget, usage) {
  if (!budget || !budget.limits) return { status: 'missing-budget', rows: [] };
  if (!usage) return { status: 'insufficient', rows: [] };
  const warnAt = Number(budget.warn_at) || 0.8;
  const rows = Object.entries(budget.limits).map(([metric, limit]) => {
    const used = Number(usage[metric]);
    if (!Number.isFinite(used) || !Number.isFinite(Number(limit)) || Number(limit) <= 0) {
      return { metric, used: null, limit: Number(limit), ratio: null, state: 'unmeasured' };
    }
    const ratio = used / Number(limit);
    return {
      metric,
      used,
      limit: Number(limit),
      ratio: Math.round(ratio * 1000) / 10,
      state: ratio > 1 ? 'over' : ratio >= warnAt ? 'warn' : 'ok',
    };
  });
  return {
    status: rows.some((row) => row.state === 'over') ? 'over'
      : rows.some((row) => row.state === 'warn') ? 'warn' : 'ok',
    rows,
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const flag = process.argv.indexOf('--usage');
  const usageFile = flag >= 0 ? path.resolve(process.argv[flag + 1]) : path.join(ROOT, 'data', 'cost-usage.json');
  const budget = readJson(path.join(ROOT, 'data', 'cost-budget.json'), null);
  const usage = readJson(usageFile, null);
  const report = evaluateCost(budget, usage);
  for (const row of report.rows) {
    console.log(`${row.state.toUpperCase().padEnd(7)} ${row.metric}: ${row.used == null ? 'unmeasured' : row.used} / ${row.limit}` +
      (row.ratio == null ? '' : ` (${row.ratio}%)`));
  }
  if (report.status === 'over') process.exit(1);
  if (report.status === 'insufficient') console.log('Cost guard skipped: no usage export for this period.');
}
