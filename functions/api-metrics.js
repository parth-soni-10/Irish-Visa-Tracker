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

export async function recordSearchMetric(env, { status, durationMs } = {}) {
  if (!env) return { recorded: false, reason: 'no-env' };
  const db = await getDbSafe(env);
  if (!db) return { recorded: false, reason: 'no-db' };
  try {
    const { ensureSchema } = await import('./db-schema.js');
    await ensureSchema(db);
    await db.prepare(
      'INSERT INTO api_metrics (endpoint, status, duration_ms) VALUES (?, ?, ?)'
    ).bind(SEARCH_ENDPOINT, Number(status) || 0, clampDuration(durationMs)).run();
    return { recorded: true };
  } catch (error) {
    // Observability must never turn a working search into a failed request.
    console.warn('API metric store failed:', error.message);
    return { recorded: false, reason: 'store-unavailable' };
  }
}

export async function searchLatency(env, { windowDays = 7, targetMs = DEFAULT_P95_TARGET_MS } = {}) {
  if (!env) {
    return {
      configured: false,
      endpoint: SEARCH_ENDPOINT,
      windowDays,
      targetMs,
      samples: 0,
      failures: 0,
      p95Ms: null,
      withinTarget: null,
      note: 'D1 is not configured.'
    };
  }

  const db = await getDbSafe(env);
  if (!db) {
    return {
      configured: false,
      endpoint: SEARCH_ENDPOINT,
      windowDays,
      targetMs,
      samples: 0,
      failures: 0,
      p95Ms: null,
      withinTarget: null,
      note: 'D1 is not configured.'
    };
  }

  const days = Math.max(1, Math.min(90, Number(windowDays) || 7));
  const target = Math.max(1, Number(targetMs) || DEFAULT_P95_TARGET_MS);
  const summary = await db.prepare(`
    SELECT COUNT(*) AS samples,
           SUM(CASE WHEN status >= 400 THEN 1 ELSE 0 END) AS failures
    FROM api_metrics
    WHERE endpoint = '${SEARCH_ENDPOINT}'
      AND created_at >= datetime('now', '-${days} days')
  `).first().catch(() => null);
  const rows = await db.prepare(`
    SELECT duration_ms FROM api_metrics
    WHERE endpoint = '${SEARCH_ENDPOINT}'
      AND created_at >= datetime('now', '-${days} days')
    ORDER BY duration_ms ASC
    LIMIT 5000
  `).all().catch(() => ({ results: [] }));

  const samples = Number(summary && summary.samples) || (rows.results || []).length;
  const failures = Number(summary && summary.failures) || 0;
  const p95Ms = percentile((rows.results || []).map((row) => row.duration_ms), 95);

  return {
    configured: true,
    endpoint: SEARCH_ENDPOINT,
    windowDays: days,
    targetMs: target,
    samples,
    failures,
    failureRate: samples ? Math.round((failures / samples) * 1000) / 10 : 0,
    p95Ms,
    withinTarget: p95Ms == null ? null : p95Ms <= target,
    note: samples
      ? 'Durations are server time from request start to response, without query strings or client identifiers.'
      : 'No search requests recorded in this window yet.'
  };
}
