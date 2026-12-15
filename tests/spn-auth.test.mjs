/**
 * Authenticated Save Page Now.
 *
 * The challenged sources (Dublin, the ISD stamp page) can only be refreshed
 * through an archive capture, and the anonymous endpoint refuses them. These
 * tests pin the SPN2 job flow the scraper now uses when IA keys are present,
 * including the rule that a captured challenge page is never accepted.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { savePageNow } from '../tools/data/scrape-embassies.mjs';

const PAGE = 'https://example.test/decisions/';
const SAVE = 'https://web.archive.org/save/';

async function withKeys(fn) {
  const previous = {
    access: process.env.IA_ACCESS_KEY,
    secret: process.env.IA_SECRET_KEY,
  };
  process.env.IA_ACCESS_KEY = 'test-access';
  process.env.IA_SECRET_KEY = 'test-secret';
  try {
    return await fn();
  } finally {
    for (const [key, value] of [['IA_ACCESS_KEY', previous.access], ['IA_SECRET_KEY', previous.secret]]) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

async function withoutKeys(fn) {
  const previous = {
    access: process.env.IA_ACCESS_KEY,
    secret: process.env.IA_SECRET_KEY,
  };
  delete process.env.IA_ACCESS_KEY;
  delete process.env.IA_SECRET_KEY;
  try {
    return await fn();
  } finally {
    if (previous.access !== undefined) process.env.IA_ACCESS_KEY = previous.access;
    if (previous.secret !== undefined) process.env.IA_SECRET_KEY = previous.secret;
  }
}

test('with IA keys the scraper submits an authenticated SPN2 job and polls it', async () => {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    const target = String(url);
    calls.push({ target, options });
    if (target === SAVE) {
      return new Response(JSON.stringify({ job_id: 'job-1' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (target.startsWith('https://web.archive.org/save/status/job-1')) {
      return new Response(JSON.stringify({ status: 'success', http_status: 200, timestamp: '20261203190000' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (target.includes('/web/20261203190000id_/')) {
      return new Response('<html>decisions</html>', { status: 200 });
    }
    throw new Error('unexpected request: ' + target);
  };

  const result = await withKeys(() => savePageNow(PAGE, fetchImpl));

  assert.equal(result.html, '<html>decisions</html>');
  assert.equal(result.capturedAt, '2026-12-03T19:00:00.000Z');
  const submit = calls[0];
  assert.equal(submit.target, SAVE);
  assert.equal(submit.options.method, 'POST');
  assert.equal(submit.options.headers.Authorization, 'LOW test-access:test-secret');
  assert.match(String(submit.options.body), /url=https%3A%2F%2Fexample\.test%2Fdecisions%2F/);
});

test('a captured challenge response is rejected, not stored as data', async () => {
  const fetchImpl = async (url) => {
    const target = String(url);
    if (target === SAVE) {
      return new Response(JSON.stringify({ job_id: 'job-2' }), { status: 200 });
    }
    return new Response(JSON.stringify({ status: 'success', http_status: 403, timestamp: '20261203190000' }), {
      status: 200,
    });
  };

  await assert.rejects(
    () => withKeys(() => savePageNow(PAGE, fetchImpl)),
    /completed with HTTP 403.*not usable/
  );
});

test('a failed SPN job reports the archive error detail', async () => {
  const fetchImpl = async (url) => {
    const target = String(url);
    if (target === SAVE) {
      return new Response(JSON.stringify({ job_id: 'job-3' }), { status: 200 });
    }
    return new Response(JSON.stringify({ status: 'error', status_ext: 'error:invalid-url' }), { status: 200 });
  };

  await assert.rejects(
    () => withKeys(() => savePageNow(PAGE, fetchImpl)),
    /job-3 failed \(error:invalid-url\)/
  );
});

test('without IA keys the anonymous endpoint is still used', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    const target = String(url);
    calls.push(target);
    if (target.startsWith(SAVE)) {
      return new Response('', {
        status: 200,
        headers: { 'content-location': '/web/20261203190000/https://example.test/decisions/' },
      });
    }
    if (target.includes('/web/20261203190000id_/')) {
      return new Response('<html>anonymous</html>', { status: 200 });
    }
    throw new Error('unexpected request: ' + target);
  };

  const result = await withoutKeys(() => savePageNow(PAGE, fetchImpl));

  assert.equal(result.html, '<html>anonymous</html>');
  assert.equal(result.capturedAt, '2026-12-03T19:00:00.000Z');
  assert.equal(calls[0], SAVE + PAGE, 'the anonymous path keeps its GET form');
});
