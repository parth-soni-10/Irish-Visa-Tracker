#!/usr/bin/env node
/**
 * Fetch the monitoring Worker's persisted heartbeat rows and compare them with
 * the expected schedule. This is read-only; it deliberately does not dispatch
 * anything and does not use a GitHub token.
 *
 *   MONITOR_URL=https://... MONITOR_READ_SECRET=... node tools/dispatch-heartbeat.mjs --fetch
 *   node tools/dispatch-heartbeat.mjs --summary
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { writeJSONIfChanged } from './write-json.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'data');
const FILE = path.join(DATA, 'dispatch-heartbeat.json');
const EXPECTED = [
  { kind: 'dispatch', ref: 'scrape.yml', max_age_minutes: 50 * 60 },
  { kind: 'dispatch', ref: 'source-contract.yml', max_age_minutes: 26 * 60 },
  { kind: 'endpoint', ref: '/api/alerts/run', max_age_minutes: 75 },
];

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

export function summarize(heartbeat = readJson(FILE, { heartbeats: [] }), now = Date.now()) {
  const latest = new Map();
  for (const row of heartbeat.heartbeats || []) {
    const key = `${row.kind}:${row.ref}`;
    if (!latest.has(key)) latest.set(key, row);
  }
  const checks = EXPECTED.map((expected) => {
    const row = latest.get(`${expected.kind}:${expected.ref}`);
    if (!row) return { ...expected, status: 'missing' };
    const age = (now - Date.parse(row.at)) / 60000;
    return {
      ...expected,
      status: !Number.isFinite(age) ? 'invalid' : age > expected.max_age_minutes ? 'stale' : row.outcome === 'failed' ? 'failed' : 'ok',
      last_at: row.at,
      age_minutes: Number.isFinite(age) ? Math.round(age) : null,
    };
  });
  return {
    generated_at: new Date().toISOString(),
    heartbeat_at: heartbeat.checked_at || (heartbeat.heartbeats || [])[0]?.at || null,
    checks,
    ok: checks.every((check) => check.status === 'ok'),
  };
}

async function fetchHeartbeats() {
  const base = String(process.env.MONITOR_URL || '').replace(/\/+$/, '');
  const secret = process.env.MONITOR_READ_SECRET;
  if (!base || !secret) throw new Error('MONITOR_URL and MONITOR_READ_SECRET are required');
  const response = await fetch(`${base}/heartbeats`, {
    headers: { 'X-Monitor-Secret': secret },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`heartbeat endpoint HTTP ${response.status}`);
  const payload = await response.json();
  writeJSONIfChanged(FILE, payload);
  return payload;
}

async function main() {
  if (process.argv.includes('--fetch')) await fetchHeartbeats();
  const result = summarize();
  if (process.argv.includes('--json')) console.log(JSON.stringify(result, null, 2));
  else {
    for (const check of result.checks) console.log(`${check.status.padEnd(7)} ${check.kind}:${check.ref}${check.age_minutes != null ? ` (${check.age_minutes}m)` : ''}`);
    console.log(`Dispatch SLO: ${result.ok ? 'OK' : 'ATTENTION'} (${result.checks.filter((check) => check.status === 'ok').length}/${result.checks.length})`);
  }
  if (!result.ok) process.exitCode = 1;
}

if (path.resolve(process.argv[1] || '') === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`Dispatch heartbeat failed: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
