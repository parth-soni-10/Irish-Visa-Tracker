/**
 * Durable, privacy-light API timing.
 *
 * Only the fixed endpoint name, HTTP status and duration are stored. There is no
 * query string, application number, IP address, request id or response body, so
 * the table cannot be used to reconstruct a visitor's search.
 */

import { getDbSafe } from './db-guard.js';

export const SEARCH_ENDPOINT = '/api/search';
export const DEFAULT_P95_TARGET_MS = 1000;
// One fixed path per route. Arbitrary visitor-supplied paths and query strings
// never reach the table, so the endpoint column keeps a bounded cardinality.
const ENDPOINT_PATTERN = /^\/api\/[a-z0-9][a-z0-9/_-]{0,80}$/i;
const UNRECORDED_STATUSES = new Set([404, 405]);

export function trackedApiEndpoint(pathname) {
  const value = String(pathname || '').replace(/\/+$/, '').toLowerCase();
  return ENDPOINT_PATTERN.test(value) ? value : '';
}

export function clampDuration(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return 0;
  return Math.min(60000, Math.round(number));
}

export function percentile(values, percent = 95) {
  const sorted = (Array.isArray(values) ? values : [])
    .map((value) => Number(value))
    .filter((value) => Number.isFinite(value) && value >= 0)
    .sort((a, b) => a - b);
  if (!sorted.length) return null;
  const rank = Math.ceil((Math.min(100, Math.max(0, percent)) / 100) * sorted.length) - 1;
  return sorted[Math.max(0, Math.min(sorted.length - 1, rank))];
}

export async function recordApiMetric(env, { endpoint, status, durationMs } = {}) {
  if (!env) return { recorded: false, reason: 'no-env' };
  const path = trackedApiEndpoint(endpoint);
  const code = Number(status) || 0;
  if (!path || UNRECORDED_STATUSES.has(code)) return { recorded: false, reason: 'not-tracked' };
  const db = await getDbSafe(env);
  if (!db) return { recorded: false, reason: 'no-db' };
  try {
    const { ensureSchema } = await import('./db-schema.js');
    await ensureSchema(db);
    await db.prepare(
      'INSERT INTO api_metrics (endpoint, status, duration_ms) VALUES (?, ?, ?)'
    ).bind(path, code, clampDuration(durationMs)).run();
    return { recorded: true };
  } catch (error) {
    // Observability must never turn a working request into a failed one.
    console.warn('API metric store failed:', error.message);
    return { recorded: false, reason: 'store-unavailable' };
  }
}

/** Backwards-compatible name for the search route's own timing wrapper. */
export function recordSearchMetric(env, { status, durationMs } = {}) {
  return recordApiMetric(env, { endpoint: SEARCH_ENDPOINT, status, durationMs });
}

/** Wrap a file-based Pages Function handler so every /api/ module records the
 *  same endpoint/status/duration row as the catch-all routes. */
export async function withApiMetric(context, endpoint, handler) {
  const startedAt = Date.now();
  const response = await handler(context);
  const task = recordApiMetric(context.env, {
    endpoint,
    status: response.status,
    durationMs: Date.now() - startedAt
  });
  if (context && typeof context.waitUntil === 'function') context.waitUntil(task);
  else task.catch(() => {});
  return response;
}

/**
 * Latency and error budget for every measured API route.
 *
 * The table is read once and grouped in the worker: D1 has no percentile
 * function, and one query keeps the admin view cheap even as routes are added.
 */
