/**
 * Admin API Routes
 *
 * Reads the published JSON snapshots and the D1 tables this project actually
 * creates. The previous implementation queried scraper_logs, embassy_decisions,
 * api_logs and error_logs, none of which exist, so every panel returned 500.
 */

import { sha256 } from './crypto.js';
import { checkRateLimit, getClientIp } from './rate-limit.js';
import { MAX_JSON_BODY_BYTES, readJsonBody } from './_json-body.js';
import { loadReportData } from './report-data.js';
import { searchLatency, DEFAULT_P95_TARGET_MS } from './api-metrics.js';
import { CLIENT_EVENT_NAMES } from './events.js';
import { FEEDBACK_RETENTION_DAYS, pruneOldFeedbackRows } from './submission-retention.js';
import { officeHealth } from '../shared/office-health.js';

const FUNNEL_MIN_CLIENT_EVENTS = 20;
const FUNNEL_MIN_SESSION_COVERAGE = 50;
const DEFAULT_RETENTION_DAYS = 180;
const DEFAULT_RATE_LIMIT_RETENTION_HOURS = 48;
const DEFAULT_API_METRICS_RETENTION_DAYS = 90;
const DEFAULT_CLIENT_ERROR_RETENTION_DAYS = 30;
const SNAPSHOT_OFFICES = new Set(['beijing', 'dublin']);
// Ten wrong tokens in five minutes from one address is not a mistyped paste.
const ADMIN_AUTH_FAILURE_LIMIT = 10;
const ADMIN_AUTH_FAILURE_WINDOW_SECONDS = 300;
const ADMIN_AUDIT_RETENTION_DAYS = 90;

function hashToken(token) {
  return sha256(String(token || ''));
}

function json(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extraHeaders }
  });
}

function tokenMatches(a, b) {
  const left = String(a || '');
  const right = String(b || '');
  if (!left || !right || left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i++) diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return diff === 0;
}

async function ensureAdminSchema(env) {
  if (!env.DB) return false;
  await env.DB.prepare(`
    CREATE TABLE IF NOT EXISTS admin_tokens (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT,
      revoked INTEGER DEFAULT 0,
      last_used_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `).run().catch(() => {});
  // One row per authenticated or rejected admin call. Rows older than
  // ADMIN_AUDIT_RETENTION_DAYS are pruned by the same table's writer.
  await env.DB.prepare(`
    CREATE TABLE IF NOT EXISTS admin_audit (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      route TEXT NOT NULL,
      method TEXT NOT NULL,
      outcome TEXT NOT NULL,
      actor TEXT,
      ip TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `).run().catch(() => {});
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_admin_audit_created ON admin_audit(created_at)').run().catch(() => {});
  try {
    await env.DB.prepare('SELECT last_used_at FROM admin_tokens LIMIT 1').first();
  } catch {
    await env.DB.prepare('ALTER TABLE admin_tokens ADD COLUMN last_used_at TEXT').run().catch(() => {});
  }
  return true;
}

async function validateAdminToken(env, token) {
  if (!token) return null;
  // Bootstrap access. Rotate this after creating a named token.
  if (env.ADMIN_DASHBOARD_TOKEN && tokenMatches(token, env.ADMIN_DASHBOARD_TOKEN)) return 'bootstrap';
  if (!env.DB) return null;

  const tokenHash = await hashToken(token);
  const record = await env.DB.prepare(`
    SELECT id FROM admin_tokens
    WHERE token_hash = ? AND revoked = 0
      AND (expires_at IS NULL OR expires_at > datetime('now'))
  `).bind(tokenHash).first();
  if (record) {
    env.DB.prepare("UPDATE admin_tokens SET last_used_at = datetime('now') WHERE id = ?")
      .bind(record.id).run().catch(() => {});
    return 'token:' + record.id;
  }
  return null;
}

/**
 * Record one admin call. The route and outcome are enough to answer "who
 * touched what, and when"; the token value is never written.
 */
function recordAdminAudit(env, request, outcome, identity = '') {
  if (!env || !env.DB) return;
  let route = '';
  try { route = new URL(request.url).pathname.slice(0, 120); } catch { route = ''; }
  env.DB.prepare('INSERT INTO admin_audit (route, method, outcome, actor, ip) VALUES (?, ?, ?, ?, ?)')
    .bind(route, String(request.method || '').slice(0, 10), outcome, String(identity || '').slice(0, 80), getClientIp(request))
    .run().catch(() => {});
  // Best-effort prune keeps the table bounded without a delete on every call.
  if (Math.random() < 0.02) {
    env.DB.prepare('DELETE FROM admin_audit WHERE created_at < datetime(\'now\', ?)')
      .bind(`-${ADMIN_AUDIT_RETENTION_DAYS} days`).run().catch(() => {});
  }
}

