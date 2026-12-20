import assert from 'node:assert/strict';
import { test } from 'node:test';

import { handleClientError } from '../functions/_lib/http/client-errors.js';
import { handleEvents } from '../functions/_lib/http/events.js';
import { handleCspReport } from '../functions/_lib/core/_router-shared.js';
import router from '../functions/_lib/core/_router.js';

function streamedRequest(url, text, headers = {}) {
  const bytes = new TextEncoder().encode(text);
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    }
  });
  return new Request(url, {
    method: 'POST',
    headers,
    body,
    duplex: 'half'
  });
}

function smallDB(limitRow = null, inserted = []) {
  return {
    inserted,
    prepare(sql) {
      const statement = {
        bind(...args) { statement.args = args; return statement; },
        async run() {
          if (/INSERT INTO conversion_events|INSERT INTO client_errors/.test(sql)) inserted.push(statement.args);
          return { success: true };
        },
        async first() {
          if (/INSERT INTO rate_limits/.test(sql)) return limitRow;
          return null;
        }
      };
      return statement;
    }
  };
}

test('chunked JSON bodies cannot bypass the event and error limits', async () => {
  const big = JSON.stringify({ event: 'homepage_view', source: 'x'.repeat(5000) });
  const events = await handleEvents(
    streamedRequest('https://tracker.test/api/events', big, { 'Content-Type': 'application/json' }),
    { DB: smallDB() }
  );
  assert.equal(events.status, 413);

  const error = await handleClientError(
    streamedRequest('https://tracker.test/api/client-errors', big, { 'Content-Type': 'application/json' }),
    { DB: smallDB() }
  );
  assert.equal(error.status, 413);
});

test('chunked CSP reports and form posts cannot bypass the size limits', async () => {
  const cspPayload = JSON.stringify({ 'csp-report': { 'document-uri': 'https://tracker.test/', pad: 'x'.repeat(17000) } });
  const csp = await handleCspReport(
    streamedRequest('https://tracker.test/api/csp-report', cspPayload, { 'Content-Type': 'application/json' })
  );
  assert.equal(csp.status, 413);

  const form = await router.fetch(
    streamedRequest('https://tracker.test/contact', 'form-name=feedback&message=' + 'x'.repeat(17000), {
      'Content-Type': 'application/x-www-form-urlencoded'
    }),
    {}
  );
  assert.equal(form.status, 413);
});

test('events without a session id still use a rate-limit bucket', async () => {
  const limited = await handleEvents(
    new Request('https://tracker.test/api/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.30' },
      body: JSON.stringify({ event: 'homepage_view', source: 'home' })
    }),
    { DB: smallDB({ count: 41 }) }
  );
  assert.equal(limited.status, 429);

  const inserted = [];
  const allowed = await handleEvents(
    new Request('https://tracker.test/api/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.30' },
      body: JSON.stringify({ event: 'homepage_view', source: 'home' })
    }),
    { DB: smallDB({ count: 1 }, inserted) }
  );
  assert.equal(allowed.status, 202);
  assert.equal(inserted.length, 1);
});
