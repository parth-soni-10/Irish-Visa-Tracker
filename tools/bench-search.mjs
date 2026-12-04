#!/usr/bin/env node
/**
 * Local measurement of the search hot path.
 *
 * This is not a production latency claim: it runs the real handler and the real
 * committed index against the filesystem, so it isolates JavaScript work from
 * edge/network latency. Run it before and after a search change, and confirm the
 * production p95 with a client-side measurement after a deploy.
 *
 *   node tools/bench-search.mjs
 *   node tools/bench-search.mjs --iterations=200 --json
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { __searchInternals, onRequestPost } from '../functions/api/search.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ITERATIONS = Math.max(10, Math.min(1000, Number((process.argv.find((arg) => arg.startsWith('--iterations=')) || '').split('=')[1]) || 60));

const env = {
  ASSETS: {
    async fetch(request) {
      const url = new URL(request.url);
      const file = path.join(ROOT, decodeURIComponent(url.pathname));
      if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        return new Response('not found', { status: 404 });
      }
      return new Response(fs.readFileSync(file), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
  },
};

const QUERIES = [
  { query: 'approved' },
  { query: 'refused' },
  { query: 'beijing' },
  { query: 'new delhi' },
  { office: 'new-delhi', limit: 20 },
  { office: 'abu-dhabi', limit: 20 },
  { query: '2026', decision: 'Approved' },
];

function context(body) {
  return {
    request: new Request('https://bench.local/api/search', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
    env,
    waitUntil() {},
  };
}

function percentile(values, percent) {
  const sorted = [...values].sort((a, b) => a - b);
  if (!sorted.length) return null;
  const rank = Math.ceil((percent / 100) * sorted.length) - 1;
  return sorted[Math.max(0, Math.min(sorted.length - 1, rank))];
}

function summarize(samples) {
  return {
    samples: samples.length,
    p50Ms: Number(percentile(samples, 50).toFixed(1)),
    p95Ms: Number(percentile(samples, 95).toFixed(1)),
    maxMs: Number(Math.max(...samples).toFixed(1)),
  };
}

async function main() {
  __searchInternals.resetCache();
  const coldStarted = performance.now();
  await onRequestPost(context({ office: 'new-delhi', limit: 20 }));
  const coldMs = performance.now() - coldStarted;

  const samples = [];
  for (let index = 0; index < ITERATIONS; index += 1) {
    const started = performance.now();
    const response = await onRequestPost(context(QUERIES[index % QUERIES.length]));
    if (response.status !== 200) throw new Error(`search returned ${response.status}`);
    await response.text();
    samples.push(performance.now() - started);
  }

  const result = { coldMs: Number(coldMs.toFixed(1)), warm: summarize(samples) };
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`Search cold start: ${result.coldMs} ms`);
    console.log(`Search warm: p50 ${result.warm.p50Ms} ms, p95 ${result.warm.p95Ms} ms, max ${result.warm.maxMs} ms over ${result.warm.samples} requests`);
    console.log('Local filesystem only; production p95 must still be measured against production.');
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
