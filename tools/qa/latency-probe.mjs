#!/usr/bin/env node
/**
 * Cross-region latency probe for /api/search.
 *
 * Cloudflare routes each request to the nearest colo and returns that colo in
 * the CF-Ray suffix, so this records the observed region with the timing
 * instead of pretending a single machine measured the world. Run it from more
 * than one network (or a matrix of runners) and merge the files to compare
 * regions.
 *
 *   node tools/qa/latency-probe.mjs --samples 20
 *   node tools/qa/latency-probe.mjs --samples 60 --write
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeJSONIfChanged } from '../build/write-json.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'data', 'latency-probe.json');
const DEFAULT_BASE = 'https://irishvisaupdatetracker.pages.dev';

const readJson = (file, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
};

function percentile(values, quantile) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((quantile / 100) * sorted.length))];
}

function coloOf(response) {
  const ray = response.headers.get('CF-Ray') || '';
  const match = ray.match(/-([A-Z]{3})$/);
  return match ? match[1] : 'unknown';
}

function sampleNumbers(count) {
  const index = readJson(path.join(ROOT, 'data', 'search_index.json'), { rows: [] });
  const seen = new Set();
  const numbers = [];
  for (const row of index.rows || []) {
    if (!Array.isArray(row)) continue;
    const number = String(row[1] || '');
    if (!/^\d{6,}$/.test(number) || seen.has(number)) continue;
    seen.add(number);
    numbers.push(number);
    if (numbers.length >= count) break;
  }
  return numbers;
}

export async function probeSearch(options = {}) {
  const baseUrl = String(options.baseUrl || DEFAULT_BASE).replace(/\/+$/, '');
  const samples = Math.max(1, Math.min(500, Number(options.samples) || 20));
  const fetchImpl = options.fetchImpl || fetch;
  const numbers = options.numbers || sampleNumbers(samples);
  const timeoutMs = options.timeoutMs || 15000;
  const results = [];

  for (let index = 0; index < samples; index += 1) {
    const number = numbers[index % Math.max(1, numbers.length)] || String(12345678 + index);
    const started = Date.now();
    try {
      const response = await fetchImpl(`${baseUrl}/api/search`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ query: number, mode: 'hybrid', limit: 5 }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      await response.text();
      results.push({
        ok: response.ok,
        status: response.status,
        ms: Date.now() - started,
        colo: coloOf(response),
        cache: response.headers.get('X-Search-Cache') || null,
      });
    } catch (error) {
      results.push({ ok: false, status: 0, ms: Date.now() - started, colo: 'unknown', error: error.message });
    }
  }

  const summarise = (rows) => {
    const ms = rows.map((row) => row.ms);
    return {
      samples: rows.length,
      errors: rows.filter((row) => !row.ok).length,
      p50: percentile(ms, 50),
      p95: percentile(ms, 95),
      p99: percentile(ms, 99),
      max: ms.length ? Math.max(...ms) : null,
    };
  };

  const byColo = {};
  for (const row of results) {
    if (!byColo[row.colo]) byColo[row.colo] = [];
    byColo[row.colo].push(row);
  }
  return {
    base_url: baseUrl,
    generated_at: '',
    overall: summarise(results),
    by_colo: Object.fromEntries(Object.entries(byColo).map(([colo, rows]) => [colo, summarise(rows)])),
    samples: results,
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const flag = process.argv.indexOf('--samples');
  const baseFlag = process.argv.indexOf('--base');
  probeSearch({
    samples: flag >= 0 ? Number(process.argv[flag + 1]) : 20,
    baseUrl: baseFlag >= 0 ? process.argv[baseFlag + 1] : undefined,
  }).then((report) => {
    report.generated_at = new Date().toISOString();
    if (process.argv.includes('--write')) {
      writeJSONIfChanged(OUT, report);
    }
    const { overall } = report;
    console.log(
      `Search latency: ${overall.samples} sample(s), p50 ${overall.p50} ms, ` +
      `p95 ${overall.p95} ms, p99 ${overall.p99} ms, ${overall.errors} error(s).`
    );
    for (const [colo, stats] of Object.entries(report.by_colo)) {
      console.log(`  ${colo}: ${stats.samples} sample(s), p95 ${stats.p95} ms`);
    }
    if (overall.errors === overall.samples) process.exit(1);
  }).catch((error) => {
    console.error('Latency probe failed:', error);
    process.exit(1);
  });
}
