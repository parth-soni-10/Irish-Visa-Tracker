/**
 * Standalone uptime monitor and ingestion dispatcher Worker.
 *
 * This is intentionally separate from the Pages project: Pages Functions only
 * offer live tail logs, while a Worker can persist logs in Workers Logs and
 * export them through Workers Logpush. The Worker also owns the clock for jobs
 * GitHub's scheduler can delay: it dispatches the scrape, retention, alert,
 * source-contract and evening Stamp 1G jobs and evaluates a per-office
 * freshness dead-man.
 */
import { logEvent } from '../functions/monitoring.js';
import { sendAlert } from '../tools/alert-webhook.mjs';
import { formatStaleOffice, staleOffices } from '../tools/dead-man.mjs';

const DEFAULT_BASE_URL = 'https://irishvisaupdatetracker.pages.dev';
const DEFAULT_GITHUB_REPO = 'parth-soni-10/Irish-Visa-Tracker';

const MONITOR_CRON = '*/10 * * * *';
const SCRAPE_CRONS = new Set(['30 6 * * 1-5', '0 8 * * 0,2,5,6']);
const RETENTION_CRON = '0 7 * * *';
const ALERTS_CRON = '15 * * * *';
const CONTRACT_CRON = '30 7 * * *';
// GitHub's 18:10 evening slot often lands late or not at all. This fires after
// the archive's ~17:00 capture but before the final 18:00 UTC alert cutoff.
const TRACK_1G_CRON = '30 17 * * *';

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
  const [health, freshness] = await Promise.all([probe(env), probeFreshness(env)]);
  logEvent(health.ok && freshness.ok ? 'info' : 'error', 'monitor_check', {
    health,
    freshness: {
      ok: freshness.ok,
      offices: freshness.offices,
      stale: freshness.stale.map((office) => office.slug)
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

  return { ...health, freshness, ok: health.ok && freshness.ok };
}

async function dispatchWorkflow(env, workflow, inputs = {}) {
  const token = env && env.GITHUB_DISPATCH_TOKEN;
  if (!token) {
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
    throw new Error(`GitHub dispatch ${workflow} returned HTTP ${response.status}${detail ? `: ${detail}` : ''}`);
  }
  logEvent('info', 'workflow_dispatched', { workflow });
  return { ok: true, workflow };
}

async function callCronEndpoint(env, path) {
  const secret = env && (env.ALERTS_CRON_SECRET || env.SCRAPER_CRON_SECRET);
  if (!secret) {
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
    throw new Error(`${path} returned HTTP ${response.status}${text ? `: ${text.slice(0, 300)}` : ''}`);
  }
  logEvent('info', 'cron_endpoint_called', { path });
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
    if (SCRAPE_CRONS.has(cron)) {
      return runAction(env, `dispatch scrape.yml (${cron})`, () =>
        dispatchWorkflow(env, 'scrape.yml', { confirm: 'run' })
      );
    }
    if (cron === RETENTION_CRON) {
      return runAction(env, 'retention purge', () => callCronEndpoint(env, '/api/admin/retention'));
    }
    if (cron === ALERTS_CRON) {
      return runAction(env, 'decision alerts', () => callCronEndpoint(env, '/api/alerts/run'));
    }
    if (cron === CONTRACT_CRON) {
      return runAction(env, 'dispatch source-contract.yml', () =>
        dispatchWorkflow(env, 'source-contract.yml')
      );
    }
    if (cron === TRACK_1G_CRON) {
      return runAction(env, 'dispatch track_1g.yml', () =>
        dispatchWorkflow(env, 'track_1g.yml')
      );
    }
    if (cron === MONITOR_CRON) {
      return runMonitor(env);
    }
    logEvent('warn', 'scheduled_cron_unknown', { cron });
    return runMonitor(env);
  }
};
