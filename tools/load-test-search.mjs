#!/usr/bin/env node
/**
 * Small load test for the public search endpoint.
 *
 *   LOAD_BASE_URL=https://irishvisaupdatetracker.pages.dev \
 *   LOAD_CONCURRENCY=10 LOAD_REQUESTS=100 node tools/load-test-search.mjs
 *
 * It uses one committed application number and a fixed body, so the test is
 * repeatable and does not contain a visitor's number. A p95 over 1500 ms or
 * more than 1% errors fails the run.
 */

import fs from 'node:fs';

const BASE = String(process.env.LOAD_BASE_URL || 'https://irishvisaupdatetracker.pages.dev')
  .replace(/\/+$/, '');
const CONCURRENCY = Math.max(1, Number(process.env.LOAD_CONCURRENCY) || 10);
const REQUESTS = Math.max(1, Number(process.env.LOAD_REQUESTS) || 50);
const P95_BUDGET_MS = Math.max(100, Number(process.env.LOAD_P95_MS) || 1500);

const preview = JSON.parse(fs.readFileSync(new URL('../data/search_preview.json', import.meta.url), 'utf8'));
const row = (preview.rows || []).find((entry) => Array.isArray(entry) && /^\d{6,}$/.test(String(entry[1])));
if (!row) {
  console.error('load-test: no numeric row in data/search_preview.json');
  process.exit(1);
}
const body = JSON.stringify({ query: String(row[1]), mode: 'hybrid', limit: 5 });

async function one() {
  const started = Date.now();
  try {
    const response = await fetch(`${BASE}/api/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body,
      signal: AbortSignal.timeout(15000),
    });
    await response.text();
    return { ok: response.ok, status: response.status, ms: Date.now() - started };
  } catch (error) {
    return { ok: false, status: 0, ms: Date.now() - started, error: error.message };
  }
}

const results = [];
for (let index = 0; index < REQUESTS; index += CONCURRENCY) {
  const batch = Array.from({ length: Math.min(CONCURRENCY, REQUESTS - index) }, () => one());
  results.push(...await Promise.all(batch));
}

const latencies = results.map((result) => result.ms).sort((a, b) => a - b);
const percentile = (p) => latencies[Math.min(latencies.length - 1, Math.floor((p / 100) * latencies.length))];
const errors = results.filter((result) => !result.ok);
const p95 = percentile(95);
const summary = {
  base: BASE,
  requests: results.length,
  concurrency: CONCURRENCY,
  errors: errors.length,
  p50_ms: percentile(50),
  p95_ms: p95,
  p99_ms: percentile(99),
  max_ms: latencies[latencies.length - 1],
};
console.log(JSON.stringify(summary));

if (errors.length / results.length > 0.01) {
  console.error(`load-test: error rate ${(errors.length / results.length * 100).toFixed(1)}% exceeds 1%`);
  process.exit(1);
}
if (p95 > P95_BUDGET_MS) {
  console.error(`load-test: p95 ${p95}ms exceeds ${P95_BUDGET_MS}ms`);
  process.exit(1);
}