async function requireAdmin(request, env) {
  const authHeader = request.headers.get('Authorization') || '';
  if (!authHeader.startsWith('Bearer ')) {
    return { authorized: false, response: json({ error: 'Admin token required' }, 401) };
  }
  if (!(await ensureAdminSchema(env))) {
    return { authorized: false, response: json({ error: 'Database not configured' }, 503) };
  }
  const identity = await validateAdminToken(env, authHeader.slice(7).trim());
  if (!identity) {
    // Only failed attempts count, so a valid token is never throttled by a
    // neighbour on the same address.
    const throttle = await checkRateLimit(env, {
      bucket: 'admin_auth',
      subject: getClientIp(request),
      limit: ADMIN_AUTH_FAILURE_LIMIT,
      windowSeconds: ADMIN_AUTH_FAILURE_WINDOW_SECONDS
    });
    recordAdminAudit(env, request, 'denied');
    if (!throttle.allowed) {
      return {
        authorized: false,
        response: json(
          { error: 'Too many failed admin attempts', retry_after_seconds: throttle.retryAfter },
          429,
          { 'Retry-After': String(throttle.retryAfter) }
        )
      };
    }
    return { authorized: false, response: json({ error: 'Invalid admin token' }, 401) };
  }
  recordAdminAudit(env, request, 'allowed', identity);
  return { authorized: true, identity };
}

function daysSince(dateString) {
  if (!dateString) return null;
  const date = new Date(String(dateString).slice(0, 10) + 'T00:00:00Z');
  return Number.isNaN(date.getTime()) ? null : Math.round((Date.now() - date.getTime()) / 86400000);
}

async function safeCount(env, sql) {
  try {
    const row = await env.DB.prepare(sql).first();
    return Number(row && row.count) || 0;
  } catch {
    return 0;
  }
}

export async function handleScraperHealth(request, env) {
  const auth = await requireAdmin(request, env);
  if (!auth.authorized) return auth.response;

  try {
    const report = await loadReportData(env, request);
    const embassies = {};
    for (const office of report.officeList) {
      const rows = report.rows.filter((row) => row.office === office.slug);
      // One vocabulary with the public status page: operational health answers
      // "was the source read?", publication answers "is the report overdue?".
      // Abuja is operationally healthy while its weekly report is overdue.
      const health = officeHealth({
        ...office,
        snapshot: SNAPSHOT_OFFICES.has(office.slug),
      });
      const fetched = office.fetched_at || null;
      embassies[office.slug] = {
        status: health.operational,
        statusLabel: health.operationalLabel,
        publicationStatus: health.publication,
        publicationLabel: health.publicationLabel,
        operationalStatus: health.operational,
        reportDate: office.report_date,
        dueAt: health.dueAt,
        lastRun: fetched,
        hoursSinceRun: fetched ? Math.round((Date.now() - new Date(fetched).getTime()) / 360000) / 10 : null,
        hoursSinceData: daysSince(office.report_date) == null ? null : daysSince(office.report_date) * 24,
        decisions: rows.length,
        reportedTotal: Number(office.reported_total) || 0,
        successRate: rows.length ? 100 : 0,
        recentErrors: []
      };
    }
    const values = Object.values(embassies);
    return json({
      overall: values.some((item) => item.status === 'down') ? 'degraded'
        : values.every((item) => item.status === 'healthy') ? 'healthy' : 'degraded',
      timestamp: new Date().toISOString(),
      source: 'published snapshots + data_manifest.json',
      embassies
    });
  } catch (error) {
    console.error('Scraper health error:', error);
    return json({ error: 'Failed to fetch health' }, 500);
  }
}

export async function handleDataQuality(request, env) {
  const auth = await requireAdmin(request, env);
  if (!auth.authorized) return auth.response;

  try {
    const report = await loadReportData(env, request);
    const embassies = {};
    for (const office of report.officeList) {
      const rows = report.rows.filter((row) => row.office === office.slug);
      const seen = new Map();
      const monthly = new Map();
      let complete = 0;
      let min = null;
      let max = null;
      const latestRows = rows.filter((row) => row.date === office.report_date);
      for (const row of rows) {
        if (row.number && row.decision && row.date) complete += 1;
        seen.set(String(row.number || ''), (seen.get(String(row.number || '')) || 0) + 1);
        if (row.date) {
          if (!min || row.date < min) min = row.date;
          if (!max || row.date > max) max = row.date;
          const key = String(row.date).slice(0, 7);
          monthly.set(key, (monthly.get(key) || 0) + 1);
        }
      }
      const trend = [...monthly.entries()].sort(([a], [b]) => a.localeCompare(b)).slice(-12)
        .map(([month, count]) => ({ month, count }));
      const fieldCompleteness = rows.length
        ? Number(((complete / rows.length) * 100).toFixed(1))
        : 0;
      // Only compare a latest report's rows with a total the office itself
      // published. Comparing a cumulative archive with a latest report count
      // (Abu Dhabi's 3,081 rows against a 182-row report) reports nonsense.
      const publishedTotal = office.published_total;
      const latestReportCoverage = publishedTotal && latestRows.length <= publishedTotal
        ? Number(((latestRows.length / publishedTotal) * 100).toFixed(1))
        : null;
      embassies[office.slug] = {
        totalDecisions: rows.length,
        latestReportRows: latestRows.length,
        reportedTotal: Number(office.reported_total) || 0,
        publishedTotal,
        fieldCompleteness,
        // Deprecated alias kept so an older admin client keeps rendering.
        // New clients should read fieldCompleteness and latestReportCoverage.
        completeness: fieldCompleteness,
        latestReportCoverage,
        coverageBasis: latestReportCoverage == null
          ? 'no published total for the latest report'
          : 'latest report rows / published total',
        duplicateCount: [...seen.values()].filter((count) => count > 1).length,
        dateRange: min ? { min, max } : null,
        monthlyTrend: trend,
        avgPerMonth: trend.length
          ? Number((trend.reduce((sum, item) => sum + item.count, 0) / trend.length).toFixed(1))
          : 0
      };
    }
    return json({
      timestamp: new Date().toISOString(),
      embassies,
      note: 'fieldCompleteness checks number/decision/date on every row. latestReportCoverage compares only the latest report with a total the office published; null means no comparable total.'
    });
  } catch (error) {
    console.error('Data quality error:', error);
    return json({ error: 'Failed to fetch quality metrics' }, 500);
  }
}

