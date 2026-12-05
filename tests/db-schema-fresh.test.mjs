import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';

import { resetSchemaCache, runMigrations } from '../functions/db-schema.js';
import { activeTables, inventory } from '../tools/schema-inventory.mjs';

const DROPPED = ['api_metrics', 'admin_tokens', 'admin_audit'];
const KEPT = ['submissions', 'wait_times', 'client_errors', 'schema_migrations'];

/** Minimal D1-shaped adapter so runMigrations executes real SQLite statements. */
function sqliteD1() {
  const raw = new DatabaseSync(':memory:');
  return {
    raw,
    prepare(sql) {
      let args = [];
      const statement = {
        bind(...values) {
          args = values;
          return statement;
        },
        async run() {
          raw.prepare(sql).run(...args);
          return { success: true, meta: {} };
        },
        async all() {
          return { results: raw.prepare(sql).all(...args) };
        },
        async first() {
          return raw.prepare(sql).get(...args) ?? null;
        },
      };
      return statement;
    },
  };
}

test('a real database finishes with the dropped tables gone', async () => {
  resetSchemaCache();
  const db = sqliteD1();
  await runMigrations(db);

  const tables = db.raw
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all()
    .map((row) => row.name);

  for (const name of DROPPED) {
    assert.ok(!tables.includes(name), `${name} must not survive the migrations`);
  }
  for (const name of KEPT) {
    assert.ok(tables.includes(name), `${name} should still exist`);
  }
  const ledger = db.raw
    .prepare('SELECT id FROM schema_migrations ORDER BY id')
    .all()
    .map((row) => row.id);
  assert.deepEqual(ledger, [1, 2, 3, 5]);
});

test('a migration that fails for a real reason is not swallowed', () => {
  assert.throws(
    () => activeTables({
      migrations: [{
        id: 99,
        name: 'broken',
        statements: [{ sql: 'ALTER TABLE missing_table ADD COLUMN x TEXT', ignoreDuplicate: true }],
      }],
    }),
    /no such table/i,
    'ignoreDuplicate must not hide a genuine failure',
  );
});

test('a pre-drop production snapshot still classifies the three as removable', () => {
  const result = inventory({ snapshotTables: ['submissions', ...DROPPED] });
  assert.deepEqual(result.removable, ['admin_audit', 'admin_tokens', 'api_metrics']);
  assert.deepEqual(result.unknown, [], 'the three must be classified, not unknown');
  assert.equal(result.references.length, 0);
});
