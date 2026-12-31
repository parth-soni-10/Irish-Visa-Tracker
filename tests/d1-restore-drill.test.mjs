import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  COUNTED_TABLES,
  clonePlan,
  compareProductionSchema,
  flagValue,
  getBookmark,
  getProductionSchema,
  productionDatabaseId,
  queryRows,
  restoreToBookmark,
  timeTravelUrl,
} from '../tools/qa/d1-restore-drill.mjs';
import { activeTables } from '../tools/lib/schema-inventory.mjs';
import { SCHEMA_MIGRATIONS, migrationChecksum } from '../functions/_lib/data/db-schema.js';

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

test('CLI flags accept both equals and separate values', () => {
  assert.equal(flagValue(['--database=abc'], '--database'), 'abc');
  assert.equal(flagValue(['--database', 'abc'], '--database'), 'abc');
  assert.equal(flagValue(['--timestamp=2026-12-04T00:00:00Z'], '--timestamp'), '2026-12-04T00:00:00Z');
  assert.equal(flagValue(['--timestamp', '2026-12-04T00:00:00Z'], '--timestamp'), '2026-12-04T00:00:00Z');
  assert.equal(flagValue(['--database', '--counts'], '--database'), '', 'a missing value must not consume the next flag');
  assert.equal(flagValue([], '--database'), '');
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

test('production schema comparison accepts the active tables, _cf_KV and historical admin-audit row', () => {
  const migrations = [
    ...SCHEMA_MIGRATIONS.map((migration) => ({
      id: migration.id,
      name: migration.name,
      checksum: migrationChecksum(migration),
    })),
    { id: 4, name: 'admin-audit', checksum: 'legacy-checksum' },
  ];
  const result = compareProductionSchema({ tables: [...activeTables(), '_cf_KV'], migrations });
  assert.equal(result.ok, true, result.blockers.join('; '));
  assert.equal(result.tableCount, 18);
  assert.deepEqual(result.internalTables, ['_cf_KV']);
  assert.deepEqual(result.missingTables, []);
  assert.deepEqual(result.unexpectedTables, []);
  assert.deepEqual(result.missingMigrations, []);
  assert.deepEqual(result.checksumMismatches, []);
  assert.deepEqual(result.legacyApplied, [{ id: 4, name: 'admin-audit' }]);
  assert.deepEqual(result.unknownMigrations, []);
});

test('production schema comparison flags missing or legacy tables, missing migrations and checksum drift', () => {
  const migrations = SCHEMA_MIGRATIONS
    .filter((migration) => migration.id !== 8)
    .map((migration) => ({
      id: migration.id,
      name: migration.name,
      checksum: migration.id === 9 ? 'deadbeef' : migrationChecksum(migration),
    }));
  const tables = activeTables().filter((name) => name !== 'idempotency_keys');
  tables.push('push_subscriptions');
  const result = compareProductionSchema({ tables, migrations });
  assert.equal(result.ok, false);
  assert.ok(result.missingTables.includes('idempotency_keys'));
  assert.ok(result.unexpectedTables.includes('push_subscriptions'));
  assert.ok(result.missingMigrations.includes(8));
  assert.deepEqual(result.checksumMismatches.map((row) => row.id), [9]);
  assert.ok(result.blockers.some((line) => /missing tables/.test(line)));
  assert.ok(result.blockers.some((line) => /missing migrations/.test(line)));
  assert.ok(result.blockers.some((line) => /checksum mismatches/.test(line)));
});

test('production schema check reads only SELECT queries and evaluates the live shape', async () => {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    const body = JSON.parse(options.body);
    calls.push({ url, method: options.method || 'GET', sql: body.sql });
    const results = /sqlite_master/.test(body.sql)
      ? activeTables().map((name) => ({ name })).concat([{ name: '_cf_KV' }])
      : SCHEMA_MIGRATIONS.map((migration) => ({
        id: migration.id,
        name: migration.name,
        checksum: migrationChecksum(migration),
      })).concat([{ id: 4, name: 'admin-audit', checksum: 'legacy-checksum' }]);
    return { ok: true, json: async () => ({ success: true, result: [{ results }] }) };
  };
  const result = await getProductionSchema({ account: ACCOUNT, database: DATABASE, fetchImpl });
  assert.equal(result.ok, true, result.blockers.join('; '));
  assert.equal(result.tableCount, 18);
  assert.deepEqual(calls.map((call) => call.method), ['POST', 'POST']);
  assert.ok(calls.every((call) => /^SELECT\b/i.test(call.sql)));
  assert.ok(calls.every((call) => /\/query$/.test(call.url)));
  await assert.rejects(
    () => queryRows({ account: ACCOUNT, database: DATABASE, sql: 'DELETE FROM submissions', fetchImpl }),
    /only allow SELECT/,
  );
});

test('production schema check rejects an unknown ledger migration', () => {
  const migrations = [
    ...SCHEMA_MIGRATIONS.map((migration) => ({
      id: migration.id,
      name: migration.name,
      checksum: migrationChecksum(migration),
    })),
    { id: 99, name: 'mystery', checksum: 'x' },
  ];
  const result = compareProductionSchema({ tables: activeTables(), migrations });
  assert.equal(result.ok, false);
  assert.deepEqual(result.unknownMigrations, [{ id: 99, name: 'mystery' }]);
});
