#!/usr/bin/env node
/**
 * Shared reliability state for every data stream.
 *
 * The six embassy offices already have freshness.json and a cadence-aware
 * dead-man. Stamp 1G, employment permits and community timelines do not. This
 * module adds one model for those streams, plus an append-only attempt ledger
 * and a small SLO summary so a stopped workflow is distinguishable from a
 * source that was read successfully but had no new file.
 *
 * It writes only derived JSON:
 *
 *   data/stream-freshness.json   current state, one record per stream
 *   data/ingest-ledger.json      bounded append-only attempt history
 *   data/ingest-attempts.json    latest attempt per stream/office
 *
 *   node tools/data/reliability.mjs --write
 *   node tools/data/record-attempt.mjs --stream stamp-1g --outcome success
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { writeJSONIfChanged } from '../build/write-json.mjs';
import { reviewableKnownGaps, stamp1gIsStale, STAMP_1G_CADENCE_DAYS } from '../lib/dead-man.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
const DAY_MS = 86400000;
export const LEDGER_LIMIT = 1000;

export const STREAMS = [
  {
    id: 'stamp-1g',
    name: 'Stamp 1G processing dates',
    data_file: 'stamp_1g.json',
    // ISD updates the table weekly, normally on Monday. The scraper still runs
    // seven times a day to catch an off-cycle change, but the stream is not
    // expected to produce a new verified observation every day.
    cadence_days: STAMP_1G_CADENCE_DAYS,
    expected_runs_per_day: 7,
    source: 'irishimmigration.ie',
    workflow: 'track_1g.yml',
    runbook: 'docs/runbooks/stamp-1g.md',
    kind: 'stamp',
  },
  {
    id: 'work-permits',
    name: 'Employment permit processing dates',
    data_file: 'work_permits.json',
    cadence_days: 1,
    expected_runs_per_day: 4,
    source: 'enterprise.gov.ie',
    workflow: 'track_permits.yml',
    runbook: 'docs/runbooks/work-permits.md',
    kind: 'stamp',
  },
  {
    id: 'source-contract',
    name: 'Source contract probe',
    data_file: 'source-contracts.json',
    meta_file: 'source-contract-status.json',
    cadence_days: 1,
    expected_runs_per_day: 1,
    source: 'official office pages',
    workflow: 'source-health.yml',
    runbook: 'docs/runbooks/source-contracts.md',
    kind: 'sync',
  },
];

const SUCCESS = new Set(['success', 'ok', 'official', 'no_new_report']);
const FAILURE = new Set([
  'failure',
  'error',
  'source_unavailable',
  'shape_rejected',
  'monotonic_rejection',
  'ocr_quarantine',
  'dispatch_failed',
]);

function readJson(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  writeJSONIfChanged(file, value);
}

function isoNow(now = new Date()) {
  return new Date(now).toISOString();
}

function datePart(value) {
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(String(value || ''));
  return match ? match[1] : '';
}

function stampDate(value) {
  const text = String(value || '');
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return `${text}T00:00:00.000Z`;
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

function maxIso(values) {
  let best = null;
  for (const value of values) {
    const normalized = stampDate(value);
    if (normalized && (!best || normalized > best)) best = normalized;
  }
  return best;
}

function ageDays(value, now = Date.now()) {
  const parsed = Date.parse(value || '');
  if (!Number.isFinite(parsed)) return null;
  return Math.max(0, Math.round((now - parsed) / DAY_MS));
}

function nextDueAt(lastSuccessAt, cadenceDays) {
  const parsed = Date.parse(lastSuccessAt || '');
  if (!Number.isFinite(parsed)) return '';
  const next = new Date(parsed + Math.max(1, Number(cadenceDays) || 1) * DAY_MS);
  return next.toISOString();
}

function readRows(dataDir, stream) {
  const file = path.join(dataDir, stream.data_file);
  const payload = readJson(file, []);
  if (Array.isArray(payload)) return payload;
  if (payload && Array.isArray(payload.rows)) return payload.rows;
  return [];
}

function latestStampRows(rows) {
  const first = new Map();
  const all = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || row.carried_forward) continue;
    const date = datePart(row.run_date);
    if (!date) continue;
    const time = /^\d{2}:\d{2}:\d{2}$/.test(String(row.run_time || ''))
      ? String(row.run_time)
      : '00:00:00';
    const observed = `${date}T${time}.000Z`;
    all.push({ observed, row });
    const category = String(row.category || '1G');
    const key = `${date}|${category}`;
    if (!first.has(key)) first.set(key, { observed, row });
  }
  return all.sort((a, b) => b.observed.localeCompare(a.observed));
}

function latestTimelineSuccess(rows, meta) {
  if (meta && meta.outcome && meta.outcome !== 'success') {
    return stampDate(meta.last_success_at);
  }
  const generated = stampDate(meta && (meta.generated_at || meta.last_success_at));
  const submitted = maxIso(rows.map((row) => row && (row.submitted_at || row.decided)));
  return generated || submitted || null;
}

function dataSuccess(stream, { rows, meta }) {
  if (stream.kind === 'stamp') {
    const entries = latestStampRows(rows);
    // A later row from another stamp category does not prove the 1G source
    // was read. Use only a verified 1G row for this stream's data timestamp.
    const entry = stream.id === 'stamp-1g'
      ? entries.find(({ row }) => String(row.category || '1G') === '1G'
        && /^\d{4}-\d{2}-\d{2}$/.test(String(row.processing_date || '')))
      : entries[0];
    return entry?.observed || null;
  }
  if (stream.kind === 'sync') {
    return latestTimelineSuccess(rows, meta);
  }
  return null;
}

export function loadIndex(dataDir = DATA) {
  const ledger = readJson(path.join(dataDir, 'ingest-ledger.json'), { attempts: [] });
  const latest = readJson(path.join(dataDir, 'ingest-attempts.json'), { streams: {}, offices: {}, dispatch: {} });
  return {
    ledger: {
      generated_at: ledger.generated_at || null,
      attempts: Array.isArray(ledger.attempts) ? ledger.attempts : [],
    },
    latest: {
      streams: latest.streams && typeof latest.streams === 'object' ? latest.streams : {},
      offices: latest.offices && typeof latest.offices === 'object' ? latest.offices : {},
      dispatch: latest.dispatch && typeof latest.dispatch === 'object' && latest.dispatch.attempted_at
        ? latest.dispatch
        : null,
    },
  };
}

function normalizeAttempt(input, now = new Date()) {
  const attemptedAt = stampDate(input.attempted_at) || isoNow(now);
  const outcome = String(input.outcome || 'unknown').trim().toLowerCase();
  return {
    id: String(input.id || crypto.randomUUID()),
    stream: String(input.stream || 'unknown'),
    office: input.office ? String(input.office) : null,
    attempted_at: attemptedAt,
    source_url: input.source_url ? String(input.source_url) : null,
    artifact_sha256: input.artifact_sha256 ? String(input.artifact_sha256) : null,
    parser_version: input.parser_version ? String(input.parser_version) : null,
    outcome,
    reason: input.reason ? String(input.reason).slice(0, 1000) : null,
    actor: input.actor ? String(input.actor).slice(0, 200) : null,
    run_url: input.run_url ? String(input.run_url).slice(0, 500) : null,
    report_date: input.report_date ? String(input.report_date).slice(0, 10) : null,
    details: input.details && typeof input.details === 'object' ? input.details : null,
  };
}

export function appendIngestAttempt(input, options = {}) {
  const dataDir = options.dataDir || DATA;
  const now = options.now ? new Date(options.now) : new Date();
  const attempt = normalizeAttempt(input, now);
  const state = loadIndex(dataDir);
  state.ledger.attempts.push(attempt);
  state.ledger.attempts = state.ledger.attempts.slice(-LEDGER_LIMIT);
  state.ledger.generated_at = isoNow(now);

  const key = attempt.office ? `${attempt.stream}:${attempt.office}` : attempt.stream;
  const map = attempt.office ? state.latest.offices : state.latest.streams;
  const previous = map[key];
  if (!previous || String(previous.attempted_at) <= attempt.attempted_at) {
    map[key] = attempt;
  }
  if (attempt.stream === 'dispatch') {
    state.latest.dispatch = attempt;
  }

  writeJson(path.join(dataDir, 'ingest-ledger.json'), {
    generated_at: state.ledger.generated_at,
    attempts: state.ledger.attempts,
  });
  writeJson(path.join(dataDir, 'ingest-attempts.json'), state.latest);
  return attempt;
}

export function latestAttemptFor(stream, office = null, dataDir = DATA) {
  const state = loadIndex(dataDir);
  const key = office ? `${stream}:${office}` : stream;
  return (office ? state.latest.offices[key] : state.latest.streams[key]) || null;
}

function outcomeIsFailure(attempt) {
  return Boolean(attempt && FAILURE.has(String(attempt.outcome || '').toLowerCase()));
}

function outcomeIsSuccess(attempt) {
  return Boolean(attempt && SUCCESS.has(String(attempt.outcome || '').toLowerCase()));
}

function outcomeIsSkipped(attempt) {
  return Boolean(attempt && String(attempt.outcome || '').toLowerCase() === 'skipped');
}

export function streamStatus(stream, { rows = [], meta = null, attempt = null, now = Date.now(), knownGaps = [] } = {}) {
  const dataAt = dataSuccess(stream, { rows, meta });
  const attemptAt = stampDate(attempt && attempt.attempted_at);
  // An attempt proves the job ran, not that the source was read. A blocked 1G
  // run still ends in carried-forward placeholders, so that stream is current
  // only on a verified row - the rule the dead-man already applies. Every other
  // stream may count a successful attempt, because there it means the source
  // was read and simply had no new file.
  const successAt = stream.id === 'stamp-1g'
    ? dataAt
    : maxIso([
      dataAt,
      outcomeIsSuccess(attempt) ? attemptAt : null,
      meta && meta.last_success_at,
    ]);
  const lastAttemptAt = attemptAt || (meta && stampDate(meta.last_attempt_at)) || null;
  const cadence = Math.max(1, Number(stream.cadence_days) || 1);
  const age = ageDays(successAt, now);
  const reviewedGaps = stream.id === 'stamp-1g' ? [...knownGaps].sort() : [];
  // The weekly source's question is not how old the last read is but whether any
  // completed day since it is unexplained, and the ledger names the days the
  // source could not be reached. Ask the dead-man, so the stream record and the
  // monitor cannot disagree: raw age alone called this stream stale while the
  // monitor passed, whenever reviewed gaps covered the window.
  const stale = stream.id === 'stamp-1g'
    ? stamp1gIsStale(rows, now, { knownGaps: reviewedGaps })
    : successAt ? age > cadence + 1 : true;
  const metaFailure = meta && (outcomeIsFailure(meta) || meta.outcome === 'contract_violation')
    ? {
      attempted_at: stampDate(meta.attempted_at || meta.generated_at),
      outcome: meta.outcome,
      reason: meta.reason || (Array.isArray(meta.violations) && meta.violations[0]) || '',
    }
    : null;
  const latestFailure = attempt && outcomeIsFailure(attempt)
    ? attempt
    : metaFailure;
  const latestSkip = outcomeIsSkipped(attempt) ? attempt : null;
  const failureIsNewerThanSuccess = latestFailure
    && (!successAt || String(latestFailure.attempted_at) >= successAt);
  const skipIsNewerThanSuccess = latestSkip
    && (!successAt || String(latestSkip.attempted_at) >= successAt);
  // A long skipped streak must not hide the weekly stale threshold: an
  // overdue source is stale even when its latest attempt was skipped.
  const status = failureIsNewerThanSuccess
    ? 'failed'
    : !successAt
      ? 'unknown'
      : stale
        ? 'stale'
        : skipIsNewerThanSuccess
          ? 'skipped'
          : 'ok';
  const reason = latestFailure
    ? latestFailure.reason || `last attempt ended ${latestFailure.outcome}`
    : !successAt
      ? 'no successful observation on record'
      : stale
        ? `no successful observation for ${age} day${age === 1 ? '' : 's'}`
        : skipIsNewerThanSuccess
          ? latestSkip.reason || 'last attempt was skipped'
          : '';
  return {
    id: stream.id,
    name: stream.name,
    status,
    status_tone: status === 'ok' ? '' : status === 'failed' || status === 'unknown' ? 'error' : 'warn',
    cadence_days: cadence,
    expected_runs_per_day: Number(stream.expected_runs_per_day) || 1,
    last_success_at: successAt || '',
    last_verified_at: dataAt || '',
    last_attempt_at: lastAttemptAt || '',
    next_due_at: nextDueAt(successAt, cadence),
    age_days: age,
    stale,
    failure_reason: reason,
    last_outcome: attempt ? attempt.outcome : '',
    last_reason: attempt && attempt.reason ? attempt.reason : '',
    last_actor: attempt && attempt.actor ? attempt.actor : '',
    source: stream.source,
    workflow: stream.workflow,
    runbook: stream.runbook,
    data_file: stream.data_file,
    known_gaps: reviewedGaps,
  };
}

export function loadStreamFreshness(dataDir = DATA, now = Date.now()) {
  const state = loadIndex(dataDir);
  const knownGaps = reviewableKnownGaps(
    readJson(path.join(dataDir, 'known-gaps.json'), null),
    { now }
  );
  const streams = STREAMS.map((stream) => {
    const rows = readRows(dataDir, stream);
    const meta = stream.meta_file
      ? readJson(path.join(dataDir, stream.meta_file), null)
      : null;
    return streamStatus(stream, {
      rows,
      meta,
      attempt: state.latest.streams[stream.id] || null,
      now,
      knownGaps,
    });
  });
  const generatedAt = maxIso(streams.flatMap((stream) => [
    stream.last_success_at,
    stream.last_attempt_at,
  ]));
  return {
    generated_at: generatedAt || '',
    as_of: generatedAt ? generatedAt.slice(0, 10) : '',
    streams,
  };
}

/**
 * The newest timestamp the data itself proves.
 *
 * Persisted reliability state is anchored here, not to the wall clock:
 * rebuilding unchanged data must be byte-identical, or the build-clean gate
 * fails whenever a stream crosses an age threshold. Monitor freshness still
 * measures age against the current clock, so staleness is not hidden.
 */