export async function handleSystemMetrics(request, env) {
  const auth = await requireAdmin(request, env);
  if (!auth.authorized) return auth.response;

  try {
    const [telegram, push, submissions] = await Promise.all([
      env.DB.prepare(`SELECT COUNT(*) AS total,
        COUNT(CASE WHEN active = 1 THEN 1 END) AS active
        FROM telegram_subscriptions`).first().catch(() => ({ total: 0, active: 0 })),
      safeCount(env, 'SELECT COUNT(*) AS count FROM push_subscriptions'),
      safeCount(env, 'SELECT COUNT(*) AS count FROM submissions')
    ]);
    const report = await loadReportData(env, request);
    const offices = {};
    for (const office of report.officeList) {
      offices[office.slug] = report.rows.filter((row) => row.office === office.slug).length;
    }
    const latency = await searchLatency(env, {
      windowDays: 7,
      targetMs: Number(env.SEARCH_P95_TARGET_MS) || DEFAULT_P95_TARGET_MS
    }).catch(() => ({ configured: false, samples: 0, p95Ms: null, note: 'Latency query failed.' }));
    const conversionRows = await env.DB.prepare(`
      SELECT event, COUNT(*) AS count
      FROM conversion_events
      WHERE created_at >= datetime('now', '-30 days')
      GROUP BY event
      ORDER BY count DESC
    `).all().catch(() => ({ results: [] }));
    const conversions = {};
    for (const row of conversionRows.results || []) {
      conversions[row.event] = Number(row.count) || 0;
    }
    return json({
      timestamp: new Date().toISOString(),
      subscriptions: {
        push: { total: push },
        telegram: {
          total: Number(telegram && telegram.total) || 0,
          active: Number(telegram && telegram.active) || 0
        }
      },
      submissions,
      product: {
        conversions,
        conversionWindowDays: 30
      },
      dataVolume: { visa_decisions: report.rows.length, offices, latest_date: report.latestDate },
      api: latency
    });
  } catch (error) {
    console.error('Metrics error:', error);
    return json({ error: 'Failed to fetch metrics' }, 500);
  }
}

const FUNNEL_STEPS = [
  { label: 'Homepage view', event: 'homepage_view' },
  { label: 'Search started', event: 'search_started' },
  { label: 'Valid search', event: 'application_search' },
  { label: 'Decision found', event: 'search_match_office' },
  { label: 'Alert CTA viewed', event: 'alert_cta_view' },
  { label: 'Alert click', event: 'alert_telegram_click' },
  { label: 'Telegram opened', event: 'alert_telegram_opened' },
  { label: 'Telegram linked', event: 'alert_telegram_linked', serverOnly: true },
  { label: 'First alert delivered', event: 'alert_first_delivery', serverOnly: true },
];

/** Funnel windows are read-only and deliberately bounded. The default stays
 *  30 days for existing callers; ?days=7 isolates the first clean week after
 *  a deploy that adds new events. */
function funnelWindowDays(request) {
  const raw = new URL(request.url).searchParams.get('days');
  if (raw == null || raw === '') return 30;
  const days = Number(raw);
  if (!Number.isFinite(days) || days < 1) return 30;
  return Math.min(90, Math.floor(days));
}

function countsBy(rows, key) {
  const result = {};
  for (const row of rows || []) {
    const bucket = String(row[key] == null || row[key] === '' ? 'unknown' : row[key]);
    result[bucket] = result[bucket] || {};
    result[bucket][row.event] = Number(row.count) || 0;
  }
  return result;
}

function countsForEvent(rows, key, event) {
  const result = {};
  for (const row of rows || []) {
    if (row.event !== event) continue;
    const bucket = String(row[key] == null || row[key] === '' ? 'unknown' : row[key]);
    result[bucket] = Number(row.count) || 0;
  }
  return result;
}

