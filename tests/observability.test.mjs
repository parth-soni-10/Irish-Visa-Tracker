import assert from 'node:assert/strict';
import { test } from 'node:test';

import { handleClientError, sanitizePath } from '../functions/_lib/http/client-errors.js';

function errorDB() {
  const rows = { client_errors: [] };
  return {
    rows,
    prepare(sql) {
      return {
        args: [],
        bind(...args) { this.args = args; return this; },
        async run() {
          if (/INSERT INTO client_errors/.test(sql)) rows.client_errors.push(this.args);
          return { success: true };
        },
        async first() {
          return { count: 0 };
        },
        async all() {
          return {
            results: rows.client_errors.map((row) => ({
              kind: row[0], path: row[1], created_at: '2026-11-28 00:00:00'
            }))
          };
        }
      };
    }
  };
}

function post(body) {
  return new Request('https://tracker.test/api/client-errors', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
}

test('client errors accept only the fixed vocabulary (+2 more)', async () => {
  await (async () => {
    const env = { DB: errorDB() };
    const accepted = await handleClientError(post({ kind: 'script_error', path: '/help?q=private' }), env);
    assert.equal(accepted.status, 202);
    assert.deepEqual(env.DB.rows.client_errors, [['script_error', '/help']]);

    const rejected = await handleClientError(post({ kind: 'free text', path: '/help' }), env);
    assert.equal(rejected.status, 400);
    assert.equal(env.DB.rows.client_errors.length, 1);
  })();
  await (async () => {
    assert.equal(sanitizePath('/reports/new-delhi/2026-11-24?utm=1'), '/reports/new-delhi/2026-11-24');
    assert.equal(sanitizePath('/<script>'), '/');
    assert.equal(sanitizePath('https://elsewhere.test/private'), '/');
  })();
});
