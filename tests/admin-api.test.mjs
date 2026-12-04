/**
 * Admin API contract tests.
 *
 *   node --test tests/admin-api.test.mjs
 *
 * The admin surface uses its own bearer token: named tokens are hashed at
 * rest, revocation is immediate, and the metrics endpoint never throws when an
 * optional table is absent.
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import {
  handleAdminTokens,
  handleConversionFunnel,
  handleErrorLogs,
  handleFeedbackEntries,
  handleRetention,
  handleSystemMetrics
} from '../functions/admin-api.js';
import { sha256 } from '../functions/crypto.js';

const hashToken = (token) => sha256(String(token || ''));

const ROOT = new URL('../', import.meta.url);
const BOOTSTRAP = 'bootstrap-admin-token';

function request(path, options = {}) {
  return new Request('https://tracker.test' + path, options);
}

function authHeader(token) {
  return { Authorization: 'Bearer ' + token };
}

/** Small stateful D1 stand-in for the admin tables and metric queries. */
function adminDB({ failDeletes = false, zeroDeleteTables = [], partialDeleteTables = [],
  missingDeleteChangesTables = [], missingCountTables = [], authFailures = 0 } = {}) {
  const tokens = new Map();
  const audits = [];
  const deletes = [];
  const reads = [];
  return {
    tokens,
    deletes,
    reads,
    audits,
    prepare(sql) {
      const statement = {
        args: [],
        bind(...args) { this.args = args; return this; },
        async first() {
          if (/SELECT COUNT\(\*\) AS expired_rows/.test(sql)) reads.push({ sql, args: this.args });
          if (missingCountTables.some((table) => sql.includes(`FROM ${table} `))) return {};
          if (/SELECT COUNT\(\*\) AS expired_rows FROM conversion_events/.test(sql)) return { expired_rows: 4 };
          if (/SELECT COUNT\(\*\) AS expired_rows FROM rate_limits/.test(sql)) return { expired_rows: 2 };
          if (/SELECT COUNT\(\*\) AS expired_rows FROM api_metrics/.test(sql)) return { expired_rows: 5 };
          if (/SELECT COUNT\(\*\) AS expired_rows FROM client_errors/.test(sql)) return { expired_rows: 6 };
          if (/SELECT COUNT\(\*\) AS expired_rows FROM submissions/.test(sql)) return { expired_rows: 3 };
          if (/SELECT last_used_at FROM admin_tokens/.test(sql)) return { last_used_at: null };
          if (/INSERT INTO rate_limits/.test(sql) && /RETURNING count/.test(sql)) return { count: authFailures + 1 };
          if (/FROM telegram_subscriptions/.test(sql)) return { total: 3, active: 2 };
          if (/FROM admin_tokens\s+WHERE token_hash/.test(sql)) {
            const record = [...tokens.values()].find((item) => item.token_hash === this.args[0]);
            return record && !record.revoked ? { id: record.id } : null;
          }
          return { count: 0 };
        },
        async all() {
          if (/FROM admin_tokens ORDER BY created_at DESC/.test(sql)) {
            return { results: [...tokens.values()].map(({ token_hash, ...rest }) => rest) };
          }
          if (/COALESCE\(device/.test(sql)) {
            return { results: [{ device: 'mobile', event: 'homepage_view', count: 10 }, { device: 'desktop', event: 'homepage_view', count: 5 }] };
          }
          if (/COALESCE\(office/.test(sql)) {
            return { results: [
              { office: 'new-delhi', event: 'application_search', count: 4 },
              { office: 'all', event: 'application_search', count: 6 },
              { office: 'new-delhi', event: 'search_no_result', count: 3 },
              { office: 'all', event: 'search_no_result', count: 6 }
            ] };
          }
          if (/COALESCE\(source/.test(sql)) {
            return { results: [{ source: 'lookup_empty', event: 'search_no_result', count: 3 }] };
          }
          if (/WITH per_session/.test(sql)) {
            return { results: [{ sessions: 8, searched: 6, matched: 4, saved: 3, clicked: 2, handoff: 1, confirmed: 1 }] };
          }
          if (/AS client_events/.test(sql)) {
            return { results: [{ client_events: 30, sessioned_events: 24 }] };
          }
          if (/AS total/.test(sql) && /session_id/.test(sql)) {
            return { results: [{ total: 37, sessioned: 25, sessions: 8, coverage_started_at: '2026-11-27 10:00:00' }] };
          }
          if (/FROM conversion_events/.test(sql)) {
            return { results: [
              { event: 'homepage_view', count: 15, sessioned: 12, sessions: 6 },
              { event: 'search_started', count: 9, sessioned: 7, sessions: 5 },
              { event: 'application_search', count: 10, sessioned: 6, sessions: 4 },
              { event: 'search_no_result', count: 3, sessioned: 3, sessions: 3 },
              { event: 'alert_telegram_click', count: 2, sessioned: 0, sessions: 0 },
              { event: 'alert_telegram_opened', count: 1, sessioned: 0, sessions: 0 }
            ] };
          }
          if (/FROM submissions/.test(sql)) {
            return { results: [
              { id: 12, form: 'feedback', fields: JSON.stringify({ topic: 'complaint', name: 'A', email: 'a@example.com', message: 'Late report.' }), created_at: '2026-11-30 11:00:00' },
              { id: 9, form: 'suggestions', fields: JSON.stringify({ name: 'B', message: 'Add CSV.' }), created_at: '2026-11-29 09:00:00' }
            ] };
          }
          return { results: [] };
        },
        async run() {
          if (failDeletes && /^DELETE/.test(sql.trim())) throw new Error('D1 delete failed');
          if (missingDeleteChangesTables.some((table) => sql.includes(`DELETE FROM ${table} `))) {
            deletes.push({ sql, args: this.args });
            return { success: true };
          }
          if (zeroDeleteTables.some((table) => sql.includes(`DELETE FROM ${table} `))) {
            deletes.push({ sql, args: this.args });
            return { meta: { changes: 0 } };
          }
          if (partialDeleteTables.some((table) => sql.includes(`DELETE FROM ${table} `))) {
            deletes.push({ sql, args: this.args });
            return { meta: { changes: 1 } };
          }
          if (/CREATE TABLE|CREATE INDEX|ALTER TABLE/.test(sql)) return { success: true };
          if (/DELETE FROM conversion_events/.test(sql)) {
            deletes.push({ sql, args: this.args });
            return { meta: { changes: 4 } };
          }
          if (/DELETE FROM rate_limits/.test(sql)) {
            deletes.push({ sql, args: this.args });
            return { meta: { changes: 2 } };
          }
          if (/DELETE FROM api_metrics/.test(sql)) {
            deletes.push({ sql, args: this.args });
            return { meta: { changes: 5 } };
          }
          if (/DELETE FROM client_errors/.test(sql)) {
            deletes.push({ sql, args: this.args });
            return { meta: { changes: 6 } };
          }
          if (/DELETE FROM submissions/.test(sql)) {
            deletes.push({ sql, args: this.args });
            return { meta: { changes: 3 } };
          }
          if (/INSERT INTO admin_tokens/.test(sql)) {
            const [id, token_hash, name, expires_at] = this.args;
            tokens.set(id, { id, token_hash, name, expires_at, revoked: 0, last_used_at: null });
            return { success: true };
          }
          if (/UPDATE admin_tokens SET last_used_at/.test(sql)) return { success: true };
          if (/INSERT INTO admin_audit/.test(sql)) { audits.push({ sql, args: this.args }); return { success: true }; }
          if (/DELETE FROM admin_audit/.test(sql)) { audits.push({ sql, args: this.args }); return { meta: { changes: 0 } }; }
          if (/UPDATE admin_tokens SET revoked = 1/.test(sql)) {
            const record = tokens.get(this.args[0]);
            if (record) record.revoked = 1;
            return { meta: { changes: record ? 1 : 0 } };
          }
          return { success: true };
        }
      };
      return statement;
    }
  };
}

/** Serve the committed data files without a network request. */
function stubFetch() {
  const original = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const raw = input instanceof URL ? input.href : (typeof input === 'string' ? input : input.url);
    const url = new URL(raw, 'https://tracker.test');
    try {
      const body = await readFile(new URL('.' + url.pathname, ROOT), 'utf8');
      return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } });
    } catch {
      return new Response('not found', { status: 404 });
    }
  };
  return () => { globalThis.fetch = original; };
}

