/**
 * Idempotency and concurrent double-fire regression tests.
 *
 * Every write path is fired twice in the same tick against a real SQLite
 * database shaped by the production migrations (not a stub that ignores SQL),
 * with the outbound provider delayed so the two requests genuinely overlap.
 * The assertions check the real rows, counters and provider calls: one row,
 * one message, one email, no lost rate-limit increments.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { ensureSchema, resetSchemaCache, runMigrations } from '../functions/_lib/data/db-schema.js';
import { checkRateLimit } from '../functions/_lib/data/rate-limit.js';
import router from '../functions/_lib/core/_router.js';
import { handleEmailAlert } from '../functions/_lib/http/email-alerts.js';
import { handleEvents } from '../functions/_lib/http/events.js';
import { handleClientError } from '../functions/_lib/http/client-errors.js';
import { handleAlertsRun } from '../functions/_lib/http/alerts-run.js';
import { handleTelegramBroadcast } from '../functions/_lib/telegram/telegram-broadcast.js';
import { handleTelegramStart, handleTelegramWebhook } from '../functions/_lib/telegram/telegram.js';
import { handleReports } from '../functions/_lib/content/reports.js';
import { buildOfficialFeed } from '../functions/_lib/content/official-feed.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CRON = 'idempotency-secret';

function sqliteD1() {
  const raw = new DatabaseSync(':memory:');
  return {
    raw,
    prepare(sql) {
      let args = [];
      const statement = {
        bind(...values) { args = values; return statement; },
        async run() {
          const info = raw.prepare(sql).run(...args);
          return {
            success: true,
            meta: {
              changes: Number(info && info.changes) || 0,
              last_row_id: Number(info && info.lastInsertRowid) || 0
            }
          };
        },
        async all() { return { results: raw.prepare(sql).all(...args) }; },
        async first() { return raw.prepare(sql).get(...args) ?? null; }
      };
      return statement;
    }
  };
}

async function freshDb() {
  resetSchemaCache();
  const db = sqliteD1();
  await runMigrations(db);
  return db;
}

function diskAssets() {
  return {
    async fetch(input) {
      const pathname = new URL(typeof input === 'string' ? input : input.url, 'https://tracker.test').pathname;
      const file = path.join(ROOT, pathname.replace(/^\//, ''));
      try {
        return new Response(fs.readFileSync(file));
      } catch {
        return new Response('missing', { status: 404 });
      }
    }
  };
}

function jsonAssets(files) {
  return {
    async fetch(input) {
      const pathname = new URL(typeof input === 'string' ? input : input.url, 'https://tracker.test').pathname;
      const value = files[pathname];
      if (value === undefined) return new Response('missing', { status: 404 });
      return new Response(JSON.stringify(value), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
  };
}

async function withFetch(handler, run) {
  const original = globalThis.fetch;
  globalThis.fetch = async (input, options = {}) => handler(String(input), options);
  try {
    return await run();
  } finally {
    globalThis.fetch = original;
  }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function hostIs(input, host) {
  try {
    return new URL(String(input)).hostname === host;
  } catch {
    return false;
  }
}

test('concurrent identical form posts store one row and send one notification', async () => {
  const db = await freshDb();
  db.raw.prepare('INSERT INTO feedback_notify_chats (chat_id) VALUES (?)').run('123456789');
  const env = { DB: db, ASSETS: diskAssets(), TELEGRAM_BOT_TOKEN: '123:abc' };
  const sent = [];
  await withFetch(async (url, options) => {
    if (!hostIs(url, 'api.telegram.org')) return new Response('not found', { status: 404 });
    sent.push(JSON.parse(options.body));
    await delay(10);
    return new Response(JSON.stringify({ ok: true, result: { message_id: sent.length } }), { status: 200 });
  }, async () => {
    const body = new URLSearchParams({
      'form-name': 'suggestions',
      name: 'Double Fire',
      suggestion: 'One stored suggestion, not two.',
      submission_id: 'form-token-123456'
    }).toString();
    const request = () => new Request('https://tracker.test/contact', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
        'CF-Connecting-IP': '203.0.113.10'
      },
      body
    });
    const [a, b] = await Promise.all([router.fetch(request(), env), router.fetch(request(), env)]);
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
  });
  assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM submissions').get().n, 1);
  assert.equal(sent.length, 1, 'the duplicate form post must not send a second Telegram DM');
});

test('concurrent tokenless duplicate form posts also store one row', async () => {
  const db = await freshDb();
  db.raw.prepare('INSERT INTO feedback_notify_chats (chat_id) VALUES (?)').run('123456789');
  const env = { DB: db, ASSETS: diskAssets(), TELEGRAM_BOT_TOKEN: '123:abc' };
  const sent = [];
  await withFetch(async (url, options) => {
    if (!hostIs(url, 'api.telegram.org')) return new Response('not found', { status: 404 });
    sent.push(JSON.parse(options.body));
    await delay(10);
    return new Response(JSON.stringify({ ok: true, result: { message_id: sent.length } }), { status: 200 });
  }, async () => {
    const body = new URLSearchParams({
      'form-name': 'feedback',
      name: 'No JS Double',
      topic: 'suggestion',
      message: 'No hidden token was sent.'
    }).toString();
    const request = () => new Request('https://tracker.test/contact', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
        'CF-Connecting-IP': '203.0.113.11'
      },
      body
    });
    const [a, b] = await Promise.all([router.fetch(request(), env), router.fetch(request(), env)]);
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
  });
  assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM submissions').get().n, 1);
  assert.equal(sent.length, 1);
});

test('two same-millisecond wait-time shares insert one row', async () => {
  const db = await freshDb();
  const env = { DB: db, ASSETS: diskAssets() };
  const payload = JSON.stringify({
    office: 'new-delhi',
    visaType: 'visit',
    appliedDate: '2026-01-01',
    decidedDate: '2026-01-10',
    outcome: 'approved',
    daysWaited: 9
  });
  const request = () => new Request('https://tracker.test/api/wait-times', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.12' },
    body: payload
  });
  const responses = await Promise.all([router.fetch(request(), env), router.fetch(request(), env)]);
  assert.deepEqual(responses.map((response) => response.status).sort(), [200, 429]);
  assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM wait_times').get().n, 1);
  const refused = responses.find((response) => response.status === 429);
  assert.equal((await refused.json()).code, 'already-shared-today');
});

test('concurrent conversion events and client error beacons collapse exact duplicates', async () => {
  const db = await freshDb();
  const env = { DB: db };
  const eventBody = {
    event: 'homepage_view',
    source: 'landing',
    device: 'desktop',
    office: 'all',
    session_id: 'session-idempotent-1'
  };
  const eventRequest = () => new Request('https://tracker.test/api/events', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.13' },
    body: JSON.stringify(eventBody)
  });
  const eventResponses = await Promise.all([
    handleEvents(eventRequest(), env),
    handleEvents(eventRequest(), env)
  ]);
  assert.deepEqual(eventResponses.map((r) => r.status), [202, 202]);
  assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM conversion_events').get().n, 1);

  const errorRequest = () => new Request('https://tracker.test/api/client-errors', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind: 'script_error', path: '/help?ignored=1' })
  });
  const errorResponses = await Promise.all([
    handleClientError(errorRequest(), env),
    handleClientError(errorRequest(), env)
  ]);
  assert.deepEqual(errorResponses.map((r) => r.status), [202, 202]);
  assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM client_errors').get().n, 1);
});

test('concurrent email alert requests send one message and release the claim on failure', async () => {
  const db = await freshDb();
  const env = {
    DB: db,
    ASSETS: diskAssets(),
    MAILJET_API_KEY: 'test-key',
    MAILJET_API_SECRET: 'test-secret',
    MAILJET_FROM_EMAIL: 'sender@example.com'
  };
  const now = Date.parse('2026-12-25T10:00:00Z');
  const makeRequest = (requestId, ip = '203.0.113.14') => new Request('https://tracker.test/api/alerts/email', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip },
    body: JSON.stringify({
      email: 'visitor@example.com',
      application_number: '85444062',
      embassy: 'new-delhi',
      request_id: requestId
    })
  });
  const calls = [];
  await withFetch(async (url, options) => {
    if (!hostIs(url, 'api.mailjet.com')) return new Response('not found', { status: 404 });
    calls.push(JSON.parse(options.body));
    await delay(10);
    return new Response(JSON.stringify({
      Messages: [{ Status: 'success', To: [{ Email: 'visitor@example.com', MessageID: 999 }] }]
    }), { status: 200 });
  }, async () => {
    const responses = await Promise.all([
      handleEmailAlert(makeRequest('email-request-123456'), env, { now }),
      handleEmailAlert(makeRequest('email-request-123456'), env, { now })
    ]);
    assert.deepEqual(responses.map((r) => r.status), [200, 200]);
    const bodies = await Promise.all(responses.map((r) => r.json()));
    assert.equal(bodies.filter((body) => body.ok === true).length, 2);
    assert.equal(bodies.filter((body) => body.duplicate === true).length, 1);
  });
  assert.equal(calls.length, 1, 'the provider must receive one send, not two');
  assert.equal(db.raw.prepare("SELECT COUNT(*) AS n FROM rate_limits WHERE bucket = 'email_alert'").get().n, 1);
  assert.equal(db.raw.prepare("SELECT COUNT(*) AS n FROM idempotency_keys WHERE scope = 'email_alert'").get().n, 1);

  // A provider failure releases the claim, so a legitimate retry can send.
  let attempt = 0;
  await withFetch(async (url) => {
    if (!hostIs(url, 'api.mailjet.com')) return new Response('not found', { status: 404 });
    attempt += 1;
    if (attempt === 1) return new Response('provider down', { status: 503 });
    return new Response(JSON.stringify({
      Messages: [{ Status: 'success', To: [{ Email: 'visitor@example.com', MessageID: 1000 }] }]
    }), { status: 200 });
  }, async () => {
    const failed = await handleEmailAlert(makeRequest('email-request-retry1', '203.0.113.15'), env, { now });
    assert.equal(failed.status, 503);
    assert.equal(db.raw.prepare("SELECT COUNT(*) AS n FROM idempotency_keys WHERE scope = 'email_alert' AND key = 'email-request-retry1'").get().n, 0);
    const retried = await handleEmailAlert(makeRequest('email-request-retry1', '203.0.113.15'), env, { now });
    assert.equal(retried.status, 200);
    assert.equal((await retried.json()).ok, true);
  });
});

test('concurrent Telegram start requests reuse one pending link row', async () => {
  const db = await freshDb();
  const env = {
    DB: db,
    ASSETS: diskAssets(),
    TELEGRAM_BOT_TOKEN: '123:abc',
    TELEGRAM_BOT_USERNAME: 'Visa_Tracker_test_bot'
  };
  const request = () => new Request('https://tracker.test/api/telegram/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ application_number: '85444062', embassy: 'new-delhi' })
  });
  const [a, b] = await Promise.all([handleTelegramStart(request(), env), handleTelegramStart(request(), env)]);
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  const first = await a.json();
  const second = await b.json();
  assert.equal(first.token, second.token, 'both clicks must receive the same pending token');
  assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM telegram_links').get().n, 1);
});

test('Telegram retries and concurrent link starts cannot double-link or double-reply', async () => {
  const db = await freshDb();
  const token = '11111111-1111-4111-8111-111111111111';
  const future = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  db.raw.prepare('INSERT INTO telegram_links (token, application_number, embassy, expires_at) VALUES (?, ?, ?, ?)')
    .run(token, '85444062', 'new-delhi', future);
  const env = {
    DB: db,
    ASSETS: diskAssets(),
    TELEGRAM_BOT_TOKEN: '123:abc',
    TELEGRAM_BOT_USERNAME: 'Visa_Tracker_test_bot',
    TELEGRAM_WEBHOOK_SECRET: 'hook-secret'
  };
  const sent = [];
  const webhook = (updateId) => new Request('https://tracker.test/api/telegram/webhook', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Telegram-Bot-Api-Secret-Token': 'hook-secret'
    },
    body: JSON.stringify({
      update_id: updateId,
      message: { message_id: 1, date: 0, chat: { id: 123456789, type: 'private' }, text: '/start ' + token }
    })
  });
  await withFetch(async (url, options) => {
    if (!hostIs(url, 'api.telegram.org')) return new Response('not found', { status: 404 });
    sent.push(JSON.parse(options.body));
    await delay(10);
    return new Response(JSON.stringify({ ok: true, result: { message_id: sent.length } }), { status: 200 });
  }, async () => {
    const responses = await Promise.all([
      handleTelegramWebhook(webhook(42), env),
      handleTelegramWebhook(webhook(42), env)
    ]);
    assert.deepEqual(responses.map((r) => r.status), [200, 200]);
    const bodies = await Promise.all(responses.map((r) => r.json()));
    assert.equal(bodies.filter((body) => body.duplicate === true).length, 1);
  });
  assert.equal(sent.length, 1, 'a retried update_id gets one reply');
  assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM telegram_subscriptions').get().n, 1);
  assert.equal(db.raw.prepare("SELECT COUNT(*) AS n FROM conversion_events WHERE event = 'alert_telegram_linked'").get().n, 1);
  assert.ok(db.raw.prepare('SELECT linked_at FROM telegram_links WHERE token = ?').get(token).linked_at);

  // Two different updates racing for the same single-use token: only one links.
  const token2 = '22222222-2222-4222-8222-222222222222';
  db.raw.prepare('INSERT INTO telegram_links (token, application_number, embassy, expires_at) VALUES (?, ?, ?, ?)')
    .run(token2, '85444063', 'new-delhi', future);
  const webhook2 = (updateId) => new Request('https://tracker.test/api/telegram/webhook', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Telegram-Bot-Api-Secret-Token': 'hook-secret'
    },
    body: JSON.stringify({
      update_id: updateId,
      message: { message_id: 1, date: 0, chat: { id: 123456790, type: 'private' }, text: '/start ' + token2 }
    })
  });
  const before = sent.length;
  await withFetch(async (url, options) => {
    if (!hostIs(url, 'api.telegram.org')) return new Response('not found', { status: 404 });
    sent.push(JSON.parse(options.body));
    await delay(10);
    return new Response(JSON.stringify({ ok: true, result: { message_id: sent.length } }), { status: 200 });
  }, async () => {
    const responses = await Promise.all([
      handleTelegramWebhook(webhook2(43), env),
      handleTelegramWebhook(webhook2(44), env)
    ]);
    assert.deepEqual(responses.map((r) => r.status), [200, 200]);
  });
  assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM telegram_subscriptions WHERE application_number = ?').get('85444063').n, 1);
  assert.equal(db.raw.prepare("SELECT COUNT(*) AS n FROM conversion_events WHERE event = 'alert_telegram_linked'").get().n, 2);
  assert.ok(sent.slice(before).some((message) => /invalid or has expired/.test(message.text)));
});

test('two concurrent alert runners send each alert, office update and digest once', async () => {
  const db = await freshDb();
  const reportRows = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'visa_decisions.json'), 'utf8'));
  const match = reportRows.find((row) => (Array.isArray(row) ? row[1] : row.number) === '85444062');
  const decisionDate = Array.isArray(match) ? match[0] : match.date;
  db.raw.prepare(`
    INSERT INTO telegram_subscriptions (chat_id, application_number, embassy, active, immediate, last_alert_sent)
    VALUES ('1000001', '85444062', 'new-delhi', 1, 1, NULL)
  `).run();
  db.raw.prepare(`
    INSERT INTO telegram_subscriptions (chat_id, application_number, embassy, active, immediate, last_alert_sent)
    VALUES ('1000002', '85444062', 'new-delhi', 1, 0, NULL)
  `).run();
  // Hour 0 keeps the weekly digest due at any UTC time of day, so the test
  // does not fail between midnight and the default 09:00 UTC digest hour.
  db.raw.prepare(`
    INSERT INTO telegram_preferences (chat_id, digest_frequency, digest_started_at, digest_hour, digest_timezone)
    VALUES ('1000002', 'weekly', '2020-01-01T00:00:00.000Z', 0, 'UTC')
  `).run();
  db.raw.prepare(`
    INSERT INTO office_subscriptions (chat_id, office, last_report_date)
    VALUES ('1000001', 'new-delhi', NULL)
  `).run();
  const env = {
    DB: db,
    ASSETS: diskAssets(),
    TELEGRAM_BOT_TOKEN: '123:abc',
    ALERTS_CRON_SECRET: CRON
  };
  const sent = [];
  let responses;
  await withFetch(async (url, options) => {
    if (!hostIs(url, 'api.telegram.org')) return new Response('not found', { status: 404 });
    sent.push(JSON.parse(options.body));
    await delay(20);
    return new Response(JSON.stringify({ ok: true, result: { message_id: sent.length } }), { status: 200 });
  }, async () => {
    const request = () => new Request('https://tracker.test/api/alerts/run', {
      method: 'POST',
      headers: { 'X-Cron-Secret': CRON }
    });
    responses = await Promise.all([handleAlertsRun(request(), env), handleAlertsRun(request(), env)]);
  });
  const bodies = await Promise.all(responses.map((response) => response.json()));
  assert.deepEqual(responses.map((response) => response.status), [200, 200]);
  assert.equal(bodies.reduce((sum, body) => sum + body.sent, 0), 3);
  assert.equal(sent.length, 3, 'one immediate, one office and one digest message');
  assert.equal(sent.filter((message) => /for 85444062 at new-delhi/.test(message.text)).length, 1);
  assert.equal(sent.filter((message) => /New New Delhi decisions file published/.test(message.text)).length, 1);
  assert.equal(sent.filter((message) => /tracked application/.test(message.text)).length, 1);
  const subscription = db.raw.prepare("SELECT last_alert_sent, first_alert_sent FROM telegram_subscriptions WHERE chat_id = '1000001'").get();
  assert.equal(subscription.last_alert_sent, decisionDate);
  assert.equal(subscription.first_alert_sent, decisionDate);
  const digestSub = db.raw.prepare("SELECT last_alert_sent FROM telegram_subscriptions WHERE chat_id = '1000002'").get();
  assert.equal(digestSub.last_alert_sent, decisionDate);
  assert.ok(db.raw.prepare("SELECT last_digest_sent FROM telegram_preferences WHERE chat_id = '1000002'").get().last_digest_sent);
  assert.ok(db.raw.prepare("SELECT last_report_date FROM office_subscriptions WHERE chat_id = '1000001' AND office = 'new-delhi'").get().last_report_date);
  assert.equal(db.raw.prepare("SELECT COUNT(*) AS n FROM conversion_events WHERE event = 'alert_first_delivery'").get().n, 1);
});

test('a failed alert claim rolls back so the next run retries the decision', async () => {
  const db = await freshDb();
  const reportRows = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'visa_decisions.json'), 'utf8'));
  const match = reportRows.find((row) => (Array.isArray(row) ? row[1] : row.number) === '85444062');
  const decisionDate = Array.isArray(match) ? match[0] : match.date;
  db.raw.prepare(`
    INSERT INTO telegram_subscriptions (chat_id, application_number, embassy, active, immediate, last_alert_sent)
    VALUES ('1000010', '85444062', 'new-delhi', 1, 1, NULL)
  `).run();
  const env = {
    DB: db,
    ASSETS: diskAssets(),
    TELEGRAM_BOT_TOKEN: '123:abc',
    ALERTS_CRON_SECRET: CRON
  };
  const request = () => new Request('https://tracker.test/api/alerts/run', {
    method: 'POST',
    headers: { 'X-Cron-Secret': CRON }
  });
  await withFetch(async (url) => {
    if (!hostIs(url, 'api.telegram.org')) return new Response('not found', { status: 404 });
    return new Response(JSON.stringify({ ok: false, description: 'temporary failure' }), { status: 500 });
  }, async () => {
    const response = await handleAlertsRun(request(), env);
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.failed, 1);
    assert.equal(body.sent, 0);
  });
  const afterFailure = db.raw.prepare("SELECT last_alert_sent, first_alert_sent FROM telegram_subscriptions WHERE chat_id = '1000010'").get();
  assert.equal(afterFailure.last_alert_sent, null);
  assert.equal(afterFailure.first_alert_sent, null);

  const sent = [];
  await withFetch(async (url, options) => {
    if (!hostIs(url, 'api.telegram.org')) return new Response('not found', { status: 404 });
    sent.push(JSON.parse(options.body));
    return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { status: 200 });
  }, async () => {
    const response = await handleAlertsRun(request(), env);
    const body = await response.json();
    assert.equal(body.sent, 1);
  });
  assert.equal(sent.length, 1);
  assert.equal(db.raw.prepare("SELECT last_alert_sent FROM telegram_subscriptions WHERE chat_id = '1000010'").get().last_alert_sent, decisionDate);
});

test('the first official-file broadcast seeds history without posting old lists', async () => {
  const db = await freshDb();
  const reportsDoc = {
    offices: {
      'new-delhi': [
        {
          report_date: '2026-11-16',
          fetched_at: '2026-11-16T10:00:00.000Z',
          decisions: 10,
          approved: 8,
          refused: 2,
          source_file: 'https://www.ireland.ie/5424/20261116_NDVO_Visa_Decisions.ods',
          checksum: 'old-checksum'
        },
        {
          report_date: '2026-11-17',
          fetched_at: '2026-11-17T10:00:00.000Z',
          decisions: 12,
          approved: 10,
          refused: 2,
          source_file: 'https://www.ireland.ie/5424/20261117_NDVO_Visa_Decisions.ods',
          checksum: 'new-checksum'
        }
      ]
    }
  };
  const manifest = { offices: [{ slug: 'new-delhi', name: 'New Delhi' }] };
  const env = {
    DB: db,
    ASSETS: jsonAssets({
      '/data/reports/index.json': reportsDoc,
      '/data/data_manifest.json': manifest
    }),
    TELEGRAM_BOT_TOKEN: '123:abc',
    TELEGRAM_CHANNEL_ID: '-1001234567890',
    ALERTS_CRON_SECRET: CRON
  };
  const sent = [];
  await withFetch(async (url, options) => {
    if (!hostIs(url, 'api.telegram.org')) return new Response('not found', { status: 404 });
    sent.push(JSON.parse(options.body));
    return new Response(JSON.stringify({ ok: true, result: { message_id: sent.length } }), { status: 200 });
  }, async () => {
    const request = () => new Request('https://tracker.test/api/telegram/broadcast', {
      method: 'POST',
      headers: { 'X-Cron-Secret': CRON }
    });
    const first = await handleTelegramBroadcast(request(), env);
    assert.equal(first.status, 200);
    const firstBody = await first.json();
    assert.equal(firstBody.seeded, 2);
    assert.equal(firstBody.sent, 0);
    assert.equal(sent.length, 0, 'the first run marks existing history and posts nothing');
    assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM telegram_official_announcements').get().n, 2);

    const second = await handleTelegramBroadcast(request(), env);
    assert.equal(second.status, 200);
    const secondBody = await second.json();
    assert.equal(secondBody.seeded, 0);
    assert.equal(secondBody.sent, 0);
    assert.equal(sent.length, 0, 'a later run with no new file posts nothing');
  });
});

test('two concurrent official-file broadcasts post one channel message', async () => {
  const db = await freshDb();
  const reportsDoc = {
    offices: {
      'new-delhi': [
        {
          report_date: '2026-11-16',
          fetched_at: '2026-11-16T10:00:00.000Z',
          decisions: 10,
          approved: 8,
          refused: 2,
          source_file: 'https://www.ireland.ie/5424/20261116_NDVO_Visa_Decisions.ods',
          checksum: 'old-checksum'
        },
        {
          report_date: '2026-11-17',
          fetched_at: '2026-11-17T10:00:00.000Z',
          decisions: 12,
          approved: 10,
          refused: 2,
          source_file: 'https://www.ireland.ie/5424/20261117_NDVO_Visa_Decisions.ods',
          checksum: 'new-checksum'
        }
      ]
    }
  };
  const manifest = { offices: [{ slug: 'new-delhi', name: 'New Delhi' }] };
  const feed = buildOfficialFeed(reportsDoc, { manifest });
  const oldEntry = feed.entries.find((entry) => entry.report_date === '2026-11-16');
  const newEntry = feed.entries.find((entry) => entry.report_date === '2026-11-17');
  assert.ok(oldEntry && newEntry);
  db.raw.prepare('INSERT INTO telegram_official_announcements (entry_id) VALUES (?)').run(oldEntry.id);
  const env = {
    DB: db,
    ASSETS: jsonAssets({
      '/data/reports/index.json': reportsDoc,
      '/data/data_manifest.json': manifest
    }),
    TELEGRAM_BOT_TOKEN: '123:abc',
    TELEGRAM_CHANNEL_ID: '-1001234567890',
    ALERTS_CRON_SECRET: CRON
  };
  const sent = [];
  let responses;
  await withFetch(async (url, options) => {
    if (!hostIs(url, 'api.telegram.org')) return new Response('not found', { status: 404 });
    sent.push(JSON.parse(options.body));
    await delay(20);
    return new Response(JSON.stringify({ ok: true, result: { message_id: sent.length } }), { status: 200 });
  }, async () => {
    const request = () => new Request('https://tracker.test/api/telegram/broadcast', {
      method: 'POST',
      headers: { 'X-Cron-Secret': CRON }
    });
    responses = await Promise.all([
      handleTelegramBroadcast(request(), env),
      handleTelegramBroadcast(request(), env)
    ]);
  });
  const bodies = await Promise.all(responses.map((response) => response.json()));
  assert.deepEqual(responses.map((response) => response.status), [200, 200]);
  assert.equal(sent.length, 1, 'the new official file is posted once');
  assert.match(sent[0].text, /New official file . New Delhi/);
  assert.equal(bodies.reduce((sum, body) => sum + body.sent, 0), 1);
  assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM telegram_official_announcements').get().n, 2);
  assert.ok(db.raw.prepare('SELECT 1 FROM telegram_official_announcements WHERE entry_id = ?').get(newEntry.id));
});

test('two concurrent monthly digest sends post once and release the claim on failure', async () => {
  const db = await freshDb();
  const env = {
    DB: db,
    ASSETS: diskAssets(),
    TELEGRAM_BOT_TOKEN: '123:abc',
    TELEGRAM_CHANNEL_ID: '-1001234567890',
    SCRAPER_CRON_SECRET: CRON
  };
  const sent = [];
  let failNext = false;
  let responses;
  await withFetch(async (url, options) => {
    if (!hostIs(url, 'api.telegram.org')) return new Response('not found', { status: 404 });
    if (failNext) {
      failNext = false;
      return new Response(JSON.stringify({ ok: false, description: 'temporary failure' }), { status: 500 });
    }
    sent.push(JSON.parse(options.body));
    await delay(20);
    return new Response(JSON.stringify({ ok: true, result: { message_id: sent.length } }), { status: 200 });
  }, async () => {
    const request = (month) => new Request('https://tracker.test/api/digest/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Cron-Secret': CRON },
      body: JSON.stringify({ month })
    });
    responses = await Promise.all([
      handleReports(request('2026-11'), env),
      handleReports(request('2026-11'), env)
    ]);
    const bodies = await Promise.all(responses.map((response) => response.json()));
    assert.deepEqual(responses.map((response) => response.status), [200, 200]);
    assert.equal(bodies.reduce((sum, body) => sum + (Number(body.sent) || 0), 0), 1);
    assert.equal(sent.length, 1);

    failNext = true;
    const failed = await handleReports(request('2026-10'), env);
    assert.equal(failed.status, 502);
    assert.equal(db.raw.prepare("SELECT COUNT(*) AS n FROM digest_broadcasts WHERE month = '2026-10'").get().n, 0);
    const retried = await handleReports(request('2026-10'), env);
    assert.equal(retried.status, 200);
    assert.equal((await retried.json()).sent, 1);
    assert.equal(db.raw.prepare("SELECT COUNT(*) AS n FROM digest_broadcasts WHERE month = '2026-10'").get().n, 1);
  });
  assert.equal(db.raw.prepare("SELECT COUNT(*) AS n FROM digest_broadcasts WHERE month = '2026-11'").get().n, 1);
});

test('concurrent rate-limit hits do not lose increments', async () => {
  const db = await freshDb();
  const env = { DB: db };
  const options = {
    bucket: 'concurrency',
    subject: '203.0.113.99',
    limit: 10,
    windowSeconds: 60
  };
  const results = await Promise.all(Array.from({ length: 10 }, () => checkRateLimit(env, options)));
  assert.ok(results.every((result) => result.allowed));
  assert.deepEqual(results.map((result) => result.count).sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  const eleventh = await checkRateLimit(env, options);
  assert.equal(eleventh.allowed, false);
  assert.equal(eleventh.count, 11);
  assert.equal(db.raw.prepare("SELECT count FROM rate_limits WHERE bucket = 'concurrency'").get().count, 11);
});

test('concurrent schema bootstrap applies each migration once', async () => {
  resetSchemaCache();
  const db = sqliteD1();
  await Promise.all([runMigrations(db), runMigrations(db)]);
  const ids = db.raw.prepare('SELECT id FROM schema_migrations ORDER BY id').all().map((row) => row.id);
  assert.deepEqual(ids, [1, 2, 3, 5, 6, 7, 8, 9]);
  assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM schema_migrations').get().n, ids.length);
  await ensureSchema(db);
});