export async function handleConversionFunnel(request, env) {
  const auth = await requireAdmin(request, env);
  if (!auth.authorized) return auth.response;

  try {
    const windowDays = funnelWindowDays(request);
    const windowOffset = `-${windowDays} days`;
    const clientEvents = CLIENT_EVENT_NAMES;
    const clientPlaceholders = clientEvents.map(() => '?').join(', ');
    const [events, devices, offices, sources, cohortRows, totals] = await Promise.all([
      env.DB.prepare(`
        SELECT event, COUNT(*) AS count, COUNT(session_id) AS sessioned,
               COUNT(DISTINCT session_id) AS sessions
        FROM conversion_events
        WHERE created_at >= datetime('now', ?)
        GROUP BY event
        ORDER BY count DESC
      `).bind(windowOffset).all().catch(() => ({ results: [] })),
      env.DB.prepare(`
        SELECT COALESCE(device, 'unknown') AS device, event, COUNT(*) AS count
        FROM conversion_events
        WHERE created_at >= datetime('now', ?)
        GROUP BY device, event
      `).bind(windowOffset).all().catch(() => ({ results: [] })),
      env.DB.prepare(`
        SELECT COALESCE(office, 'unknown') AS office, event, COUNT(*) AS count
        FROM conversion_events
        WHERE created_at >= datetime('now', ?)
        GROUP BY office, event
      `).bind(windowOffset).all().catch(() => ({ results: [] })),
      env.DB.prepare(`
        SELECT COALESCE(source, 'unknown') AS source, event, COUNT(*) AS count
        FROM conversion_events
        WHERE created_at >= datetime('now', ?)
        GROUP BY source, event
      `).bind(windowOffset).all().catch(() => ({ results: [] })),
      env.DB.prepare(`
        WITH per_session AS (
          SELECT session_id,
                 MAX(CASE WHEN event = 'application_search' THEN 1 ELSE 0 END) AS searched,
                 MAX(CASE WHEN event = 'search_match_office' THEN 1 ELSE 0 END) AS matched,
                 MAX(CASE WHEN event = 'watchlist_added' THEN 1 ELSE 0 END) AS saved,
                 MAX(CASE WHEN event = 'alert_telegram_click' THEN 1 ELSE 0 END) AS clicked,
                 MAX(CASE WHEN event = 'alert_telegram_opened' THEN 1 ELSE 0 END) AS handoff,
                 MAX(CASE WHEN event = 'alert_telegram_link_confirmed' THEN 1 ELSE 0 END) AS confirmed
          FROM conversion_events
          WHERE created_at >= datetime('now', ?) AND session_id IS NOT NULL
          GROUP BY session_id
        )
        SELECT COUNT(*) AS sessions,
               COALESCE(SUM(searched), 0) AS searched,
               COALESCE(SUM(CASE WHEN searched = 1 AND matched = 1 THEN 1 ELSE 0 END), 0) AS matched,
               COALESCE(SUM(CASE WHEN searched = 1 AND saved = 1 THEN 1 ELSE 0 END), 0) AS saved,
               COALESCE(SUM(CASE WHEN searched = 1 AND clicked = 1 THEN 1 ELSE 0 END), 0) AS clicked,
               COALESCE(SUM(CASE WHEN searched = 1 AND handoff = 1 THEN 1 ELSE 0 END), 0) AS handoff,
               COALESCE(SUM(CASE WHEN searched = 1 AND confirmed = 1 THEN 1 ELSE 0 END), 0) AS confirmed
        FROM per_session
      `).bind(windowOffset).all().catch(() => ({ results: [] })),
      env.DB.prepare(`
        SELECT COUNT(*) AS total, COUNT(session_id) AS sessioned,
               COUNT(DISTINCT session_id) AS sessions,
               MIN(CASE WHEN session_id IS NOT NULL THEN created_at END) AS coverage_started_at
        FROM conversion_events
        WHERE created_at >= datetime('now', ?)
      `).bind(windowOffset).all().catch(() => ({ results: [] })),
    ]);

    const eventCounts = {};
    const sessionCounts = {};
    for (const row of events.results || []) {
      eventCounts[row.event] = Number(row.count) || 0;
      sessionCounts[row.event] = Number(row.sessions) || 0;
    }
    let previous = null;
    let previousSessions = null;
    const funnel = FUNNEL_STEPS.map((step) => {
      const count = eventCounts[step.event] || 0;
      const sessions = step.serverOnly ? null : (sessionCounts[step.event] || 0);
      const conversionFromPrevious = previous == null
        ? null
        : previous === 0 ? 0 : Number(((count / previous) * 100).toFixed(1));
      const sessionConversionFromPrevious = step.serverOnly || previousSessions == null
        ? null
        : previousSessions === 0 ? 0 : Number(((sessions / previousSessions) * 100).toFixed(1));
      const item = { ...step, count, sessions, conversionFromPrevious, sessionConversionFromPrevious };
      previous = count;
      if (!step.serverOnly) previousSessions = sessions;
      return item;
    });
    const top = funnel[0] ? funnel[0].count : 0;
    const topSessions = funnel[0] ? funnel[0].sessions : 0;
    for (const step of funnel) step.shareOfHomepage = top === 0 ? 0 : Number(((step.count / top) * 100).toFixed(1));
    for (const step of funnel) step.shareOfHomepageSessions = step.sessions == null || topSessions === 0
      ? null
      : Number(((step.sessions / topSessions) * 100).toFixed(1));

    const totalsRow = (totals.results && totals.results[0]) || {};
    const eventTotal = Number(totalsRow.total) || Object.values(eventCounts).reduce((sum, count) => sum + count, 0);
    const sessionedEvents = Number(totalsRow.sessioned) || (events.results || []).reduce((sum, row) => sum + (Number(row.sessioned) || 0), 0);
    const sessions = Number(totalsRow.sessions) || 0;
    const coverageStartedAt = totalsRow.coverage_started_at || null;
    let coverageClientEvents = 0;
    let sessionedClientEvents = 0;
    if (coverageStartedAt) {
      const coverage = await env.DB.prepare(`
        SELECT COUNT(*) AS client_events, COUNT(session_id) AS sessioned_events
        FROM conversion_events
        WHERE created_at >= datetime('now', ?) AND created_at >= ?
          AND event IN (${clientPlaceholders})
      `).bind(windowOffset, coverageStartedAt, ...clientEvents).all().catch(() => ({ results: [] }));
      const coverageRow = (coverage && coverage.results && coverage.results[0]) || {};
      coverageClientEvents = Number(coverageRow.client_events) || 0;
      sessionedClientEvents = Number(coverageRow.sessioned_events) || 0;
    }
    const sessionCoverage = coverageClientEvents
      ? Number(((sessionedClientEvents / coverageClientEvents) * 100).toFixed(1))
      : null;
    const coverageMeetsMinimum = coverageClientEvents >= FUNNEL_MIN_CLIENT_EVENTS;
    const coverageStatus = !coverageMeetsMinimum
      ? 'insufficient'
      : sessionCoverage < FUNNEL_MIN_SESSION_COVERAGE ? 'low' : 'ok';
    const flags = [];
    if (eventTotal > 0 && eventCounts.homepage_view === 0) flags.push('homepage_view is zero while other events exist');
    if (coverageStatus === 'low') flags.push('fewer than half of client events after instrumentation carry a page-session key');
    if (sessions > 0 && eventTotal / sessions > 40) flags.push('event volume per session is unusually high');
    if (eventCounts.application_search && sessionCounts.application_search > sessionCounts.search_started) {
      flags.push('more sessions contain a valid search than a search start');
    }

    const cohortRow = (cohortRows.results && cohortRows.results[0]) || {};
    const cohort = {
      sessions: Number(cohortRow.sessions) || 0,
      searched: Number(cohortRow.searched) || 0,
      matched: Number(cohortRow.matched) || 0,
      saved: Number(cohortRow.saved) || 0,
      clicked: Number(cohortRow.clicked) || 0,
      handoff: Number(cohortRow.handoff) || 0,
      confirmed: Number(cohortRow.confirmed) || 0,
    };

    const noResultOfficeRows = (offices.results || []).filter((row) => row.event === 'search_no_result');
    const noResultSourceRows = (sources.results || []).filter((row) => row.event === 'search_no_result');
    const noResult = {
      total: eventCounts.search_no_result || 0,
      byOffice: countsForEvent(noResultOfficeRows, 'office', 'search_no_result'),
      bySource: countsForEvent(noResultSourceRows, 'source', 'search_no_result'),
      freshness: null,
    };
    if (env.ASSETS) {
      try {
        const report = await loadReportData(env, request);
        noResult.freshness = {};
        for (const office of report.officeList || []) {
          // Same vocabulary as the health API and the public status page:
          // operational answers "was the source read?", publication answers
          // "is the report overdue?". Age alone must not call Abuja "down".
          const health = officeHealth({ ...office, snapshot: SNAPSHOT_OFFICES.has(office.slug) });
          noResult.freshness[office.slug] = {
            status: health.operational,
            statusLabel: health.operationalLabel,
            publicationStatus: health.publication,
            publicationLabel: health.publicationLabel,
            ageDays: daysSince(office.report_date),
            reportDate: office.report_date || null,
          };
        }
      } catch (error) {
        console.warn('Funnel freshness read failed:', error.message);
      }
    }

    return json({
      generatedAt: new Date().toISOString(),
      windowDays,
      events: eventCounts,
      sessions: sessionCounts,
      byDevice: countsBy(devices.results, 'device'),
      byOffice: countsBy(offices.results, 'office'),
      funnel,
      cohort,
      noResult,
      activation: {
        telegramLinked: eventCounts.alert_telegram_linked || 0,
        firstDelivery: eventCounts.alert_first_delivery || 0,
        deliveryFailed: eventCounts.alert_delivery_failed || 0,
        pushGranted: eventCounts.push_permission_granted || 0,
        pushDenied: eventCounts.push_permission_denied || 0,
        pushSubscribed: eventCounts.push_subscribed || 0,
        pushSubscriptionFailed: eventCounts.push_subscription_failed || 0
      },
      health: {
        eventTotal,
        sessionedEvents,
        sessions,
        clientEvents: coverageClientEvents,
        sessionedClientEvents,
        coverageStartedAt,
        coverageMeetsMinimum,
        coverageStatus,
        sessionCoverage,
        eventsPerSession: sessions ? Number((eventTotal / sessions).toFixed(1)) : null,
        flags
      }
    });
  } catch (error) {
    console.error('Conversion funnel error:', error);
    return json({ error: 'Failed to fetch conversion funnel' }, 500);
  }
}