function env(extra = {}) {
  return { ADMIN_DASHBOARD_TOKEN: BOOTSTRAP, DB: adminDB(), ...extra };
}

test("admin endpoints reject a missing or invalid bearer token (+2 more)", async () => {
  await (async () => {
  const missing = await handleSystemMetrics(request('/api/admin/metrics'), env());
  assert.equal(missing.status, 401);

  const wrong = await handleSystemMetrics(
    request('/api/admin/metrics', { headers: authHeader('wrong') }),
    env()
  );
  assert.equal(wrong.status, 401);

  const noDb = await handleSystemMetrics(
    request('/api/admin/metrics', { headers: authHeader(BOOTSTRAP) }),
    { ADMIN_DASHBOARD_TOKEN: BOOTSTRAP }
  );
  assert.equal(noDb.status, 503);
})();
  await (async () => {
  const restore = stubFetch();
  try {
    const response = await handleSystemMetrics(
      request('/api/admin/metrics', { headers: authHeader(BOOTSTRAP) }),
      env()
    );
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.subscriptions.telegram.active, 2);
    assert.equal(body.product.conversions.alert_telegram_click, 2);
    assert.equal(body.product.conversions.alert_telegram_opened, 1);
    assert.ok(body.dataVolume.visa_decisions > 0);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
  } finally {
    restore();
  }
})();
  await (async () => {
  const response = await handleConversionFunnel(
    request('/api/admin/funnel', { headers: authHeader(BOOTSTRAP) }),
    env()
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.windowDays, 30);
  assert.equal(body.funnel[0].event, 'homepage_view');
  assert.equal(body.funnel[0].count, 15);
  assert.equal(body.funnel[2].count, 10);
  assert.equal(body.funnel[2].conversionFromPrevious, 111.1);
  assert.ok(body.funnel.some((step) => step.event === 'alert_cta_view'));
  assert.equal(body.byDevice.mobile.homepage_view, 10);
  assert.equal(body.byOffice['new-delhi'].application_search, 4);
  assert.ok(body.funnel.every((step) => typeof step.shareOfHomepage === 'number'));
  assert.equal(body.funnel[0].sessions, 6);
  assert.equal(body.health.sessionCoverage, 80);
  assert.equal(body.health.clientEvents, 30);
  assert.equal(body.health.coverageStatus, 'ok');
  assert.equal(body.health.sessions, 8);
  assert.equal(body.cohort.searched, 6);
  assert.equal(body.cohort.confirmed, 1);
  assert.equal(body.noResult.total, 3);
  assert.equal(body.noResult.byOffice['all'], 6);
})();
});

