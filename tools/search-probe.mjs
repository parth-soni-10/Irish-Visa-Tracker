#!/usr/bin/env node
/**
 * Uptime probe for the public search endpoint.
 *
 * The monitor already checks that the HTML and data files serve. This checks
 * the path a reader actually depends on: POST /api/search with a real
 * application number from the committed preview, asserting that the endpoint
 * answers and returns at least one row within the monitor's tolerance.
 *
 *   MONITOR_BASE_URL=https://irishvisaupdatetracker.pages.dev node tools/search-probe.mjs
 */

import fs from 'node:fs';

const BASE = String(process.env.MONITOR_BASE_URL || 'https://irishvisaupdatetracker.pages.dev')
  .replace(/\/+$/, '');
const TIMEOUT_MS = 15000;

const preview = JSON.parse(
  fs.readFileSync(new URL('../data/search_preview.json', import.meta.url), 'utf8'),
);
const row = (preview.rows || []).find(
  (entry) => Array.isArray(entry) && /^\d{6,}$/.test(String(entry[1])),
);
if (!row) {
  console.error('search-probe: no usable application number in data/search_preview.json');
  process.exit(1);
}

const number = String(row[1]);
const started = Date.now();
let response;
try {
  response = await fetch(`${BASE}/api/search`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ query: number, mode: 'hybrid', limit: 5 }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
} catch (error) {
  console.error(`search-probe: request failed: ${error.message}`);
  process.exit(1);
}

const elapsed = Date.now() - started;
const text = await response.text();
let body = null;
try {
  body = JSON.parse(text);
} catch {
  body = null;
}
const results = body && Array.isArray(body.results) ? body.results : [];
const ok = response.ok && results.length > 0;

console.log(JSON.stringify({
  ok,
  status: response.status,
  elapsed_ms: elapsed,
  number,
  results: results.length,
}));

if (!ok) {
  console.error(`search-probe: HTTP ${response.status}, ${results.length} result(s)`);
  process.exit(1);
}