function retentionWindow(env) {
  const days = Math.min(3650, Math.max(1, Math.floor(Number(env.RETENTION_DAYS) || DEFAULT_RETENTION_DAYS)));
  const hours = Math.min(168, Math.max(1, Math.floor(Number(env.RATE_LIMIT_RETENTION_HOURS) || DEFAULT_RATE_LIMIT_RETENTION_HOURS)));
  const apiMetricsDays = Math.min(3650, Math.max(1,
    Math.floor(Number(env.API_METRICS_RETENTION_DAYS) || DEFAULT_API_METRICS_RETENTION_DAYS)));
  const clientErrorDays = Math.min(3650, Math.max(1,
    Math.floor(Number(env.CLIENT_ERROR_RETENTION_DAYS) || DEFAULT_CLIENT_ERROR_RETENTION_DAYS)));
  return { days, hours, apiMetricsDays, clientErrorDays };
}

function changes(result) {
  const raw = result && result.meta ? result.meta.changes : undefined;
  return finiteOrNull(raw);
}

function finiteOrNull(value) {
  if (value === null || value === undefined) return null;
  const count = Number(value);
  return Number.isFinite(count) && count >= 0 ? count : null;
}

function expiredCount(result) {
  return result ? finiteOrNull(result.expired_rows) : null;
}