test("a failed retention delete returns 500 and reports what it found", async () => {
  const environment = { ...env(), DB: adminDB({ failDeletes: true }) };
  const response = await handleRetention(
    request('/api/admin/retention', { method: 'POST', headers: authHeader(BOOTSTRAP) }),
    environment
  );
  assert.equal(response.status, 500);
  const body = await response.json();
  assert.equal(body.ok, false);
  // The delete failed, so it reports null; the count taken before the delete
  // proves those rows existed instead of the null looking like a clean run.
  assert.deepEqual(body.found, { conversionEvents: 4, rateLimits: 2, apiMetrics: 5, clientErrors: 6, formSubmissions: 3 });
  assert.deepEqual(body.deleted, { conversionEvents: null, rateLimits: null, apiMetrics: null, clientErrors: null, formSubmissions: null });
});

test("one expired table with zero deleted fails the retention run", async () => {
  const environment = { ...env(), DB: adminDB({ zeroDeleteTables: ['conversion_events'] }) };
  const response = await handleRetention(
    request('/api/admin/retention', { method: 'POST', headers: authHeader(BOOTSTRAP) }),
    environment
  );
  assert.equal(response.status, 500);
  const body = await response.json();
  assert.equal(body.ok, false);
  assert.deepEqual(body.found, { conversionEvents: 4, rateLimits: 2, apiMetrics: 5, clientErrors: 6, formSubmissions: 3 });
  assert.deepEqual(body.deleted, { conversionEvents: 0, rateLimits: 2, apiMetrics: 5, clientErrors: 6, formSubmissions: 3 });
});

