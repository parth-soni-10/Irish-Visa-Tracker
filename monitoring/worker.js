/**
 * Standalone uptime monitor and ingestion dispatcher Worker.
 *
 * This is intentionally separate from the Pages project: Pages Functions only
 * offer live tail logs, while a Worker can persist logs in Workers Logs and
 * export them through Workers Logpush. The Worker also owns the clock for jobs
 * GitHub's scheduler can delay: it dispatches the scrape and source-contract
 * jobs, calls the alert endpoint, evaluates a per-office freshness dead-man
 * and a two-consecutive-day Stamp 1G stale-source check.
 */
import { logEvent } from '../functions/monitoring.js';
import { sendAlert } from '../tools/alert-webhook.mjs';
import {
  formatStaleOffice,
  formatStaleStream,
  formatStaleStamp1G,
  staleOffices,
  staleStreams,
  stamp1gIsStale,
  stamp1gLastVerified,
  stamp1gMissingDays
} from '../tools/dead-man.mjs';

const DEFAULT_BASE_URL = 'https://irishvisaupdatetracker.pages.dev';
const DEFAULT_GITHUB_REPO = 'parth-soni-10/Irish-Visa-Tracker';

const MONITOR_CRON = '*/10 * * * *';
const SCRAPE_CRONS = new Set(['30 6 * * 1-5', '0 8 * * 0,2,5,6']);
const ALERTS_CRON = '15 * * * *';
const CONTRACT_CRON = '30 7 * * *';

const HEARTBEAT_TABLE = `CREATE TABLE IF NOT EXISTS dispatch_heartbeats (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  cron TEXT NOT NULL,
  kind TEXT NOT NULL,
  ref TEXT NOT NULL,
  outcome TEXT NOT NULL,
  detail TEXT
)`;
let heartbeatReady = null;

const EXPECTED_HEARTBEATS = [
  { kind: 'dispatch', ref: 'scrape.yml', max_age_minutes: 50 * 60 },
  { kind: 'dispatch', ref: 'source-contract.yml', max_age_minutes: 26 * 60 },
  { kind: 'endpoint', ref: '/api/alerts/run', max_age_minutes: 75 },
];

async function ensureHeartbeatTable(env) {
  if (!env || !env.DB) throw new Error('DB binding is not configured');
  if (!heartbeatReady) {
    heartbeatReady = env.DB.prepare(HEARTBEAT_TABLE).run().catch((error) => {
      heartbeatReady = null;
      throw error;
    });
  }
  await heartbeatReady;
}

async function recordHeartbeat(env, { cron, kind, ref, outcome, detail = null }) {
  if (!env || !env.DB) {
    logEvent('warn', 'heartbeat_skipped', { reason: 'DB binding is not configured', kind, ref });
    return false;
  }
  try {
    await ensureHeartbeatTable(env);
    await env.DB.prepare(
      'INSERT INTO dispatch_heartbeats (at, cron, kind, ref, outcome, detail) VALUES (?, ?, ?, ?, ?, ?)'
    ).bind(new Date().toISOString(), String(cron || ''), kind, ref, outcome, detail).run();
    return true;
  } catch (error) {
    logEvent('error', 'heartbeat_write_failed', {
      kind,
      ref,
      error: String(error && error.message ? error.message : error).slice(0, 300)
    });
    return false;
  }
}

async function checkHeartbeats(env, now = Date.now()) {
  if (!env || !env.DB) {
    return { ok: true, skipped: 'DB binding is not configured', stale: [] };
  }
  try {
    await ensureHeartbeatTable(env);
    const rows = await env.DB.prepare(
      'SELECT at, kind, ref, outcome FROM dispatch_heartbeats ORDER BY at DESC LIMIT 500'
    ).all();
    const latest = new Map();
    for (const row of rows.results || []) {
      const key = `${row.kind}:${row.ref}`;
      if (!latest.has(key)) latest.set(key, row);
    }
    const stale = [];
    for (const expected of EXPECTED_HEARTBEATS) {
      const row = latest.get(`${expected.kind}:${expected.ref}`);
      if (!row) {
        stale.push({ ...expected, status: 'missing' });
        continue;
      }
      const ageMinutes = (now - Date.parse(row.at)) / 60000;
      if (!Number.isFinite(ageMinutes) || ageMinutes > expected.max_age_minutes) {
        stale.push({ ...expected, status: 'stale', last_at: row.at, age_minutes: Math.round(ageMinutes) });
      } else if (row.outcome === 'failed') {
        stale.push({ ...expected, status: 'failed', last_at: row.at, age_minutes: Math.round(ageMinutes) });
      }
    }
    return { ok: stale.length === 0, stale };
  } catch (error) {
    return { ok: false, error: String(error && error.message ? error.message : error).slice(0, 300), stale: [] };
  }
}

