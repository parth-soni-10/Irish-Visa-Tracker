import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  EMAIL_ALERT_LIMIT,
  dublinDayWindow,
  handleEmailAlert,
  sendMailjetEmail
} from '../functions/_lib/http/email-alerts.js';

function counterDB() {
  const counts = new Map();
  return {
    prepare(sql) {
      const statement = {
        args: [],
        bind(...args) { this.args = args; return this; },
        async run() { return { success: true }; },
        async first() {
          if (/INSERT INTO rate_limits/.test(sql)) {
            const key = this.args.slice(0, 3).join('|');
            const count = (counts.get(key) || 0) + 1;
            counts.set(key, count);
            return { count };
          }
          return null;
        }
      };
      return statement;
    }
  };
}

function reportAssets() {
  const files = new Map([
    ['/data/visa_decisions.json', [{ date: '2026-11-16', number: '85444062', decision: 'Approved' }]],
    ['/data/data_manifest.json', { offices: [] }],
    ['/data/reports/index.json', { offices: {} }]
  ]);
  for (const slug of ['new-delhi', 'beijing', 'dublin', 'abu-dhabi', 'abuja', 'ankara']) {
    files.set('/data/embassy-' + slug + '.json', {
      office: slug,
      report_date: '2026-11-16',
      decisions: []
    });
  }
  return {
    async fetch(input) {
      const path = new URL(typeof input === 'string' ? input : input.url).pathname;
      if (!files.has(path)) return new Response('{}', { status: 404 });
      return new Response(JSON.stringify(files.get(path)), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
  };
}

function signupRequest(ip, body = {}) {
  return new Request('https://tracker.test/api/alerts/email', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip },
    body: JSON.stringify({
      email: 'visitor@example.com',
      application_number: '85444062',
      embassy: 'new-delhi',
      ...body
    })
  });
}

function mailjetEnv() {
  return {
    DB: counterDB(),
    ASSETS: reportAssets(),
    MAILJET_API_KEY: 'test-key',
    MAILJET_API_SECRET: 'test-secret',
    MAILJET_FROM_EMAIL: 'sender@example.com'
  };
}

function stubMailjet(responseFactory) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    if (String(url).includes('api.mailjet.com')) {
      calls.push({ url: String(url), options });
      return responseFactory(options);
    }
    return new Response('{}', { status: 404 });
  };
  return {
    calls,
    restore() { globalThis.fetch = original; }
  };
}

test('the Dublin day window starts and ends at Dublin midnight', () => {
  const before = dublinDayWindow(Date.parse('2026-12-25T23:30:00Z'));
  assert.equal(before.startMs, Date.parse('2026-12-25T00:00:00Z'));
  assert.equal(before.endMs, Date.parse('2026-12-26T00:00:00Z'));
  assert.equal(before.retryAfter, 1800);
  assert.equal(before.dateKey, '2026-12-25');

  const after = dublinDayWindow(Date.parse('2026-12-26T00:00:00Z'));
  assert.equal(after.startMs, Date.parse('2026-12-26T00:00:00Z'));
  assert.equal(after.endMs, Date.parse('2026-12-27T00:00:00Z'));
  assert.equal(after.dateKey, '2026-12-26');

  const summer = dublinDayWindow(Date.parse('2026-07-01T12:00:00Z'));
  assert.equal(summer.startMs, Date.parse('2026-06-30T23:00:00Z'));
  assert.equal(summer.endMs, Date.parse('2026-07-01T23:00:00Z'));

  const springDst = dublinDayWindow(Date.parse('2026-03-29T12:00:00Z'));
  assert.equal(springDst.startMs, Date.parse('2026-03-29T00:00:00Z'));
  assert.equal(springDst.endMs, Date.parse('2026-03-29T23:00:00Z'));
  assert.equal(springDst.endMs - springDst.startMs, 23 * 60 * 60 * 1000);
});