test("a partial retention delete fails the run", async () => {
  const environment = { ...env(), DB: adminDB({ partialDeleteTables: ['rate_limits'] }) };
  const response = await handleRetention(
    request('/api/admin/retention', { method: 'POST', headers: authHeader(BOOTSTRAP) }),
    environment
  );
  assert.equal(response.status, 500);
  const body = await response.json();
  assert.equal(body.ok, false);
  assert.deepEqual(body.found, { conversionEvents: 4, rateLimits: 2, apiMetrics: 5, clientErrors: 6, formSubmissions: 3 });
  assert.deepEqual(body.deleted, { conversionEvents: 4, rateLimits: 1, apiMetrics: 5, clientErrors: 6, formSubmissions: 3 });
});

test("a count without expired_rows fails the retention run", async () => {
  const environment = { ...env(), DB: adminDB({ missingCountTables: ['rate_limits'] }) };
  const response = await handleRetention(
    request('/api/admin/retention', { method: 'POST', headers: authHeader(BOOTSTRAP) }),
    environment
  );
  assert.equal(response.status, 500);
  const body = await response.json();
  assert.equal(body.ok, false);
  assert.deepEqual(body.found, { conversionEvents: 4, rateLimits: null, apiMetrics: 5, clientErrors: 6, formSubmissions: 3 });
  assert.deepEqual(body.deleted, { conversionEvents: 4, rateLimits: 2, apiMetrics: 5, clientErrors: 6, formSubmissions: 3 });
});

test("a delete without meta.changes fails the retention run", async () => {
  const environment = { ...env(), DB: adminDB({ missingDeleteChangesTables: ['conversion_events'] }) };
  const response = await handleRetention(
    request('/api/admin/retention', { method: 'POST', headers: authHeader(BOOTSTRAP) }),
    environment
  );
  assert.equal(response.status, 500);
  const body = await response.json();
  assert.equal(body.ok, false);
  assert.deepEqual(body.found, { conversionEvents: 4, rateLimits: 2, apiMetrics: 5, clientErrors: 6, formSubmissions: 3 });
  assert.deepEqual(body.deleted, { conversionEvents: null, rateLimits: 2, apiMetrics: 5, clientErrors: 6, formSubmissions: 3 });
});

test("retention count and delete predicates stay aligned", async () => {
  const environment = env();
  const response = await handleRetention(
    request('/api/admin/retention', { method: 'POST', headers: authHeader(BOOTSTRAP) }),
    environment
  );
  assert.equal(response.status, 200);

  const predicate = (sql) => {
    const index = sql.indexOf(' WHERE ');
    assert.notEqual(index, -1, 'retention query has a predicate');
    return sql.slice(index);
  };
  for (const table of ['conversion_events', 'rate_limits', 'api_metrics', 'client_errors', 'submissions']) {
    const count = environment.DB.reads.find(({ sql }) => /^SELECT COUNT/.test(sql.trim()) && sql.includes(`FROM ${table} `));
    const deleteQuery = environment.DB.deletes.find(({ sql }) => /^DELETE/.test(sql.trim()) && sql.includes(`FROM ${table} `));
    assert.ok(count, `${table} count query`);
    assert.ok(deleteQuery, `${table} delete query`);
    assert.equal(predicate(count.sql), predicate(deleteQuery.sql), `${table} predicate matches`);
    assert.deepEqual(count.args, deleteQuery.args, `${table} bind values match`);
  }
});