export function reliabilityAsOf(dataDir = DATA) {
  const state = loadIndex(dataDir);
  const values = state.ledger.attempts.map((attempt) => attempt.attempted_at);
  for (const stream of STREAMS) {
    const rows = readRows(dataDir, stream);
    const meta = stream.meta_file
      ? readJson(path.join(dataDir, stream.meta_file), null)
      : null;
    values.push(dataSuccess(stream, { rows, meta }));
    if (meta) values.push(meta.generated_at, meta.attempted_at, meta.last_success_at);
  }
  const at = maxIso(values);
  return at ? Date.parse(at) : Date.now();
}

export function writeStreamFreshness(dataDir = DATA, now = reliabilityAsOf(dataDir)) {
  const payload = loadStreamFreshness(dataDir, now);
  writeJson(path.join(dataDir, 'stream-freshness.json'), payload);
  return payload;
}

export function streamFreshnessSummary(freshness) {
  const streams = (freshness && freshness.streams) || [];
  const stale = streams.filter((stream) => stream.status !== 'ok');
  return {
    total: streams.length,
    ok: streams.length - stale.length,
    stale,
    message: stale.map((stream) =>
      `${stream.name}: ${stream.status}${stream.failure_reason ? ` — ${stream.failure_reason}` : ''}`
    ).join('\n'),
    healthy: stale.length === 0,
  };
}

