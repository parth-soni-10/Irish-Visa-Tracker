#!/usr/bin/env node
/**
 * Preflight for activating the monitoring safety net.
 *
 * It reads only local files and the names of environment variables. It never
 * prints a secret value and never deploys, dispatches or calls Cloudflare.
 *
 *   node tools/activation-preflight.mjs
 *   node tools/activation-preflight.mjs --json
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'data');

function readJson(relative, fallback) {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, relative), 'utf8'));
  } catch {
    return fallback;
  }
}

function envPresent(name) {
  return Boolean(String(process.env[name] || '').trim());
}

export function preflight() {
  const checks = [];
  const add = (id, status, message, detail = {}) => checks.push({ id, status, message, ...detail });

  const contracts = readJson('data/source-contracts.json', { offices: {} });
  const accepted = Object.entries(contracts.offices || {})
    .filter(([, entry]) => entry && entry.sha256 && entry.rows)
    .map(([slug]) => slug);
  if (accepted.length === 6) add('contract-baseline', 'pass', 'all six office contracts have accepted hashes and row counts');
  else add('contract-baseline', 'block', `${accepted.length}/6 office contracts are accepted`, { accepted });

  const index = readJson('data/source-artifacts/index.json', { artifacts: [] });
  if ((index.artifacts || []).length > 0) add('archive', 'pass', `${index.artifacts.length} retained artifact(s)`);
  else add('archive', 'block', 'raw archive is empty; the first real ingest has not completed');

  const manifest = readJson('data/data_manifest.json', { offices: [] });
  const dublin = (manifest.offices || []).find((office) => office.slug === 'dublin');
  if (dublin && dublin.status === 'official') add('dublin', 'pass', 'Dublin has an official snapshot');
  else add('dublin', 'block', `Dublin is ${dublin ? dublin.status : 'missing'}${dublin && dublin.note ? `: ${dublin.note}` : ''}`);

  const streams = readJson('data/stream-freshness.json', { streams: [] });
  const stale = (streams.streams || []).filter((stream) => stream.status === 'stale' || stream.status === 'failed');
  if (!stale.length) add('streams', 'pass', 'all stream freshness contracts are current');
  else add('streams', 'warn', `${stale.length} stream(s) stale/failed`, { streams: stale.map((stream) => stream.id) });

  const wrangler = fs.readFileSync(path.join(ROOT, 'monitoring/wrangler.toml'), 'utf8');
  const cronCount = (wrangler.match(/^\s*"[^"]+"\s*,?\s*(?:#.*)?$/gm) || []).length;
  if (cronCount <= 5) add('cron-limit', 'pass', `${cronCount} cron trigger(s) fit the Workers Free limit`);
  else add('cron-limit', 'block', `${cronCount} cron triggers exceed the Workers Free limit of 5; use Workers Paid or split the Worker`);
  if (/logpush\s*=\s*true/.test(wrangler)) add('logpush', 'warn', 'logpush=true requires Workers Paid; Workers Logs still works without it');
  if (/\[\[d1_databases\]\]/.test(wrangler)) add('monitor-db', 'pass', 'monitoring Worker has a D1 binding for dispatch heartbeats');
  else add('monitor-db', 'block', 'monitoring Worker has no D1 binding; heartbeats cannot persist');

  for (const [name, id] of [
    ['GITHUB_DISPATCH_TOKEN', 'github-dispatch'],
    ['ALERT_WEBHOOK_URL', 'alert-webhook'],
    ['MONITOR_READ_SECRET', 'monitor-read-secret'],
  ]) {
    add(id, envPresent(name) ? 'pass' : 'block', `${name} is ${envPresent(name) ? 'present' : 'not present in this shell'}; verify it in Cloudflare/GitHub, not here`);
  }
  const cronSecretPresent = envPresent('ALERTS_CRON_SECRET') || envPresent('SCRAPER_CRON_SECRET');
  add('cron-secret', cronSecretPresent ? 'pass' : 'block', `ALERTS_CRON_SECRET (or SCRAPER_CRON_SECRET) is ${cronSecretPresent ? 'present' : 'not present in this shell'}; verify it in Cloudflare/GitHub, not here`);

  const heartbeats = readJson('data/dispatch-heartbeat.json', null);
  if (heartbeats && heartbeats.heartbeats && heartbeats.heartbeats.length) {
    add('dispatch-heartbeat', 'pass', `${heartbeats.heartbeats.length} heartbeat row(s) captured`);
  } else {
    add('dispatch-heartbeat', 'block', 'no dispatch heartbeat evidence yet; deploy the Worker and capture GET /heartbeats');
  }

  const anomalies = readJson('data/anomalies.json', { counts: {} });
  add('anomaly-layer', 'pass', `anomaly review layer has ${anomalies.counts?.total || 0} candidate(s)`);
  const ocr = readJson('data/ocr-review.json', { counts: {} });
  add('ocr-queue', ocr.counts?.pending ? 'warn' : 'pass', `${ocr.counts?.pending || 0} OCR capture(s) awaiting review`);

  const blockers = checks.filter((check) => check.status === 'block');
  const warnings = checks.filter((check) => check.status === 'warn');
  return { generated_at: new Date().toISOString(), ready: blockers.length === 0, checks, blockers: blockers.length, warnings: warnings.length };
}

function main() {
  const result = preflight();
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    for (const check of result.checks) {
      console.log(`${check.status.toUpperCase().padEnd(5)} ${check.id}: ${check.message}`);
    }
    console.log(`\\nActivation ${result.ready ? 'READY' : 'BLOCKED'}: ${result.blockers} blocker(s), ${result.warnings} warning(s).`);
  }
  if (!result.ready) process.exitCode = 1;
}

if (path.resolve(process.argv[1] || '') === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`Activation preflight failed: ${error.stack || error.message}`);
    process.exitCode = 1;
  }
}