test("retention deletes aggregate rows and week-old form entries (+2 more)", async () => {
  await (async () => {
  const environment = env();
  const response = await handleRetention(
    request('/api/admin/retention', { method: 'POST', headers: authHeader(BOOTSTRAP) }),
    environment
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.deepEqual(body.found, { conversionEvents: 4, rateLimits: 2, apiMetrics: 5, clientErrors: 6, formSubmissions: 3 });
  assert.deepEqual(body.deleted, { conversionEvents: 4, rateLimits: 2, apiMetrics: 5, clientErrors: 6, formSubmissions: 3 });
  assert.equal(body.retention.conversionEventDays, 180);
  assert.equal(body.retention.apiMetricsDays, 90);
  assert.equal(body.retention.clientErrorDays, 30);
  assert.equal(body.retention.formSubmissionDays, 7);
  assert.equal(environment.DB.deletes.length, 5);
  const deletedSql = environment.DB.deletes.map((entry) => entry.sql);
  assert.ok(deletedSql.some((sql) => /DELETE FROM conversion_events/.test(sql)));
  assert.ok(deletedSql.some((sql) => /DELETE FROM rate_limits/.test(sql)));
  assert.ok(deletedSql.some((sql) => /DELETE FROM api_metrics/.test(sql)));
  assert.ok(deletedSql.some((sql) => /DELETE FROM client_errors/.test(sql)));
  assert.ok(deletedSql.some((sql) => /DELETE FROM submissions/.test(sql)));
  assert.ok(!deletedSql.some((sql) => /timelines/.test(sql)));
})();

  await (async () => {
  // The scheduled workflow has no admin token. Without this path the seven-day
  // window would only hold while the endpoint happened to be called by hand.
  const environment = { ...env(), SCRAPER_CRON_SECRET: 'retention-cron-secret' };
  const response = await handleRetention(
    request('/api/admin/retention', { method: 'POST', headers: { 'X-Cron-Secret': 'retention-cron-secret' } }),
    environment
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.deleted.formSubmissions, 3);

  const wrong = await handleRetention(
    request('/api/admin/retention', { method: 'POST', headers: { 'X-Cron-Secret': 'wrong-secret' } }),
    environment
  );
  assert.equal(wrong.status, 401);
})();

  await (async () => {
  const response = await handleConversionFunnel(
    request('/api/admin/funnel?days=7', { headers: authHeader(BOOTSTRAP) }),
    env()
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.windowDays, 7);

  const bounded = await handleConversionFunnel(
    request('/api/admin/funnel?days=365', { headers: authHeader(BOOTSTRAP) }),
    env()
  );
  assert.equal((await bounded.json()).windowDays, 90);
})();
  await (async () => {
  const restore = stubFetch();
  try {
    const environment = env();
    const createdResponse = await handleAdminTokens(
      request('/api/admin/tokens', {
        method: 'POST',
        headers: { ...authHeader(BOOTSTRAP), 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'on-call laptop', expiresDays: 30 })
      }),
      environment
    );
    assert.equal(createdResponse.status, 201);
    const created = await createdResponse.json();
    assert.match(created.token, /^admin_[a-z0-9]+$/);
    assert.notEqual(environment.DB.tokens.get(created.id).token_hash, created.token);
    assert.equal(environment.DB.tokens.get(created.id).token_hash, await hashToken(created.token));

    const listedResponse = await handleAdminTokens(
      request('/api/admin/tokens', { headers: authHeader(created.token) }),
      environment
    );
    assert.equal(listedResponse.status, 200);
    const listed = await listedResponse.json();
    assert.equal(listed.tokens.length, 1);
    assert.equal(listed.tokens[0].name, 'on-call laptop');

    const revokedResponse = await handleAdminTokens(
      request('/api/admin/tokens?id=' + encodeURIComponent(created.id), {
        method: 'DELETE',
        headers: authHeader(created.token)
      }),
      environment
    );
    assert.equal(revokedResponse.status, 200);

    const afterRevoke = await handleSystemMetrics(
      request('/api/admin/metrics', { headers: authHeader(created.token) }),
      environment
    );
    assert.equal(afterRevoke.status, 401);
  } finally {
    restore();
  }
})();
});

