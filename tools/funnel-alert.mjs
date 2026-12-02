#!/usr/bin/env node
/**
 * Turn the seven-day funnel endpoint into an instrumentation health alert.
 *
 * The deploy smoke check proves the bundle contains the event names. This
 * scheduled check proves events are still arriving and that the page-session
 * denominator is usable. A quiet week with no traffic, or a week below the
 * configured event minimum, is a skip rather than an alarm. Once the minimum is
 * reached, a missing homepage view or malformed session coverage is an alarm.
 *
 *   node tools/funnel-alert.mjs
 *   node tools/funnel-alert.mjs --fail
 *   ADMIN_DASHBOARD_TOKEN=... node tools/funnel-alert.mjs --send
 */

import { sendAlert } from './alert-webhook.mjs';

export const DEFAULT_BASE_URL = 'https://irishvisaupdatetracker.pages.dev';
export const DEFAULT_MIN_EVENTS = 20;
export const DEFAULT_MIN_SESSION_COVERAGE = 50;

export function evaluateFunnel(body, options = {}) {
  const health = (body && body.health) || {};
  const eventTotal = Number(health.eventTotal) || 0;
  const sessionCoverage = health.sessionCoverage == null ? null : Number(health.sessionCoverage);
  const clientEvents = health.clientEvents == null ? eventTotal : Number(health.clientEvents) || 0;
  const flags = Array.isArray(health.flags) ? health.flags.slice() : [];
  const minEvents = Math.max(1, Number(options.minEvents) || DEFAULT_MIN_EVENTS);
  const minCoverage = Number(options.minSessionCoverage) || DEFAULT_MIN_SESSION_COVERAGE;

  if (!eventTotal) {
    return { alert: false, reason: 'no-events', eventTotal, sessionCoverage, flags };
  }
  const coverageEligible = health.coverageMeetsMinimum == null
    ? clientEvents >= minEvents
    : Boolean(health.coverageMeetsMinimum);
  if (coverageEligible && sessionCoverage != null && sessionCoverage < minCoverage) {
    flags.push(`page-session coverage is ${sessionCoverage}%, below ${minCoverage}%`);
  }
  if (eventTotal >= minEvents && flags.length === 0 && health.eventsPerSession > 40) {
    flags.push(`events per session is ${health.eventsPerSession}, above 40`);
  }
  const uniqueFlags = [...new Set(flags)];
  return {
    alert: uniqueFlags.length > 0,
    reason: uniqueFlags.length ? 'health-flags' : 'healthy',
    eventTotal,
    sessionCoverage,
    flags: uniqueFlags
  };
}

export function formatFunnelAlert(result, baseUrl = DEFAULT_BASE_URL) {
  if (!result.alert) return '';
  return [
    'Funnel instrumentation health check failed',
    '',
    `- events in the last 7 days: ${result.eventTotal}`,
    `- page-session coverage: ${result.sessionCoverage == null ? 'unknown' : result.sessionCoverage + '%'}`,
    ...result.flags.map((flag) => `- ${flag}`),
    '',
    `Detail: ${baseUrl.replace(/\/$/, '')}/api/admin/funnel?days=7`,
    'The deploy smoke check only proves the bundle names; this check proves events are arriving.'
  ].join('\n');
}

function arg(name, fallback = '') {
  const index = process.argv.indexOf(name);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

async function main() {
  const baseUrl = arg('--url', process.env.APP_BASE_URL || DEFAULT_BASE_URL);
  const token = process.env.ADMIN_DASHBOARD_TOKEN;
  if (!token) {
    console.error('ADMIN_DASHBOARD_TOKEN is not set; cannot read /api/admin/funnel.');
    process.exit(2);
  }

  const endpoint = `${baseUrl.replace(/\/$/, '')}/api/admin/funnel?days=7`;
  const response = await fetch(endpoint, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(15000)
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(`Funnel endpoint returned HTTP ${response.status}: ${body.error || 'unknown error'}`);
  }

  const result = evaluateFunnel(body, {
    minEvents: process.env.FUNNEL_MIN_EVENTS,
    minSessionCoverage: process.env.FUNNEL_MIN_SESSION_COVERAGE
  });
  console.log(
    `Funnel: ${result.eventTotal} event(s), ` +
    `${result.sessionCoverage == null ? 'unknown' : result.sessionCoverage + '%'} page-session coverage — ${result.reason}.`
  );
  if (!result.alert) return;

  const message = formatFunnelAlert(result, baseUrl);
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
  console.log('Funnel alert webhook sent.');
}

if (process.argv[1] && /funnel-alert\.mjs$/.test(process.argv[1])) {
  main().catch((error) => {
    console.error('Funnel alert failed:', error.message);
    process.exit(1);
  });
}
