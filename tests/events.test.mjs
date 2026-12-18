import assert from 'node:assert/strict';
import { test } from 'node:test';

import { handleEvents } from '../functions/_lib/http/events.js';

function request(body, method = 'POST') {
  return new Request('https://tracker.test/api/events', {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: method === 'POST' ? JSON.stringify(body) : undefined
  });
}

function eventDB() {
  const inserts = [];
  return {
    inserts,
    prepare(sql) {
      return {
        args: [],
        bind(...args) { this.args = args; return this; },
        async run() {
          if (/INSERT INTO conversion_events/.test(sql)) inserts.push(this.args);
          return { success: true };
        },
        async first() { return null; }
      };
    }
  };
}

test("conversion events accept only the fixed vocabulary (+2 more)", async () => {
  await (async () => {
  const env = { DB: eventDB() };
  const accepted = await handleEvents(request({
    event: 'alert_telegram_click',
    source: 'home',
    device: 'mobile',
    office: 'new-delhi'
  }), env);
  assert.equal(accepted.status, 202);
  const useful = await handleEvents(request({ event: 'search_result_useful', source: 'lookup_result' }), env);
  assert.equal(useful.status, 202);
  const empty = await handleEvents(request({ event: 'search_no_result', source: 'home' }), env);
  assert.equal(empty.status, 202);
  const viewed = await handleEvents(request({ event: 'homepage_view', source: 'landing' }), env);
  assert.equal(viewed.status, 202);
  const started = await handleEvents(request({ event: 'search_started', source: 'landing' }), env);
  assert.equal(started.status, 202);
  const official = await handleEvents(request({ event: 'official_source_click', source: 'ireland_ie' }), env);
  assert.equal(official.status, 202);
  assert.deepEqual(env.DB.inserts, [
    ['alert_telegram_click', 'home', null, 'mobile', 'new-delhi', null],
    ['search_result_useful', 'lookup_result', null, null, null, null],
    ['search_no_result', 'home', null, null, null, null],
    ['homepage_view', 'landing', null, null, null, null],
    ['search_started', 'landing', null, null, null, null],
    ['official_source_click', 'ireland_ie', null, null, null, null]
  ]);

  const rejected = await handleEvents(request({ event: 'pasted-free-text', source: 'home' }), env);
  assert.equal(rejected.status, 400);
  assert.equal(env.DB.inserts.length, 6);
})();
  await (async () => {
  const env = { DB: eventDB() };
  await handleEvents(request({
    event: 'application_search',
    source: 'home',
    application_number: '12345678'
  }), env);
  await handleEvents(request({
    event: 'application_search',
    source: 'home',
    application_number: '1234'
  }), env);
  assert.deepEqual(env.DB.inserts, [
    ['application_search', 'home', '12345678', null, null, null],
    ['application_search', 'home', null, null, null, null]
  ]);
})();
  await (async () => {
  const env = { DB: eventDB() };
  const accepted = await handleEvents(request({
    event: 'homepage_view',
    source: 'landing',
    session_id: '3f4c2d1e-1234-4abc-9def-1234567890ab'
  }), env);
  assert.equal(accepted.status, 202);
  assert.deepEqual(env.DB.inserts, [
    ['homepage_view', 'landing', null, null, null, '3f4c2d1e-1234-4abc-9def-1234567890ab']
  ]);

  const rejected = await handleEvents(request({
    event: 'alert_telegram_linked',
    source: 'telegram',
    session_id: '3f4c2d1e-1234-4abc-9def-1234567890ab'
  }), env);
  assert.equal(rejected.status, 400);
  assert.equal(env.DB.inserts.length, 1);
})();
});

test('the event endpoint rejects non-POST requests and a missing database', async () => {
  const get = await handleEvents(request({}, 'GET'), { DB: eventDB() });
  assert.equal(get.status, 405);

  const noDb = await handleEvents(request({ event: 'alert_cta_view' }), {});
  assert.equal(noDb.status, 503);
});