export async function apiLatency(env, { windowDays = 7, targetMs = DEFAULT_P95_TARGET_MS, since = '' } = {}) {
  const days = Math.max(1, Math.min(90, Number(windowDays) || 7));
  const target = Math.max(1, Number(targetMs) || DEFAULT_P95_TARGET_MS);
  // A release gate should judge the deploy, not a window that mixes the old and
  // new build. `since` is the deployed build timestamp; when it is absent the
  // rolling window stays the default.
  const sinceDate = since ? new Date(since) : null;
  const sinceValid = sinceDate && Number.isFinite(sinceDate.getTime());
  const cutoff = sinceValid
    ? sinceDate.toISOString()
    : new Date(Date.now() - days * 86400000).toISOString();
  const empty = {
    configured: false,
    windowDays: days,
    targetMs: target,
    since: sinceValid ? cutoff : null,
    samples: 0,
    failures: 0,
    endpoints: {},
    worst: null,
    note: 'D1 is not configured.'
  };
  if (!env) return empty;
  const db = await getDbSafe(env);
  if (!db) return empty;

  // Counting and ranking happen in D1, over the whole window. Reading rows
  // back in ascending order under a LIMIT kept the fastest samples and dropped
  // the slow tail the p95 is made of, so a busy week could report a p95 below
  // the real one. The rank is the same nearest-rank definition as percentile().
  const rows = await db.prepare(`
    WITH windowed AS (
      SELECT endpoint,
             status,
             duration_ms,
             COUNT(*) OVER (PARTITION BY endpoint) AS total,
             SUM(CASE WHEN status >= 400 THEN 1 ELSE 0 END) OVER (PARTITION BY endpoint) AS failures,
             MAX(duration_ms) OVER (PARTITION BY endpoint) AS max_ms,
             ROW_NUMBER() OVER (PARTITION BY endpoint ORDER BY duration_ms ASC) AS rank
      FROM api_metrics
      WHERE created_at >= datetime(?)
    ),
    summary AS (
      SELECT endpoint, MAX(total) AS samples, MAX(failures) AS failures, MAX(max_ms) AS max_ms
      FROM windowed
      GROUP BY endpoint
    )
    SELECT summary.endpoint,
           summary.samples,
           summary.failures,
           summary.max_ms,
           (SELECT tail.duration_ms FROM windowed AS tail
            WHERE tail.endpoint = summary.endpoint
              AND tail.rank = (summary.samples * 95 + 99) / 100) AS p95_ms,
           (SELECT tail.duration_ms FROM windowed AS tail
            WHERE tail.endpoint = summary.endpoint
              AND tail.rank = (summary.samples * 99 + 99) / 100) AS p99_ms
    FROM summary
  `).bind(cutoff).all().catch(() => null);
  if (!rows) return { ...empty, note: 'Latency query failed.' };

  const endpoints = {};
  let samples = 0;
  let failures = 0;
  for (const row of rows.results || []) {
    const endpoint = trackedApiEndpoint(row.endpoint);
    const count = Number(row.samples) || 0;
    if (!endpoint || !count) continue;
    const failed = Number(row.failures) || 0;
    const p95Ms = row.p95_ms == null ? null : Number(row.p95_ms);
    const p99Ms = row.p99_ms == null ? null : Number(row.p99_ms);
    endpoints[endpoint] = {
      endpoint,
      samples: count,
      failures: failed,
      failureRate: Math.round((failed / count) * 1000) / 10,
      p95Ms,
      p99Ms,
      maxMs: row.max_ms == null ? null : Number(row.max_ms),
      withinTarget: p95Ms == null ? null : p95Ms <= target
    };
    samples += count;
    failures += failed;
  }
  const worst = Object.values(endpoints)
    .filter((entry) => entry.p95Ms != null)
    .sort((a, b) => b.p95Ms - a.p95Ms)[0] || null;

  return {
    configured: true,
    windowDays: days,
    targetMs: target,
    since: sinceValid ? cutoff : null,
    samples,
    failures,
    failureRate: samples ? Math.round((failures / samples) * 1000) / 10 : 0,
    endpoints,
    worst: worst ? {
      endpoint: worst.endpoint,
      p95Ms: worst.p95Ms,
      withinTarget: worst.withinTarget,
      samples: worst.samples
    } : null,
    note: samples
      ? 'Durations are server time from request start to response, without query strings or client identifiers. p95 is the nearest-rank value per endpoint over the whole window.'
      : 'No API requests recorded in this window yet.'
  };
}

/** Backwards-compatible search-only view over apiLatency(). */
export async function searchLatency(env, { windowDays = 7, targetMs = DEFAULT_P95_TARGET_MS, since = '' } = {}) {
  const all = await apiLatency(env, { windowDays, targetMs, since });
  const search = all.endpoints ? all.endpoints[SEARCH_ENDPOINT] : null;
  return {
    ...all,
    endpoint: SEARCH_ENDPOINT,
    samples: search ? search.samples : 0,
    failures: search ? search.failures : 0,
    failureRate: search ? search.failureRate : 0,
    p95Ms: search ? search.p95Ms : null,
    p99Ms: search ? search.p99Ms : null,
    withinTarget: search ? search.withinTarget : null,
    note: search ? all.note : 'No search requests recorded in this window yet.'
  };
}