function baseUrl(env) {
  return String((env && env.APP_BASE_URL) || DEFAULT_BASE_URL).replace(/\/+$/, '');
}

function githubRepo(env) {
  return String((env && env.GITHUB_REPO) || DEFAULT_GITHUB_REPO).replace(/^\/+|\/+$/g, '');
}

async function fetchJson(url, env, timeoutMs = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json', 'User-Agent': 'Irish-Visa-Tracker-Monitor/1.0' },
      cf: { cacheTtl: 0 },
      signal: controller.signal
    });
    let payload = null;
    try { payload = await response.json(); } catch { /* non-JSON response */ }
    return { response, payload };
  } finally {
    clearTimeout(timer);
  }
}

async function probe(env) {
  const startedAt = Date.now();
  try {
    const { response, payload } = await fetchJson(baseUrl(env) + '/api/health', env);
    const services = (payload && payload.services) || {};
    const healthy = response.ok
      && payload
      && payload.status === 'healthy'
      && services.database === 'healthy'
      && services.storage === 'healthy';
    return {
      ok: Boolean(healthy),
      status_code: response.status,
      status: payload && payload.status ? payload.status : 'unknown',
      database: services.database || 'unknown',
      storage: services.storage || 'unknown',
      commit: payload && payload.commit ? payload.commit : undefined,
      duration_ms: Date.now() - startedAt
    };
  } catch (error) {
    return {
      ok: false,
      status_code: 0,
      status: 'unreachable',
      error: String(error && error.message ? error.message : error).slice(0, 300),
      duration_ms: Date.now() - startedAt
    };
  }
}

async function probeFreshness(env, now = Date.now()) {
  try {
    const { response, payload } = await fetchJson(baseUrl(env) + '/data/freshness.json', env);
    const generated = payload && Date.parse(payload.generated_at);
    if (!response.ok || !payload || !Array.isArray(payload.offices) || !Number.isFinite(generated)) {
      return {
        ok: false,
        error: `HTTP ${response.status}, freshness file missing generated_at/offices`,
        stale: []
      };
    }
    const stale = staleOffices(payload, now);
    return {
      ok: stale.length === 0,
      generated_at: payload.generated_at,
      offices: payload.offices.length,
      stale,
      message: stale.map((office) => formatStaleOffice(office, now)).join('\n')
    };
  } catch (error) {
    return {
      ok: false,
      error: String(error && error.message ? error.message : error).slice(0, 300),
      stale: []
    };
  }
}

async function probeStamp1G(env, now = Date.now()) {
  try {
    const { response, payload } = await fetchJson(baseUrl(env) + '/data/stamp_1g.json', env);
    if (!response.ok || !Array.isArray(payload)) {
      return {
        ok: false,
        error: `HTTP ${response.status}, stamp_1g.json is missing or not an array`,
        last_verified: null,
        missing_days: null
      };
    }
    const lastVerified = stamp1gLastVerified(payload, now);
    const missingDays = stamp1gMissingDays(payload, now);
    const stale = stamp1gIsStale(payload, now);
    return {
      ok: !stale,
      last_verified: lastVerified,
      missing_days: Number.isFinite(missingDays) ? missingDays : null,
      message: stale ? formatStaleStamp1G(payload, now) : ''
    };
  } catch (error) {
    return {
      ok: false,
      error: String(error && error.message ? error.message : error).slice(0, 300),
      last_verified: null,
      missing_days: null
    };
  }
}