test('Mailjet send returns the real message id and sends Basic auth', async () => {
  const api = stubMailjet(() => new Response(JSON.stringify({
    Messages: [{ Status: 'success', To: [{ Email: 'visitor@example.com', MessageID: 123456789 }] }]
  }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
  try {
    const result = await sendMailjetEmail({
      MAILJET_API_KEY: 'key',
      MAILJET_API_SECRET: 'secret',
      MAILJET_FROM_EMAIL: 'sender@example.com'
    }, { to: 'visitor@example.com', subject: 'Test', text: 'Text', html: '<p>Text</p>' });
    assert.equal(result.ok, true);
    assert.equal(result.status, 200);
    assert.equal(result.messageId, '123456789');
    assert.equal(api.calls.length, 1);
    assert.match(api.calls[0].options.headers.Authorization, /^Basic /);
    const body = JSON.parse(api.calls[0].options.body);
    assert.equal(body.Messages[0].From.Email, 'sender@example.com');
    assert.equal(body.Messages[0].To[0].Email, 'visitor@example.com');
  } finally {
    api.restore();
  }
});

test('Mailjet refusal reports its first real error line without secrets', async () => {
  const api = stubMailjet(() => new Response('', {
    status: 401,
    headers: { 'WWW-Authenticate': 'Basic realm="Provide an apiKey and secretKey"' }
  }));
  try {
    const result = await sendMailjetEmail({
      MAILJET_API_KEY: 'key-should-not-leak',
      MAILJET_API_SECRET: 'secret-should-not-leak',
      MAILJET_FROM_EMAIL: 'sender@example.com'
    }, { to: 'visitor@example.com', subject: 'Test', text: 'Text', html: '<p>Text</p>' });
    assert.equal(result.ok, false);
    assert.equal(result.status, 401);
    assert.match(result.error, /HTTP 401/);
    assert.match(result.error, /Provide an apiKey and secretKey/);
    assert.doesNotMatch(result.error, /should-not-leak/);
  } finally {
    api.restore();
  }
});

test('two alert emails per IP per day are allowed and the third is refused', async () => {
  const env = mailjetEnv();
  const api = stubMailjet(() => new Response(JSON.stringify({
    Messages: [{ Status: 'success', To: [{ Email: 'visitor@example.com', MessageID: 999 }] }]
  }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
  const now = Date.parse('2026-12-25T10:00:00Z');
  try {
    const first = await handleEmailAlert(signupRequest('203.0.113.20'), env, { now });
    const second = await handleEmailAlert(signupRequest('203.0.113.20'), env, { now });
    const third = await handleEmailAlert(signupRequest('203.0.113.20'), env, { now });
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.equal((await first.json()).ok, true);
    assert.equal(third.status, 429);
    assert.ok(Number(third.headers.get('Retry-After')) > 0);
    const blocked = await third.json();
    assert.match(blocked.error, /Limit reached: 2 alert emails per IP per day/);
    assert.equal(blocked.limit, EMAIL_ALERT_LIMIT);
    assert.equal(blocked.resets_at, '2026-12-26T00:00:00.000Z');

    const otherIp = await handleEmailAlert(signupRequest('203.0.113.21'), env, { now });
    assert.equal(otherIp.status, 200, 'the limit is per IP');

    const nextDay = await handleEmailAlert(signupRequest('203.0.113.20'), env, {
      now: Date.parse('2026-12-26T00:00:00Z')
    });
    assert.equal(nextDay.status, 200, 'the count clears at Dublin midnight');
  } finally {
    api.restore();
  }
});

test('email alert validates input and requires a published decision', async () => {
  const env = mailjetEnv();
  const now = Date.parse('2026-12-25T10:00:00Z');
  const badEmail = await handleEmailAlert(signupRequest('203.0.113.30', { email: 'not-an-email' }), env, { now });
  assert.equal(badEmail.status, 400);

  const badNumber = await handleEmailAlert(signupRequest('203.0.113.31', { application_number: '12' }), env, { now });
  assert.equal(badNumber.status, 400);

  const unknown = await handleEmailAlert(signupRequest('203.0.113.32', { application_number: '99999999' }), env, { now });
  assert.equal(unknown.status, 404);

  const unconfigured = await handleEmailAlert(signupRequest('203.0.113.33'), { DB: counterDB(), ASSETS: reportAssets() }, { now });
  assert.equal(unconfigured.status, 503);
});
