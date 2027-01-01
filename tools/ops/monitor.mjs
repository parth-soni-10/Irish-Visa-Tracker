/**
 * External uptime and per-office data-freshness check.
 *
 * Runs from GitHub Actions (outside Cloudflare), so it still detects a broken
 * Pages deployment when the Worker monitor itself cannot run. It is deliberately
 * dependency-free and read-only: GET /api/health plus the public freshness and
 * Stamp 1G files. Stamp 1G is a weekly source: carried-forward placeholders are
 * expected between updates, and the stream only fails once the last verified
 * read is older than the weekly cadence plus one day.
 *
 *   node tools/ops/monitor.mjs
 *   MONITOR_BASE_URL=http://127.0.0.1:8788 node tools/ops/monitor.mjs
 *
 * A failure exits 1 so the workflow run and its issue carry the report. Without a
 * webhook the failed workflow itself is the alert (GitHub notifies the
 * workflow's owner).
 */
import process from 'node:process';

import {
  reviewableKnownGaps,
  formatStaleOffice,
  formatStaleStream,
  formatStaleStamp1G,
  staleOffices,
  staleStreams,
  waitingOnPublication,
  stamp1gIsStale,
  stamp1gLastVerified,
  stamp1gMissingDays,
  STAMP_1G_ALERT_AFTER_DAYS
} from '../lib/dead-man.mjs';

const BASE_URL = String(process.env.MONITOR_BASE_URL || 'https://irishvisaupdatetracker.pages.dev').replace(/\/+$/, '');
const failures = [];
let waitingOffices = 0;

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

/** Reviewed source gaps, if the ledger is published. A missing or malformed
 *  ledger is treated as no ledger, which is stricter, never quieter. */
async function loadKnownGaps() {
  try {
    const { response, text } = await get('/data/known-gaps.json', 1);
    if (response.status !== 200) return new Set();
    const ledger = parseJson(text);
    const gaps = reviewableKnownGaps(ledger);
    if (gaps.size) console.log(`Reviewed known gaps: ${[...gaps].sort().join(', ')}`);
    return gaps;
  } catch {
    return new Set();
  }
}

async function loadIngestAttempts() {
  try {
    const { response, text } = await get('/data/ingest-attempts.json', 1);
    if (response.status !== 200) return null;
    const attempts = parseJson(text);
    return attempts && typeof attempts === 'object' ? attempts : null;
  } catch {
    return null;
  }
}

async function checkStamp1G() {
  try {
    const [knownGaps, attempts, payload] = await Promise.all([
      loadKnownGaps(),
      loadIngestAttempts(),
      get('/data/stamp_1g.json')
    ]);
    const { response, text } = payload;
    const rows = parseJson(text);
    if (response.status !== 200 || !Array.isArray(rows)) {
      failures.push(`stamp 1G: HTTP ${response.status}, stamp_1g.json is missing or not an array`);
      return false;
    }
    const last = stamp1gLastVerified(rows);
    const missing = stamp1gMissingDays(rows);
    const options = { knownGaps };
    // ISD updates the table weekly. Carried-forward rows between updates are
    // expected and must not fail the probe; alert only when the weekly cadence
    // plus one day of slack has passed without a verified read.
    if (stamp1gIsStale(rows, Date.now(), options)) {
      const attempt = attempts && attempts.streams ? attempts.streams['stamp-1g'] : null;
      failures.push(formatStaleStamp1G(rows, Date.now(), { attempt }));
      return false;
    }
    console.log(`PASS stamp 1G (last verified ${last || 'none'}, ${Number.isFinite(missing) ? missing : 'unknown'} day(s) since; weekly source, alert after ${STAMP_1G_ALERT_AFTER_DAYS})`);
    return true;
  } catch (error) {
    failures.push(`stamp 1G: ${String(error.message || error).slice(0, 300)}`);
    return false;
  }
}

async function checkFreshness() {
  try {
    const [attempts, payload] = await Promise.all([
      loadIngestAttempts(),
      get('/data/freshness.json')
    ]);
    const { response, text } = payload;
    const freshness = parseJson(text);
    const generatedAt = freshness && Date.parse(freshness.generated_at);
    if (response.status !== 200 || !freshness || !Array.isArray(freshness.offices) || !Number.isFinite(generatedAt)) {
      failures.push(`freshness: HTTP ${response.status}, missing generated_at/offices`);
      return;
    }
    const now = Date.now();
    const latest = attempts && attempts.offices ? attempts.offices : {};
    const waiting = waitingOnPublication(freshness, now, { attempts });
    for (const office of waiting) {
      const attempt = latest[`embassy-ingest:${office.slug}`] || null;
      console.log(`WAITING on official publication: ${formatStaleOffice(office, now, { attempt })}`);
    }
    const stale = staleOffices(freshness, now, { attempts });
    for (const office of stale) {
      const attempt = latest[`embassy-ingest:${office.slug}`] || null;
      failures.push(`freshness: ${formatStaleOffice(office, now, { attempt })}`);
    }
    if (stale.length) return;
    waitingOffices = waiting.length;
    console.log(
      `PASS freshness (${freshness.offices.length} offices within their cadence` +
      `${waiting.length ? `; ${waiting.length} readable source(s) waiting on official publication` : ''})`
    );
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
    // The raw 1G data check owns the Stamp 1G freshness contract. Always skip
    // the derived stream entry so a generated-status lag cannot fail the same
    // check twice or turn the monitor red after the raw data already passed.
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
await checkStamp1G();
await checkStreams({ skipStamp1G: true });

if (failures.length) {
  const message = [
    'Irish Visa Tracker external monitor FAILED',
    `Origin: ${BASE_URL}`,
    ...failures.map((failure) => `- ${failure}`)
  ].join('\n');
  console.error(message);
  console.log(`STATUS: FAIL (${failures.length} failure${failures.length === 1 ? '' : 's'})`);
  // The workflow run turns red and the notify job records it in an issue.
  process.exitCode = 1;
} else {
  console.log(waitingOffices
    ? `STATUS: PASS (${waitingOffices} readable source${waitingOffices === 1 ? '' : 's'} waiting on official publication)`
    : 'STATUS: PASS');
}
