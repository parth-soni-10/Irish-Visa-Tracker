#!/usr/bin/env node
/**
 * Build the product-metrics artifact from an exported conversion-events file.
 *
 *   node tools/data/product-metrics.mjs --input events.json --write
 *
 * The events file is a JSON array of rows with `event`, `source`, `device`,
 * `office`, `session_id` and `created_at`. It is produced by an operator with
 * D1 access, not committed with visitor rows. With no input the artifact says
 * `insufficient` rather than showing zeros as if they were measured.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { computeProductMetrics, weekOverWeek } from '../../functions/_lib/http/_product-metrics.js';
import { writeJSONIfChanged } from '../build/write-json.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'data', 'product-metrics.json');

const readJson = (file, fallback) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
};

export function buildProductMetrics({ input, previous } = {}) {
  const rows = input ? readJson(input, []) : [];
  const metrics = computeProductMetrics(Array.isArray(rows) ? rows : []);
  const prior = previous !== undefined ? previous : readJson(OUT, null);
  const week = prior && prior.metrics ? weekOverWeek(metrics, prior.metrics) : { rows: [], drops: [] };
  return {
    generated_at: '',
    status: metrics.status,
    window: {
      events: Array.isArray(rows) ? rows.length : 0,
      sessions: metrics.sessions,
    },
    metrics,
    week_over_week: week,
    note: 'Derived from privacy-light conversion events. No IP, cookie, email or free text.',
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const inputFlag = process.argv.indexOf('--input');
  const input = inputFlag >= 0 ? path.resolve(process.argv[inputFlag + 1]) : null;
  const payload = buildProductMetrics({ input });
  const previous = readJson(OUT, null);
  if (previous && previous.generated_at) payload.generated_at = previous.generated_at;
  if (payload.status === 'ok' || !previous) payload.generated_at = new Date().toISOString();
  if (process.argv.includes('--write')) {
    writeJSONIfChanged(OUT, payload);
  }
  console.log(
    `Product metrics: ${payload.status}, ${payload.window.sessions} session(s), ` +
    `${payload.week_over_week.drops.length} week-over-week drop(s).`
  );
}
