#!/usr/bin/env node
/**
 * Turn the search-latency endpoint into an alert.
 *
 * The API already records `/api/search` durations in D1 and reports the 7-day
 * p95 at `/api/admin/latency`. This job checks that number against
 * SEARCH_P95_TARGET_MS (default 1000 ms) and sends the shared alert webhook.
 *
 * A missing token or an endpoint with no samples is a skip, not a p95 breach:
 * there is no evidence to act on. A breach without a webhook exits non-zero so
 * the scheduled workflow itself becomes the notification.
 *
 *   node tools/latency-alert.mjs
 *   node tools/latency-alert.mjs --fail
 *   ADMIN_DASHBOARD_TOKEN=... node tools/latency-alert.mjs --send
 */

import { sendAlert } from './alert-webhook.mjs';

export const DEFAULT_BASE_URL = 'https://irishvisaupdatetracker.pages.dev';
export const DEFAULT_TARGET_MS = 1000;
// A p95 over a handful of requests is noise. The field gate uses the same
// floor: below it the window is "insufficient data", not a pass or a breach.
export const MIN_SAMPLES = 50;

export function evaluateLatency(body, targetMs = DEFAULT_TARGET_MS) {
  const target = Math.max(1, Number(targetMs) || DEFAULT_TARGET_MS);
  const configured = Boolean(body && body.configured);
  const samples = Number(body && body.samples) || 0;
  const p95Ms = body && body.p95Ms != null ? Number(body.p95Ms) : null;
  const p99Ms = body && body.p99Ms != null ? Number(body.p99Ms) : null;
  const failures = Number(body && body.failures) || 0;
  const since = body && body.since ? String(body.since) : '';

  if (!configured) {
    return { alert: false, reason: 'not-configured', targetMs: target, samples, p95Ms, p99Ms, failures, since };
  }
  if (!samples || p95Ms == null || !Number.isFinite(p95Ms)) {
    return { alert: false, reason: 'no-samples', targetMs: target, samples, p95Ms, p99Ms, failures, since };
  }
  if (samples < MIN_SAMPLES) {
    return { alert: false, reason: 'insufficient-samples', targetMs: target, samples, p95Ms, p99Ms, failures, since };
  }
  return {
    alert: p95Ms > target,
    reason: p95Ms > target ? 'above-target' : 'within-target',
    targetMs: target,
    samples,
    p95Ms,
    p99Ms,
    failures,
    since,
    // The search p95 can be fine while another measured route is the slow one;
    // the alert names it instead of implying everything is healthy.
    worst: (body && body.worst) || null,
  };
}

export function formatLatencyAlert(result, baseUrl = DEFAULT_BASE_URL) {
  if (!result.alert) return '';
  return [
    'Search p95 latency above target',
    '',
    `- p95: ${result.p95Ms} ms`,
    ...(result.p99Ms != null ? [`- p99: ${result.p99Ms} ms`] : []),
    `- target: ${result.targetMs} ms`,
    result.since
      ? `- window: this deploy, from ${result.since}`
      : `- samples (7 days): ${result.samples}`,
    ...(result.since ? [`- samples: ${result.samples}`] : []),
    `- failures (status >= 400): ${result.failures}`,
    ...(result.worst && result.worst.endpoint && result.worst.endpoint !== '/api/search'
      ? [`- slowest measured route: ${result.worst.endpoint} p95 ${result.worst.p95Ms} ms`]
      : []),
    '',
    `Detail: ${baseUrl.replace(/\/$/, '')}/api/admin/latency`,
  ].join('\n');
}

function arg(name, fallback = '') {
  const index = process.argv.indexOf(name);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

async function main() {
  const baseUrl = arg('--url', process.env.APP_BASE_URL || DEFAULT_BASE_URL);
  const targetMs = Number(arg('--target', process.env.SEARCH_P95_TARGET_MS || DEFAULT_TARGET_MS));
  const token = process.env.ADMIN_DASHBOARD_TOKEN;
  if (!token) {
    console.error('ADMIN_DASHBOARD_TOKEN is not set; cannot read /api/admin/latency.');
    process.exit(2);
  }

  // Judge this deploy, not a rolling window that still carries the previous
  // build. /build-info.json records when the live tree was built; the endpoint
  // then measures api_metrics from that instant.
  let since = '';
  try {
    const infoResponse = await fetch(`${baseUrl.replace(/\/$/, '')}/build-info.json`, {
      signal: AbortSignal.timeout(10000),
    });
    if (infoResponse.ok) {
      const info = await infoResponse.json();
      if (info && info.built_at && Number.isFinite(Date.parse(info.built_at))) {
        since = new Date(info.built_at).toISOString();
      }
    }
  } catch {
    // Fall back to the rolling window when the marker is unavailable.
  }

  const endpoint = `${baseUrl.replace(/\/$/, '')}/api/admin/latency` +
    (since ? `?since=${encodeURIComponent(since)}` : '');
  const response = await fetch(endpoint, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(15000),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(`Latency endpoint returned HTTP ${response.status}: ${body.error || 'unknown error'}`);
  }

  const result = evaluateLatency(body, targetMs);
  const windowLabel = result.since ? `this deploy since ${result.since}` : `the last ${body.windowDays || 7} day(s)`;
  console.log(
    result.p95Ms == null
      ? `Latency: no samples in ${windowLabel}.`
      : `Latency: p95 ${result.p95Ms} ms` +
        (result.p99Ms != null ? ` / p99 ${result.p99Ms} ms` : '') +
        ` against ${result.targetMs} ms (${result.samples} sample(s), ${result.failures} failure(s), ${windowLabel}) - ${result.reason}.`
  );
  if (!result.alert) return;

  const message = formatLatencyAlert(result, baseUrl);
  console.log(message);
  // The consolidated monitor lets its one notify job send the alert. --fail
  // makes this check contribute a failed job without sending a second webhook.
  if (process.argv.includes('--fail')) process.exitCode = 1;
  if (!process.argv.includes('--send')) return;

  const webhook = process.env.ALERT_WEBHOOK_URL;
  if (!webhook) {
    console.error('ALERT_WEBHOOK_URL is not set; the failed workflow is the alert.');
    process.exit(1);
  }
  await sendAlert(webhook, message);
  console.log('Latency alert webhook sent.');
}

if (process.argv[1] && /latency-alert\.mjs$/.test(process.argv[1])) {
  main().catch((error) => {
    console.error('Latency alert failed:', error.message);
    process.exit(1);
  });
}
