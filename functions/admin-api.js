/**
 * Admin API Routes
 *
 * Reads the published JSON snapshots and the D1 tables this project actually
 * creates. The previous implementation queried scraper_logs, embassy_decisions,
 * api_logs and error_logs, none of which exist, so every panel returned 500.
 */

import { sha256 } from './crypto.js';
import { MAX_JSON_BODY_BYTES, readJsonBody } from './_json-body.js';
import { loadReportData } from './report-data.js';
import { searchLatency, DEFAULT_P95_TARGET_MS } from './api-metrics.js';

function hashToken(token) {
  return sha256(String(token || ''));
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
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
  try {
    await env.DB.prepare('SELECT last_used_at FROM admin_tokens LIMIT 1').first();
  } catch {
    await env.DB.prepare('ALTER TABLE admin_tokens ADD COLUMN last_used_at TEXT').run().catch(() => {});
  }
  return true;
}

async function validateAdminToken(env, token) {
  if (!token) return false;
  // Bootstrap access. Rotate this after creating a named token.
  if (env.ADMIN_DASHBOARD_TOKEN && tokenMatches(token, env.ADMIN_DASHBOARD_TOKEN)) return true;
  if (!env.DB) return false;

  const tokenHash = await hashToken(token);
  const record = await env.DB.prepare(`
    SELECT id FROM admin_tokens
    WHERE token_hash = ? AND revoked = 0
      AND (expires_at IS NULL OR expires_at > datetime('now'))
  `).bind(tokenHash).first();
  if (record) {
    env.DB.prepare("UPDATE admin_tokens SET last_used_at = datetime('now') WHERE id = ?")
      .bind(record.id).run().catch(() => {});
  }
  return Boolean(record);
}

async function requireAdmin(request, env) {
  const authHeader = request.headers.get('Authorization') || '';
  if (!authHeader.startsWith('Bearer ')) {
    return { authorized: false, response: json({ error: 'Admin token required' }, 401) };
  }
  if (!(await ensureAdminSchema(env))) {
    return { authorized: false, response: json({ error: 'Database not configured' }, 503) };
  }
  if (!(await validateAdminToken(env, authHeader.slice(7).trim()))) {
    return { authorized: false, response: json({ error: 'Invalid admin token' }, 401) };
  }
  return { authorized: true };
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
      const ageDays = daysSince(office.report_date);
      const status = ageDays == null
        ? (rows.length ? 'healthy' : 'down')
        : ageDays <= 2 ? 'healthy' : ageDays <= 7 ? 'stale' : 'down';
      const fetched = office.fetched_at || null;
      embassies[office.slug] = {
        status,
        lastRun: fetched,
        hoursSinceRun: fetched ? Math.round((Date.now() - new Date(fetched).getTime()) / 360000) / 10 : null,
        reportDate: office.report_date,
        hoursSinceData: ageDays == null ? null : ageDays * 24,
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
      embassies[office.slug] = {
        totalDecisions: rows.length,
        reportedTotal: Number(office.reported_total) || 0,
        completeness: rows.length ? Number(((complete / rows.length) * 100).toFixed(1)) : 0,
        duplicateCount: [...seen.values()].filter((count) => count > 1).length,
        dateRange: min ? { min, max } : null,
        monthlyTrend: trend,
        avgPerMonth: trend.length
          ? Number((trend.reduce((sum, item) => sum + item.count, 0) / trend.length).toFixed(1))
          : 0
      };
    }
    return json({ timestamp: new Date().toISOString(), embassies });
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
  { label: 'Telegram linked', event: 'alert_telegram_linked' },
  { label: 'First alert delivered', event: 'alert_first_delivery' },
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

export async function handleConversionFunnel(request, env) {
  const auth = await requireAdmin(request, env);
  if (!auth.authorized) return auth.response;

  try {
    const windowDays = funnelWindowDays(request);
    const windowOffset = `-${windowDays} days`;
    const [events, devices, offices, totals] = await Promise.all([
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
        SELECT COUNT(*) AS total, COUNT(session_id) AS sessioned,
               COUNT(DISTINCT session_id) AS sessions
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
      const sessions = sessionCounts[step.event] || 0;
      const conversionFromPrevious = previous == null
        ? null
        : previous === 0 ? 0 : Number(((count / previous) * 100).toFixed(1));
      const sessionConversionFromPrevious = previousSessions == null
        ? null
        : previousSessions === 0 ? 0 : Number(((sessions / previousSessions) * 100).toFixed(1));
      const item = { ...step, count, sessions, conversionFromPrevious, sessionConversionFromPrevious };
      previous = count;
      previousSessions = sessions;
      return item;
    });
    const top = funnel[0] ? funnel[0].count : 0;
    const topSessions = funnel[0] ? funnel[0].sessions : 0;
    for (const step of funnel) step.shareOfHomepage = top === 0 ? 0 : Number(((step.count / top) * 100).toFixed(1));
    for (const step of funnel) step.shareOfHomepageSessions = topSessions === 0 ? 0 : Number(((step.sessions / topSessions) * 100).toFixed(1));

    const totalsRow = (totals.results && totals.results[0]) || {};
    const eventTotal = Number(totalsRow.total) || Object.values(eventCounts).reduce((sum, count) => sum + count, 0);
    const sessionedEvents = Number(totalsRow.sessioned) || (events.results || []).reduce((sum, row) => sum + (Number(row.sessioned) || 0), 0);
    const sessions = Number(totalsRow.sessions) || 0;
    const sessionCoverage = eventTotal ? Number(((sessionedEvents / eventTotal) * 100).toFixed(1)) : 0;
    const flags = [];
    if (eventTotal > 0 && eventCounts.homepage_view === 0) flags.push('homepage_view is zero while other events exist');
    if (eventTotal >= 20 && sessionCoverage < 50) flags.push('fewer than half of events carry a page-session key');
    if (sessions > 0 && eventTotal / sessions > 40) flags.push('event volume per session is unusually high');
    if (eventCounts.application_search && sessionCounts.application_search > sessionCounts.search_started) {
      flags.push('more sessions contain a valid search than a search start');
    }

    return json({
      generatedAt: new Date().toISOString(),
      windowDays,
      events: eventCounts,
      sessions: sessionCounts,
      byDevice: countsBy(devices.results, 'device'),
      byOffice: countsBy(offices.results, 'office'),
      funnel,
      activation: {
        telegramLinked: eventCounts.alert_telegram_linked || 0,
        firstDelivery: eventCounts.alert_first_delivery || 0,
        pushGranted: eventCounts.push_permission_granted || 0,
        pushDenied: eventCounts.push_permission_denied || 0
      },
      health: {
        eventTotal,
        sessionedEvents,
        sessions,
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

export async function handleSearchLatency(request, env) {
  const auth = await requireAdmin(request, env);
  if (!auth.authorized) return auth.response;
  try {
    const latency = await searchLatency(env, {
      windowDays: 7,
      targetMs: Number(env.SEARCH_P95_TARGET_MS) || DEFAULT_P95_TARGET_MS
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