async function probeStreams(env, now = Date.now()) {
  try {
    const { response, payload } = await fetchJson(baseUrl(env) + '/data/stream-freshness.json', env);
    const generated = payload && Date.parse(payload.generated_at);
    if (!response.ok || !payload || !Array.isArray(payload.streams) || !Number.isFinite(generated)) {
      return {
        ok: false,
        error: `HTTP ${response.status}, stream freshness file missing generated_at/streams`,
        stale: []
      };
    }
    const stale = staleStreams(payload, now);
    return {
      ok: stale.length === 0,
      generated_at: payload.generated_at,
      streams: payload.streams.length,
      stale,
      message: stale.map((stream) => formatStaleStream(stream)).join('\n')
    };
  } catch (error) {
    return {
      ok: false,
      error: String(error && error.message ? error.message : error).slice(0, 300),
      stale: []
    };
  }
}

async function notify(env, message) {
  if (!env || !env.ALERT_WEBHOOK_URL) {
    logEvent('warn', 'monitor_alert_skipped', { reason: 'ALERT_WEBHOOK_URL is not configured' });
    return false;
  }
  try {
    await sendAlert(env.ALERT_WEBHOOK_URL, message);
    return true;
  } catch (error) {
    logEvent('error', 'monitor_alert_error', {
      error: String(error && error.message ? error.message : error).slice(0, 300)
    });
    return false;
  }
}

async function runMonitor(env) {
  const startedAt = Date.now();
  const [health, freshness, streams, stamp1g] = await Promise.all([
    probe(env),
    probeFreshness(env),
    probeStreams(env),
    probeStamp1G(env)
  ]);
  const heartbeats = await checkHeartbeats(env);
  logEvent(health.ok && freshness.ok && streams.ok && stamp1g.ok ? 'info' : 'error', 'monitor_check', {
    health,
    freshness: {
      ok: freshness.ok,
      offices: freshness.offices,
      stale: freshness.stale.map((office) => office.slug)
    },
    streams: {
      ok: streams.ok,
      streams: streams.streams,
      stale: streams.stale.map((stream) => stream.id)
    },
    stamp_1g: {
      ok: stamp1g.ok,
      last_verified: stamp1g.last_verified,
      missing_days: stamp1g.missing_days
    },
    duration_ms: Date.now() - startedAt
  });

  const failures = [];
  if (!health.ok) {
    failures.push(
      `health: HTTP ${health.status_code || 'no response'} (${health.status}) ` +
        `database=${health.database || 'unknown'} storage=${health.storage || 'unknown'}`
    );
  }
  if (!freshness.ok) {
    if (freshness.error) failures.push(`freshness: ${freshness.error}`);
    for (const office of freshness.stale || []) failures.push(formatStaleOffice(office));
  }
  if (!streams.ok) {
    if (streams.error) failures.push(`streams: ${streams.error}`);
    for (const stream of streams.stale || []) failures.push(formatStaleStream(stream));
  }
  if (!stamp1g.ok) {
    failures.push(stamp1g.message || `stamp_1g: ${stamp1g.error || 'source is stale'}`);
  }
  if (!heartbeats.ok) {
    if (heartbeats.error) failures.push(`heartbeat: ${heartbeats.error}`);
    for (const item of heartbeats.stale || []) {
      failures.push(`heartbeat ${item.kind}:${item.ref} is ${item.status}`);
    }
  }
  if (failures.length) {
    await notify(
      env,
      [
        'Irish Visa Tracker monitor FAILED',
        `Origin: ${baseUrl(env)}`,
        ...failures.map((failure) => `- ${failure}`)
      ].join('\n')
    );
  }

  return {
    ...health,
    freshness,
    streams,
    stamp_1g: stamp1g,
    heartbeats,
    ok: health.ok && freshness.ok && streams.ok && stamp1g.ok && heartbeats.ok
  };
}