export function ledgerSummary(dataDir = DATA) {
  const state = loadIndex(dataDir);
  const attempts = state.ledger.attempts;
  const byOutcome = {};
  const byStream = {};
  for (const attempt of attempts) {
    const outcome = String(attempt.outcome || 'unknown');
    byOutcome[outcome] = (byOutcome[outcome] || 0) + 1;
    const stream = String(attempt.stream || 'unknown');
    const bucket = (byStream[stream] ||= {
      stream,
      attempts: 0,
      successes: 0,
      failures: 0,
      last_attempt_at: '',
      last_success_at: '',
      last_failure_at: '',
    });
    bucket.attempts += 1;
    if (outcomeIsSuccess(attempt)) {
      bucket.successes += 1;
      if (attempt.attempted_at > bucket.last_success_at) bucket.last_success_at = attempt.attempted_at;
    }
    if (outcomeIsFailure(attempt)) {
      bucket.failures += 1;
      if (attempt.attempted_at > bucket.last_failure_at) bucket.last_failure_at = attempt.attempted_at;
    }
    if (attempt.attempted_at > bucket.last_attempt_at) bucket.last_attempt_at = attempt.attempted_at;
  }
  const dispatch = state.latest.dispatch || null;
  return {
    generated_at: isoNow(),
    total_attempts: attempts.length,
    by_outcome: byOutcome,
    streams: Object.values(byStream),
    dispatch,
    latest_streams: state.latest.streams,
    latest_offices: state.latest.offices,
  };
}

