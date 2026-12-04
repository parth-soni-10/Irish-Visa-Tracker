/**
 * External uptime and per-office data-freshness check.
 *
 * Runs from GitHub Actions (outside Cloudflare), so it still detects a broken
 * Pages deployment when the Worker monitor itself cannot run. It is deliberately
 * dependency-free and read-only: GET /api/health plus the public freshness and
 * Stamp 1G files. A completed day without a verified 1G row fails immediately;
 * carried-forward placeholders are never accepted and a later day's success
 * does not hide an earlier carried day.
 *
 *   node tools/monitor.mjs
 *   MONITOR_BASE_URL=http://127.0.0.1:8788 node tools/monitor.mjs
 *
 * A failure sends ALERT_WEBHOOK_URL when configured and exits 1. Without a
 * webhook the failed workflow itself is the alert (GitHub notifies the
 * workflow's owner).
 */
import process from 'node:process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { sendAlert } from './alert-webhook.mjs';
import {
  formatStaleOffice,
  formatStaleStream,
  formatMissingCompletedDay,
  formatStaleStamp1G,
  stamp1gMissingCompletedDays,
  staleOffices,
  staleStreams,
  stamp1gIsStale,
  stamp1gLastVerified,
  stamp1gMissingDays
} from './dead-man.mjs';

const BASE_URL = String(process.env.MONITOR_BASE_URL || 'https://irishvisaupdatetracker.pages.dev').replace(/\/+$/, '');

// A reviewed source gap is a day that was actually checked and genuinely had no
// observation. Only those exact dates are excused, only while unexpired; any
// other carried or missing day still fails the check.
function reviewedSourceGaps(stream, today = new Date().toISOString().slice(0, 10)) {
  try {
    const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'known-gaps.json');
    const ledger = JSON.parse(fs.readFileSync(file, 'utf8'));
    return (ledger.gaps || [])
      .filter((gap) => gap && gap.stream === stream)
      .filter((gap) => !gap.expires || String(gap.expires).slice(0, 10) >= today)
      .map((gap) => String(gap.date || '').slice(0, 10))
      .filter(Boolean);
  } catch {
    return [];
  }
}

const STAMP_1G_REVIEWED_GAPS = reviewedSourceGaps('stamp-1g');
const failures = [];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function get(path, attempts = 3) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const response = await fetch(BASE_URL + path, {
        headers: { Accept: 'application/json', 'User-Agent': 'Irish-Visa-Tracker-Uptime/1.0' },
        cache: 'no-store',
        signal: AbortSignal.timeout(15000)
      });
      return { response, text: await response.text() };
    } catch (error) {
      lastError = error;
      if (attempt < attempts) await sleep(2000);
    }
  }
  throw lastError || new Error('request failed');
}

function parseJson(text) {
  try { return JSON.parse(text); } catch { return null; }
}

async function checkHealth() {
  try {
    const { response, text } = await get('/api/health');
    const health = parseJson(text);
    const services = health && health.services ? health.services : {};
    const healthy = response.status === 200
      && health
      && health.status === 'healthy'
      && services.database === 'healthy'
      && services.storage === 'healthy';
    if (!healthy) {
      failures.push(`health: HTTP ${response.status}, status=${health && health.status ? health.status : 'unknown'}, database=${services.database || 'unknown'}, storage=${services.storage || 'unknown'}`);
      return null;
    }
    console.log(`PASS health (HTTP ${response.status}, commit ${health.commit || 'unknown'})`);
    return health;
  } catch (error) {
    failures.push(`health: ${String(error.message || error).slice(0, 300)}`);
    return null;
  }
}