/** The forms a person writes by hand. The /feedback page stores `feedback`;
 *  `suggestions` is the older contact form and is still read here. */
const FEEDBACK_FORMS = ['feedback', 'suggestions', 'corrections'];

/** Recent hand-written form entries, newest first.
 *
 *  Admin-only. These rows hold a visitor's name and possibly a reply address,
 *  so the response is personalized and must never be cached. */
export async function handleFeedbackEntries(request, env) {
  const auth = await requireAdmin(request, env);
  if (!auth.authorized) return auth.response;
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return json({ error: 'Method not allowed' }, 405);
  }

  const requested = Number(new URL(request.url).searchParams.get('limit'));
  const limit = Number.isFinite(requested) && requested > 0 ? Math.min(200, Math.floor(requested)) : 50;
  const placeholders = FEEDBACK_FORMS.map(() => '?').join(', ');
  const rows = await env.DB.prepare(`
    SELECT id, form, fields, created_at
    FROM submissions
    WHERE form IN (${placeholders})
    ORDER BY id DESC
    LIMIT ?
  `).bind(...FEEDBACK_FORMS, limit).all().catch(() => null);
  if (!rows) return json({ error: 'Could not read feedback entries' }, 500);

  const entries = (rows.results || []).map((row) => {
    let fields = {};
    try {
      fields = JSON.parse(row.fields || '{}') || {};
    } catch {
      fields = {};
    }
    return {
      id: row.id,
      form: row.form,
      topic: fields.topic || (row.form === 'corrections' ? 'data-error' : 'suggestion'),
      name: String(fields.name || '').slice(0, 200),
      email: String(fields.email || '').slice(0, 200),
      message: String(fields.message || fields.suggestion || fields.details || '').slice(0, 5000),
      created_at: row.created_at
    };
  });
  return json({
    entries,
    count: entries.length,
    limit,
    forms: FEEDBACK_FORMS,
    source: 'd1:submissions',
    note: 'Newest first. Timeline rows are excluded; rows are deleted seven days after they arrive.'
  });
}

/** Delete conversion events, expired rate-limit counters and feedback rows
 *  (the /feedback form, older suggestions and corrections) past their
 *  configured retention windows. No timeline submission, alert subscription
 *  or application data is touched.
 *
 *  This is the only place those form rows are pruned. That makes it the
 *  retention guarantee: a prune that only ran when a new form arrived could not
 *  bound the age of anything, because rows stop arriving while old ones remain.
 *  The daily workflow therefore has to authenticate here, using the cron secret
 *  the alert and digest jobs already send. */