async function dispatchWorkflow(env, workflow, inputs = {}, cron = '') {
  const token = env && env.GITHUB_DISPATCH_TOKEN;
  if (!token) {
    await recordHeartbeat(env, { cron, kind: 'dispatch', ref: workflow, outcome: 'failed', detail: 'GITHUB_DISPATCH_TOKEN is not configured' });
    throw new Error('GITHUB_DISPATCH_TOKEN is not configured');
  }
  const response = await fetch(
    `https://api.github.com/repos/${githubRepo(env)}/actions/workflows/${workflow}/dispatches`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'Content-Type': 'application/json',
        'User-Agent': 'Irish-Visa-Tracker-Monitor/1.0'
      },
      body: JSON.stringify({
        ref: String((env && env.GITHUB_REF) || 'main'),
        inputs
      })
    }
  );
  if (!response.ok) {
    const detail = (await response.text().catch(() => '')).slice(0, 500);
    await recordHeartbeat(env, { cron, kind: 'dispatch', ref: workflow, outcome: 'failed', detail });
    throw new Error(`GitHub dispatch ${workflow} returned HTTP ${response.status}${detail ? `: ${detail}` : ''}`);
  }
  logEvent('info', 'workflow_dispatched', { workflow });
  await recordHeartbeat(env, { cron, kind: 'dispatch', ref: workflow, outcome: 'success' });
  return { ok: true, workflow };
}

async function callCronEndpoint(env, path, cron = '') {
  const secret = env && (env.ALERTS_CRON_SECRET || env.SCRAPER_CRON_SECRET);
  if (!secret) {
    await recordHeartbeat(env, { cron, kind: 'endpoint', ref: path, outcome: 'failed', detail: 'ALERTS_CRON_SECRET / SCRAPER_CRON_SECRET is not configured' });
    throw new Error('ALERTS_CRON_SECRET / SCRAPER_CRON_SECRET is not configured');
  }
  const response = await fetch(baseUrl(env) + path, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Cron-Secret': secret,
      'User-Agent': 'Irish-Visa-Tracker-Monitor/1.0'
    }
  });
  const text = await response.text().catch(() => '');
  let payload = null;
  try { payload = JSON.parse(text); } catch { /* non-JSON response */ }
  if (!response.ok || !payload || payload.ok !== true) {
    await recordHeartbeat(env, { cron, kind: 'endpoint', ref: path, outcome: 'failed', detail: text.slice(0, 300) });
    throw new Error(`${path} returned HTTP ${response.status}${text ? `: ${text.slice(0, 300)}` : ''}`);
  }
  logEvent('info', 'cron_endpoint_called', { path });
  await recordHeartbeat(env, { cron, kind: 'endpoint', ref: path, outcome: 'success' });
  return { ok: true, path };
}

async function runAction(env, label, action) {
  try {
    return await action();
  } catch (error) {
    const message = String(error && error.message ? error.message : error).slice(0, 500);
    logEvent('error', 'scheduled_action_failed', { action: label, error: message });
    await notify(env, `Irish Visa Tracker scheduled action FAILED\n- ${label}: ${message}`);
    return { ok: false, error: message };
  }
}

export default {
  async scheduled(controller, env) {
    const cron = String((controller && controller.cron) || '');
    await recordHeartbeat(env, { cron, kind: 'invocation', ref: cron, outcome: 'started' });
    if (SCRAPE_CRONS.has(cron)) {
      return runAction(env, `dispatch scrape.yml (${cron})`, () =>
        dispatchWorkflow(env, 'scrape.yml', { confirm: 'run' }, cron)
      );
    }
    if (cron === ALERTS_CRON) {
      return runAction(env, 'decision alerts', () => callCronEndpoint(env, '/api/alerts/run', cron));
    }
    if (cron === CONTRACT_CRON) {
      return runAction(env, 'dispatch source-contract.yml', () =>
        dispatchWorkflow(env, 'source-contract.yml', {}, cron)
      );
    }
    if (cron === MONITOR_CRON) {
      return runMonitor(env);
    }
    logEvent('warn', 'scheduled_cron_unknown', { cron });
    return runMonitor(env);
  },

  async fetch(request, env) {
    const secret = env && env.MONITOR_READ_SECRET;
    if (!secret || request.headers.get('X-Monitor-Secret') !== secret) {
      return new Response('Not found', { status: 404 });
    }
    if (new URL(request.url).pathname !== '/heartbeats') {
      return new Response('Not found', { status: 404 });
    }
    if (!env.DB) return Response.json({ error: 'DB binding is not configured' }, { status: 503 });
    await ensureHeartbeatTable(env);
    const rows = await env.DB.prepare(
      'SELECT at, cron, kind, ref, outcome, detail FROM dispatch_heartbeats ORDER BY at DESC LIMIT 100'
    ).all();
    return Response.json({ heartbeats: rows.results || [], checked_at: new Date().toISOString() });
  }
};