async function checkStamp1G() {
  try {
    const { response, text } = await get('/data/stamp_1g.json');
    const rows = parseJson(text);
    if (response.status !== 200 || !Array.isArray(rows)) {
      failures.push(`stamp 1G: HTTP ${response.status}, stamp_1g.json is missing or not an array`);
      return false;
    }
    const last = stamp1gLastVerified(rows);
    const missing = stamp1gMissingDays(rows);
    // A completed day with no verified observation is the day-level alert.
    // The workflow records a blocked final attempt as skipped, so waiting for
    // the second missing day would hide the first whole day without data.
    // Carried days stay listed until a real observation for that date exists;
    // a later day's success must not hide the earlier gap.
    if (stamp1gMissingCompletedDays(rows, Date.now(), STAMP_1G_REVIEWED_GAPS).length) {
      failures.push(formatMissingCompletedDay(rows, Date.now(), STAMP_1G_REVIEWED_GAPS));
      return false;
    }
    if (stamp1gIsStale(rows)) {
      failures.push(formatStaleStamp1G(rows));
      return false;
    }
    console.log(`PASS stamp 1G (last verified ${last || 'none'}, ${Number.isFinite(missing) ? missing : 'unknown'} missing day(s); alert at one completed day)`);
    return true;
  } catch (error) {
    failures.push(`stamp 1G: ${String(error.message || error).slice(0, 300)}`);
    return false;
  }
}

async function checkFreshness() {
  try {
    const { response, text } = await get('/data/freshness.json');
    const freshness = parseJson(text);
    const generatedAt = freshness && Date.parse(freshness.generated_at);
    if (response.status !== 200 || !freshness || !Array.isArray(freshness.offices) || !Number.isFinite(generatedAt)) {
      failures.push(`freshness: HTTP ${response.status}, missing generated_at/offices`);
      return;
    }
    const stale = staleOffices(freshness);
    for (const office of stale) failures.push(`freshness: ${formatStaleOffice(office)}`);
    if (stale.length) return;
    console.log(`PASS freshness (${freshness.offices.length} offices within their cadence)`);
  } catch (error) {
    failures.push(`freshness: ${String(error.message || error).slice(0, 300)}`);
  }
}

async function checkStreams({ skipStamp1G = false } = {}) {
  try {
    const { response, text } = await get('/data/stream-freshness.json');
    const freshness = parseJson(text);
    const generatedAt = freshness && Date.parse(freshness.generated_at);
    if (response.status !== 200 || !freshness || !Array.isArray(freshness.streams) || !Number.isFinite(generatedAt)) {
      failures.push(`streams: HTTP ${response.status}, missing generated_at/streams`);
      return;
    }
    // The raw 1G data check owns a missing-day failure. Filter the same 1G
    // stream entry after that check fails so one gap is not alerted twice; if
    // the raw data is current, the stream still reports a stopped workflow.
    const skipped = skipStamp1G
      ? freshness.streams.filter((stream) => stream && stream.id === 'stamp-1g').length
      : 0;
    const stale = staleStreams(freshness, Date.now(), {
      skipIds: skipStamp1G ? ['stamp-1g'] : [],
    });
    for (const stream of stale) failures.push(`streams: ${formatStaleStream(stream)}`);
    if (stale.length) return;
    console.log(
      `PASS streams (${freshness.streams.length - skipped} streams current` +
      `${skipped ? '; Stamp 1G checked from raw data' : ''})`
    );
  } catch (error) {
    failures.push(`streams: ${String(error.message || error).slice(0, 300)}`);
  }
}

await checkHealth();
await checkFreshness();
const stamp1gOk = await checkStamp1G();
await checkStreams({ skipStamp1G: !stamp1gOk });

if (failures.length) {
  const message = [
    'Irish Visa Tracker external monitor FAILED',
    `Origin: ${BASE_URL}`,
    ...failures.map((failure) => `- ${failure}`)
  ].join('\n');
  console.error(message);
  if (process.env.ALERT_WEBHOOK_URL) {
    try {
      await sendAlert(process.env.ALERT_WEBHOOK_URL, message);
    } catch (error) {
      console.error(`Alert webhook failed: ${String(error.message || error).slice(0, 300)}`);
    }
  } else {
    console.error('ALERT_WEBHOOK_URL is not configured; relying on the failed workflow notification.');
  }
  process.exitCode = 1;
} else {
  console.log('External monitor passed.');
}