export async function handleRetention(request, env) {
  const cronSecret = env.ALERTS_CRON_SECRET || env.SCRAPER_CRON_SECRET;
  const provided = request.headers.get('X-Cron-Secret') || '';
  if (!(cronSecret && provided && tokenMatches(provided, cronSecret))) {
    const auth = await requireAdmin(request, env);
    if (!auth.authorized) return auth.response;
  }
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!env.DB) return json({ ok: false, error: 'Database not configured' }, 503);
  const { days, hours, apiMetricsDays, clientErrorDays } = retentionWindow(env);
  const cutoffMs = Date.now() - hours * 3600000;
  const conversionFilter = "created_at < datetime('now', ?)";
  const rateLimitFilter = 'window_start < ?';
  const apiMetricsFilter = "created_at < datetime('now', ?)";
  const clientErrorFilter = "created_at < datetime('now', ?)";
  let failed = false;
  // Count before deleting so a failed delete still reports what was there.
  // Both statements reuse the same predicate, so they select the same rows.
  const [conversionFound, rateLimitFound, apiMetricsFound, clientErrorsFound, formPrune] = await Promise.all([
    env.DB.prepare(`SELECT COUNT(*) AS expired_rows FROM conversion_events WHERE ${conversionFilter}`)
      .bind(`-${days} days`).first().catch(() => { failed = true; return null; }),
    env.DB.prepare(`SELECT COUNT(*) AS expired_rows FROM rate_limits WHERE ${rateLimitFilter}`)
      .bind(cutoffMs).first().catch(() => { failed = true; return null; }),
    env.DB.prepare(`SELECT COUNT(*) AS expired_rows FROM api_metrics WHERE ${apiMetricsFilter}`)
      .bind(`-${apiMetricsDays} days`).first().catch(() => { failed = true; return null; }),
    env.DB.prepare(`SELECT COUNT(*) AS expired_rows FROM client_errors WHERE ${clientErrorFilter}`)
      .bind(`-${clientErrorDays} days`).first().catch(() => { failed = true; return null; }),
    pruneOldFeedbackRows(env).catch((error) => {
      console.error('feedback retention failed:', error.message);
      return { found: null, deleted: null, ok: false };
    }),
  ]);
  const formResult = formPrune || { found: null, deleted: null, ok: false };
  if (!formResult.ok) failed = true;
  const [conversion, rateLimits, apiMetrics, clientErrors] = await Promise.all([
    env.DB.prepare(`DELETE FROM conversion_events WHERE ${conversionFilter}`)
      .bind(`-${days} days`).run().catch(() => { failed = true; return null; }),
    env.DB.prepare(`DELETE FROM rate_limits WHERE ${rateLimitFilter}`)
      .bind(cutoffMs).run().catch(() => { failed = true; return null; }),
    env.DB.prepare(`DELETE FROM api_metrics WHERE ${apiMetricsFilter}`)
      .bind(`-${apiMetricsDays} days`).run().catch(() => { failed = true; return null; }),
    env.DB.prepare(`DELETE FROM client_errors WHERE ${clientErrorFilter}`)
      .bind(`-${clientErrorDays} days`).run().catch(() => { failed = true; return null; }),
  ]);
  const found = {
    conversionEvents: expiredCount(conversionFound),
    rateLimits: expiredCount(rateLimitFound),
    apiMetrics: expiredCount(apiMetricsFound),
    clientErrors: expiredCount(clientErrorsFound),
    formSubmissions: finiteOrNull(formResult.found),
  };
  const deleted = {
    conversionEvents: changes(conversion),
    rateLimits: changes(rateLimits),
    apiMetrics: changes(apiMetrics),
    clientErrors: changes(clientErrors),
    formSubmissions: finiteOrNull(formResult.deleted),
  };
  // A count or delete that did not return a number is a failure, not a zero.
  // D1 can report a successful DELETE without meta.changes; treating that as
  // null used to let "found 4, deleted unknown" pass as a clean purge.
  if (Object.values(found).some((value) => value === null)
      || Object.values(deleted).some((value) => value === null)) failed = true;
  // A DELETE that removes fewer rows than the pre-delete count is a failed
  // purge, including the silent zero-row case. The count proves those rows
  // existed, so a shortfall must not turn the daily run green.
  if (Object.keys(found).some((table) =>
    found[table] !== null && deleted[table] !== null && deleted[table] < found[table]
  )) failed = true;
  return json({
    ok: !failed,
    found,
    deleted,
    retention: {
      conversionEventDays: days,
      rateLimitHours: hours,
      apiMetricsDays,
      clientErrorDays,
      formSubmissionDays: FEEDBACK_RETENTION_DAYS,
    },
  }, failed ? 500 : 200);
}

export async function handleErrorLogs(request, env) {
  const auth = await requireAdmin(request, env);
  if (!auth.authorized) return auth.response;

  const rows = await env.DB.prepare(`
    SELECT kind, path, created_at
    FROM client_errors
    WHERE created_at >= datetime('now', '-7 days')
    ORDER BY id DESC
    LIMIT 100
  `).all().catch(() => ({ results: [] }));
  const logs = (rows.results || []).map((row) => ({
    kind: row.kind,
    path: row.path,
    created_at: row.created_at
  }));
  return json({
    logs,
    count: logs.length,
    source: 'd1:client_errors',
    configured: true,
    windowDays: 7,
    note: 'Fixed failure kind and page pathname only. Messages, stacks, query strings and application numbers are never stored.'
  });
}