test('recent feedback entries are admin-only and newest first', async () => {
  const missing = await handleFeedbackEntries(request('/api/admin/feedback'), env());
  assert.equal(missing.status, 401);

  const response = await handleFeedbackEntries(
    request('/api/admin/feedback?limit=2', { headers: authHeader(BOOTSTRAP) }),
    env()
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  const body = await response.json();
  assert.equal(body.count, 2);
  assert.equal(body.limit, 2);
  assert.deepEqual(body.forms, ['feedback', 'suggestions', 'corrections']);
  assert.equal(body.entries[0].form, 'feedback');
  assert.equal(body.entries[0].topic, 'complaint');
  assert.equal(body.entries[0].email, 'a@example.com');
  assert.match(body.entries[0].message, /Late report/);
  assert.equal(body.entries[1].topic, 'suggestion');
  assert.match(body.note, /seven days/);
});

test('the error endpoint reads the privacy-light client error table', async () => {
  const response = await handleErrorLogs(
    request('/api/admin/errors', { headers: authHeader(BOOTSTRAP) }),
    env()
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.configured, true);
  assert.equal(body.source, 'd1:client_errors');
  assert.deepEqual(body.logs, []);
  assert.match(body.note, /never stored/);
});

test('a rejected admin token below the failure limit still returns 401', async () => {
  const db = adminDB({ authFailures: 3 });
  const response = await handleSystemMetrics(
    request('/api/admin/metrics', { headers: authHeader('wrong') }),
    { ...env(), DB: db }
  );
  assert.equal(response.status, 401);
  const body = await response.json();
  assert.equal(body.error, 'Invalid admin token');
});

test('failed admin tokens are throttled with a Retry-After header', async () => {
  const db = adminDB({ authFailures: 10 });
  const response = await handleSystemMetrics(
    request('/api/admin/metrics', { headers: authHeader('wrong') }),
    { ...env(), DB: db }
  );
  assert.equal(response.status, 429);
  assert.ok(Number(response.headers.get('Retry-After')) >= 1, '429 carries a retry hint');
  const body = await response.json();
  assert.equal(body.error, 'Too many failed admin attempts');
  const denied = db.audits.filter((entry) => /INSERT INTO admin_audit/.test(entry.sql));
  assert.equal(denied.length, 1);
  assert.equal(denied[0].args[0], '/api/admin/metrics');
  assert.equal(denied[0].args[2], 'denied');
});

test('an accepted admin request records the route and token identity', async () => {
  const db = adminDB();
  const response = await handleSystemMetrics(
    request('/api/admin/metrics', { headers: authHeader(BOOTSTRAP) }),
    { ...env(), DB: db }
  );
  assert.equal(response.status, 200);
  const allowed = db.audits.filter((entry) => /INSERT INTO admin_audit/.test(entry.sql));
  assert.equal(allowed.length, 1);
  assert.deepEqual(allowed[0].args.slice(0, 4), ['/api/admin/metrics', 'GET', 'allowed', 'bootstrap']);
  assert.equal(allowed[0].args[4], 'unknown', 'no CF header in the fixture');
});
