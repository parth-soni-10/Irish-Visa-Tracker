import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  COUNTED_TABLES,
  clonePlan,
  getBookmark,
  productionDatabaseId,
  restoreToBookmark,
  timeTravelUrl,
} from '../tools/qa/d1-restore-drill.mjs';
import { activeTables } from '../tools/lib/schema-inventory.mjs';

const ACCOUNT = 'acct-123';
const DATABASE = 'db-456';

test('Time Travel URLs use the documented bookmark and restore endpoints', () => {
  assert.equal(
    timeTravelUrl({ account: ACCOUNT, database: DATABASE, action: 'bookmark' }),
    'https://api.cloudflare.com/client/v4/accounts/acct-123/d1/database/db-456/time_travel/bookmark',
  );
  assert.equal(
    timeTravelUrl({
      account: ACCOUNT,
      database: DATABASE,
      action: 'restore',
      params: { bookmark: 'bm-1' },
    }),
    'https://api.cloudflare.com/client/v4/accounts/acct-123/d1/database/db-456/time_travel/restore?bookmark=bm-1',
  );
});

test('preflight is a GET and restore is an explicit POST', async () => {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, method: options.method || 'GET' });
    return { ok: true, json: async () => ({ success: true, result: { bookmark: 'bm-1' } }) };
  };

  const bookmark = await getBookmark({ account: ACCOUNT, database: DATABASE, timestamp: '2026-12-04T00:00:00Z', fetchImpl });
  assert.equal(bookmark.bookmark, 'bm-1');
  assert.equal(calls[0].method, 'GET');
  assert.match(calls[0].url, /time_travel\/bookmark\?timestamp=/);

  await restoreToBookmark({ account: ACCOUNT, database: DATABASE, bookmark: 'bm-1', fetchImpl });
  assert.equal(calls[1].method, 'POST');
  assert.match(calls[1].url, /time_travel\/restore\?bookmark=bm-1/);
});

test('restore refuses to guess a bookmark', async () => {
  await assert.rejects(
    () => restoreToBookmark({ account: ACCOUNT, database: DATABASE }),
    /bookmark or timestamp is required/,
  );
});

test('the clone plan never restores production in place', () => {
  const plan = clonePlan(DATABASE, { timestamp: '2026-12-04T00:00:00Z' });
  assert.ok(plan.some((step) => step.includes('wrangler d1 export')));
  assert.ok(plan.some((step) => step.includes('wrangler d1 create irish-visa-tracker-drill')));
  assert.ok(plan.some((step) => step.includes('wrangler d1 execute irish-visa-tracker-drill')));
  assert.ok(plan.every((step) => !/time-travel restore/.test(step)));
});

test('the production id comes from wrangler.toml', () => {
  assert.match(productionDatabaseId(), /^[0-9a-f-]{36}$/);
});

test('the restore drill counts only tables the migrations leave in place', () => {
  // --counts queries every name here with a real SELECT, so a table that a
  // migration dropped would fail the drill's preflight: the counts would come
  // back null and the restore would look unsafe. Keep the list in step.
  const active = new Set(activeTables());
  assert.ok(!COUNTED_TABLES.includes('push_subscriptions'), 'the retired push table is not counted');
  for (const table of COUNTED_TABLES) {
    assert.ok(active.has(table), `${table} is counted by the drill but no migration creates it`);
  }
});