export function dispatchSlo(dataDir = DATA, now = Date.now()) {
  const summary = ledgerSummary(dataDir);
  const dispatchAge = summary.dispatch ? ageDays(summary.dispatch.attempted_at, now) : null;
  return {
    heartbeat_at: summary.dispatch ? summary.dispatch.attempted_at : '',
    heartbeat_age_days: dispatchAge,
    heartbeat_status: !summary.dispatch
      ? 'missing'
      : outcomeIsFailure(summary.dispatch)
        ? 'failed'
        : dispatchAge > 1
          ? 'stale'
          : 'ok',
    reason: summary.dispatch ? summary.dispatch.reason || '' : 'no dispatcher heartbeat recorded',
    source: 'ingest-ledger.json',
  };
}

function hoursBetween(start, end) {
  const a = Date.parse(start || '');
  const b = Date.parse(end || '');
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.round(((b - a) / 3600000) * 10) / 10);
}

function firstAfter(attempts, due) {
  return attempts
    .filter((attempt) => Date.parse(attempt.attempted_at || '') >= Date.parse(due || ''))
    .sort((a, b) => String(a.attempted_at).localeCompare(String(b.attempted_at)));
}

/** Run-level recovery SLOs from due date to first attempt and first success. */
export function buildRunSlo(dataDir = DATA, now = reliabilityAsOf(dataDir)) {
  const state = loadIndex(dataDir);
  const freshness = readJson(path.join(dataDir, 'freshness.json'), { offices: [] });
  const attempts = state.ledger.attempts;
  const offices = (freshness.offices || []).map((office) => {
    const due = office.due_at ? `${office.due_at}T00:00:00.000Z` : '';
    const relevant = attempts.filter((attempt) => attempt.office === office.slug);
    const after = firstAfter(relevant, due);
    const firstAttempt = after[0] || null;
    const firstSuccess = after.find((attempt) => outcomeIsSuccess(attempt)) || null;
    return {
      office: office.slug,
      due_at: due || null,
      overdue: Boolean(office.overdue),
      detection_at: firstAttempt ? firstAttempt.attempted_at : null,
      detection_hours: firstAttempt ? hoursBetween(due, firstAttempt.attempted_at) : null,
      first_success_at: firstSuccess ? firstSuccess.attempted_at : null,
      ingest_hours: firstSuccess ? hoursBetween(due, firstSuccess.attempted_at) : null,
      last_success_at: office.last_success_at || null,
      last_attempt_at: office.last_attempt_at || null,
    };
  });
  const streams = loadStreamFreshness(dataDir, now).streams.map((stream) => {
    const due = stream.next_due_at || '';
    const relevant = attempts.filter((attempt) => attempt.stream === stream.id);
    const after = firstAfter(relevant, due);
    const firstAttempt = after[0] || null;
    const firstSuccess = after.find((attempt) => outcomeIsSuccess(attempt)) || null;
    return {
      stream: stream.id,
      due_at: due || null,
      status: stream.status,
      detection_at: firstAttempt ? firstAttempt.attempted_at : null,
      detection_hours: firstAttempt ? hoursBetween(due, firstAttempt.attempted_at) : null,
      first_success_at: firstSuccess ? firstSuccess.attempted_at : null,
      ingest_hours: firstSuccess ? hoursBetween(due, firstSuccess.attempted_at) : null,
    };
  });
  return {
    // Derived from the ledger's newest attempt rather than the clock: rebuilding
    // the same ledger must not rewrite this file, and "generated at" means the
    // state the summary covers.
    generated_at: maxIso(attempts.map((attempt) => attempt.attempted_at)) || '',
    offices,
    streams,
    dispatch: dispatchSlo(dataDir, now),
    summary: {
      overdue_offices: offices.filter((office) => office.overdue).length,
      stalled_streams: streams.filter((stream) => stream.status !== 'ok').length,
    },
  };
}

export function writeRunSlo(dataDir = DATA, now = reliabilityAsOf(dataDir)) {
  const payload = buildRunSlo(dataDir, now);
  writeJson(path.join(dataDir, 'run-slo.json'), payload);
  return payload;
}

function arg(name, fallback = '') {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

function main() {
  if (process.argv.includes('--write')) {
    const payload = writeStreamFreshness();
    const slo = writeRunSlo();
    const summary = ledgerSummary();
    console.log(`Reliability: ${payload.streams.length} streams, ${summary.total_attempts} attempts, ${slo.offices.length} office SLOs -> data/stream-freshness.json, data/run-slo.json`);
    return;
  }
  if (process.argv.includes('--summary')) {
    console.log(JSON.stringify({ streams: loadStreamFreshness(), ledger: ledgerSummary(), slo: dispatchSlo() }, null, 2));
    return;
  }
  console.log('Usage: node tools/data/reliability.mjs --write | --summary');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`Reliability report failed: ${error.stack || error.message}`);
    process.exitCode = 1;
  }
}