// A fixed seven-day window makes a just-deployed change unmeasurable: the
// window is still mostly pre-deploy rows. Callers may narrow it, bounded the
// same way as the funnel's window.
export function latencyWindowDays(value) {
  const days = Number(value);
  if (!Number.isFinite(days) || days <= 0) return 7;
  return Math.min(90, Math.max(1, Math.round(days)));
}

export async function handleSearchLatency(request, env) {
  const auth = await requireAdmin(request, env);
  if (!auth.authorized) return auth.response;
  try {
    const requested = new URL(request.url).searchParams.get('windowDays');
    const since = new URL(request.url).searchParams.get('since') || '';
    const latency = await searchLatency(env, {
      windowDays: latencyWindowDays(requested),
      targetMs: Number(env.SEARCH_P95_TARGET_MS) || DEFAULT_P95_TARGET_MS,
      since
    });
    return json(latency);
  } catch (error) {
    console.error('Latency query error:', error);
    return json({ error: 'Failed to read search latency' }, 500);
  }
}

export async function handleTriggerScraper(request, env) {
  const auth = await requireAdmin(request, env);
  if (!auth.authorized) return auth.response;
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const parsedBody = await readJsonBody(request);
  if (parsedBody.tooLarge) return json({ error: `Body must be at most ${MAX_JSON_BODY_BYTES} bytes` }, 413);
  if (parsedBody.invalid) return json({ error: 'Invalid JSON' }, 400);
  const body = parsedBody.body;
  const embassy = String(body.embassy || '').trim();
  if (!embassy) return json({ error: 'Embassy required' }, 400);

  const token = env.GITHUB_DISPATCH_TOKEN || env.GITHUB_TOKEN;
  if (!token) {
    return json({
      error: 'GitHub Actions dispatch is not configured',
      hint: 'Set GITHUB_DISPATCH_TOKEN (repo:actions write) to enable the dashboard trigger.'
    }, 503);
  }

  const repo = env.GITHUB_REPO || 'parth-soni-10/Irish-Visa-Tracker';
  const workflow = env.GITHUB_SCRAPE_WORKFLOW || 'scrape.yml';
  const response = await fetch(
    'https://api.github.com/repos/' + repo + '/actions/workflows/' + workflow + '/dispatches',
    {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + token,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'irish-visa-tracker-admin'
      },
      // scrape.yml skips dispatches that do not confirm; this authenticated
      // admin path is allowed to run it.
      body: JSON.stringify({ ref: env.GITHUB_DISPATCH_REF || 'main', inputs: { confirm: 'run' } })
    }
  );
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    return json({
      error: 'GitHub Actions rejected the dispatch',
      status: response.status,
      detail: detail.slice(0, 500)
    }, 502);
  }
  return json({
    success: true,
    message: 'Scraper workflow dispatched for ' + embassy + '.',
    workflow,
    repo
  }, 202);
}

export async function handleAdminTokens(request, env) {
  const auth = await requireAdmin(request, env);
  if (!auth.authorized) return auth.response;

  if (request.method === 'GET') {
    const tokens = await env.DB.prepare(`
      SELECT id, name, created_at, expires_at, last_used_at, revoked
      FROM admin_tokens ORDER BY created_at DESC
    `).all();
    return json({ tokens: tokens.results || [] });
  }

  if (request.method === 'POST') {
    const parsedBody = await readJsonBody(request);
    if (parsedBody.tooLarge) return json({ error: `Body must be at most ${MAX_JSON_BODY_BYTES} bytes` }, 413);
    if (parsedBody.invalid) return json({ error: 'Invalid JSON' }, 400);
    const body = parsedBody.body;
    const name = String(body.name || '').trim().slice(0, 100);
    if (!name) return json({ error: 'Name required' }, 400);
    const days = Math.max(1, Math.min(Number(body.expiresDays) || 90, 3650));
    const token = 'admin_' + crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '');
    const tokenHash = await hashToken(token);
    const id = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + days * 86400000).toISOString();
    await env.DB.prepare(`
      INSERT INTO admin_tokens (id, token_hash, name, expires_at, created_at)
      VALUES (?, ?, ?, ?, datetime('now'))
    `).bind(id, tokenHash, name, expiresAt).run();
    return json({ success: true, id, token, name, expiresAt }, 201);
  }

  if (request.method === 'DELETE') {
    const id = new URL(request.url).searchParams.get('id');
    if (!id) return json({ error: 'ID required' }, 400);
    const result = await env.DB.prepare('UPDATE admin_tokens SET revoked = 1 WHERE id = ?').bind(id).run();
    if (!result.meta || result.meta.changes === 0) return json({ error: 'Token not found' }, 404);
    return json({ success: true });
  }

  return json({ error: 'Method not allowed' }, 405);
}
