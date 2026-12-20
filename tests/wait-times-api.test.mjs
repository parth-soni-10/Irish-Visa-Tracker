import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

import { validateSubmission } from '../functions/_lib/http/_wait-times.js';
import router from '../functions/_lib/core/_router.js';

function futureDate(days = 10) {
  const date = new Date(Date.now() + days * 86400000);
  return date.toISOString().slice(0, 10);
}

function validShare(extra = {}) {
  return {
    office: 'new-delhi',
    visaType: 'visit',
    appliedDate: '2026-01-01',
    decidedDate: '2026-01-10',
    outcome: 'approved',
    daysWaited: 9,
    ...extra
  };
}

test('wait-time validation accepts real dates in order up to today', () => {
  assert.deepEqual(validateSubmission(validShare()).errors, []);
});

test('wait-time validation rejects impossible dates and future decisions', () => {
  const impossible = validateSubmission(validShare({ appliedDate: '2026-02-30' }));
  assert.ok(impossible.errors.some((error) => /real calendar date/.test(error)));
  const impossibleDecided = validateSubmission(validShare({ decidedDate: '2026-11-31' }));
  assert.ok(impossibleDecided.errors.some((error) => /real calendar date/.test(error)));
  const reversed = validateSubmission(validShare({ decidedDate: '2025-12-31' }));
  assert.ok(reversed.errors.some((error) => /before appliedDate/.test(error)));
  const future = validateSubmission(validShare({ appliedDate: futureDate(2), decidedDate: futureDate(10), daysWaited: 8 }));
  assert.ok(future.errors.some((error) => /in the future/.test(error)));
});

test('wait-times reads newest rows first and caches the public GET briefly', async () => {
  let capturedSql = '';
  let capturedArgs = [];
  const rows = [
    { fields: JSON.stringify({ office: 'new-delhi', visaType: 'visit', outcome: 'refused', daysWaited: 20, submittedAt: '2026-12-01T10:00:00.000Z' }) },
    { fields: JSON.stringify({ office: 'new-delhi', visaType: 'visit', outcome: 'approved', daysWaited: 9, submittedAt: '2026-11-01T10:00:00.000Z' }) }
  ];
  const db = {
    prepare(sql) {
      const statement = {
        bind(...args) { capturedSql = sql; capturedArgs = args; return statement; },
        async all() {
          if (/FROM wait_times/.test(sql)) return { results: rows };
          return { results: [] };
        },
        async run() { return { success: true }; },
        async first() { return null; }
      };
      return statement;
    }
  };
  const response = await router.fetch(new Request('https://tracker.test/api/wait-times', {
    headers: { 'CF-Connecting-IP': '203.0.113.10' }
  }), { DB: db, ASSETS: { fetch: async () => new Response('not found', { status: 404 }) } });
  assert.equal(response.status, 200);
  assert.match(capturedSql, /ORDER BY id DESC LIMIT \?/);
  assert.deepEqual(capturedArgs, [10000]);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.equal(body.count, 2);
  assert.equal(body.latestSubmission, '2026-12-01T10:00:00.000Z');
  assert.match(response.headers.get('Cache-Control'), /max-age=60/);
});

test('the API limiter runs before wait-times GET, read feed and compare', async () => {
  const env = {
    API_RATE_LIMIT_MAX: '1',
    ASSETS: { fetch: async () => new Response('not found', { status: 404 }) },
    DB: {
      prepare(sql) {
        const statement = {
          bind() { return statement; },
          async first() {
            if (/INSERT INTO rate_limits/.test(sql)) return { count: 2 };
            return null;
          }
        };
        return statement;
      }
    }
  };
  for (const [url, method] of [
    ['https://tracker.test/api/wait-times', 'GET'],
    ['https://tracker.test/wait-times.json', 'GET'],
    ['https://tracker.test/api/wait-times/compare', 'POST']
  ]) {
    const response = await router.fetch(new Request(url, {
      method,
      headers: { 'CF-Connecting-IP': '203.0.113.11', 'Content-Type': 'application/json' },
      body: method === 'POST' ? JSON.stringify({ office: 'new-delhi', visaType: 'visit', daysWaited: 10 }) : undefined
    }), env);
    assert.equal(response.status, 429, `${method} ${url}`);
    assert.equal(response.headers.get('Retry-After') !== null, true);
  }
});

test('the wait-times date inputs are capped to today by the page script', () => {
  const html = fs.readFileSync('wait-times.html', 'utf8');
  const script = fs.readFileSync('scripts/wait-times.js', 'utf8');
  assert.doesNotMatch(html, /max="2026-12-01"/);
  assert.match(script, /input\.max = today/);
  assert.match(script, /const today = new Date\(\)\.toISOString\(\)\.slice\(0, 10\)/);
});
