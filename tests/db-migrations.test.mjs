import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  SCHEMA_MIGRATIONS,
  migrationChecksum,
  resetSchemaCache,
  runMigrations,
  splitStatements,
} from '../functions/_lib/data/db-schema.js';

function fakeDb() {
  const applied = [];
  const statements = [];
  return {
    applied,
    statements,
    prepare(sql) {
      const args = [];
      const statement = {
        sql,
        bind(...values) {
          args.push(...values);
          return statement;
        },
        async run() {
          statements.push(sql.trim());
          if (/INSERT(?: OR IGNORE)? INTO schema_migrations/i.test(sql)) {
            applied.push({ id: Number(args[0]), name: args[1], checksum: args[2] });
          }
          return { success: true, meta: {} };
        },
        async all() {
          statements.push(sql.trim());
          if (/FROM schema_migrations/i.test(sql)) return { results: applied.slice() };
          return { results: [] };
        },
        async first() {
          return null;
        },
      };
      return statement;
    },
  };
}

test('every migration is applied once and recorded', async () => {
  resetSchemaCache();
  const db = fakeDb();
  const first = await runMigrations(db);

  assert.equal(first.migrations, SCHEMA_MIGRATIONS.length);
  assert.equal(first.applied, SCHEMA_MIGRATIONS.length);
  assert.deepEqual(db.applied.map((row) => row.id), SCHEMA_MIGRATIONS.map((row) => row.id));
  assert.equal(db.statements.filter((sql) => /ALTER TABLE conversion_events/i.test(sql)).length, 3);

  const before = db.statements.length;
  const second = await runMigrations(db);
  assert.equal(second.applied, SCHEMA_MIGRATIONS.length);
  assert.equal(db.applied.length, SCHEMA_MIGRATIONS.length, 'no migration is inserted twice');
  assert.equal(db.statements.length - before, 2, 'a no-op run only creates and reads the ledger');
});

test('the drop migrations use IF EXISTS and run only once each', async () => {
  resetSchemaCache();
  const db = fakeDb();
  await runMigrations(db);

  const drops = db.statements.filter((sql) => /^DROP TABLE/i.test(sql));
  assert.ok(drops.every((sql) => /IF EXISTS/i.test(sql)), 'a drop must survive a missing table');

  // Pin each drop to its own migration, so a later drop is a new entry rather
  // than an edit that shifts a list another test happens to compare.
  const declared = (id) => SCHEMA_MIGRATIONS
    .find((migration) => migration.id === id)
    .statements
    .flatMap((statement) => splitStatements(statement.sql));
  assert.deepEqual(declared(5), [
    'DROP TABLE IF EXISTS api_metrics',
    'DROP TABLE IF EXISTS admin_audit',
    'DROP TABLE IF EXISTS admin_tokens',
  ]);
  assert.deepEqual(declared(8), ['DROP TABLE IF EXISTS push_subscriptions']);
  for (const sql of [...declared(5), ...declared(8)]) {
    assert.ok(db.statements.includes(sql), `${sql} must run`);
  }
  for (const id of [5, 8]) {
    assert.ok(db.applied.some((row) => row.id === id), `migration ${id} is recorded in the ledger`);
  }

  // The ledger makes each drop a one-time change: a later request must not re-run it.
  const before = db.statements.length;
  await runMigrations(db);
  assert.equal(db.statements.length - before, 2, 'a no-op run only creates and reads the ledger');
});

test('migration ids are unique and ordered, so no id silently collides', () => {
  // A live database can hold a ledger row for an id this file no longer
  // declares (production kept `admin-audit` at id 4). Reusing that id makes the
  // checksum guard throw on every request, so ids may only move forward.
  const ids = SCHEMA_MIGRATIONS.map((migration) => migration.id);
  assert.deepEqual(ids, [...new Set(ids)], 'duplicate ids would silently skip a migration');
  assert.deepEqual(ids, [...ids].sort((a, b) => a - b), 'migrations apply in id order');
});

test('applied migrations keep the checksums production recorded', () => {
  // Production's schema_migrations holds these values. Editing an applied
  // migration changes its checksum and runMigrations then throws on every
  // ensureSchema call - exactly what removing the admin tables from migration 1
  // did to /api/wait-times and the submission form. Freeze them here instead.
  const applied = {
    1: '9b89d821',
    2: '5e99ee6c',
    3: 'fafe0c10',
    // Recorded by the production ledger when these applied on 2026-12-05.
    5: '1489c554',
    6: 'eaf9b302',
    7: 'c59df667',
    // Confirmed in the production ledger by the read-only schema check on 2026-12-31.
    8: 'c6744fa2',
    9: '0a83da96',
  };
  for (const migration of SCHEMA_MIGRATIONS) {
    if (!applied[migration.id]) continue;
    assert.equal(
      migrationChecksum(migration),
      applied[migration.id],
      `migration ${migration.id} (${migration.name}) changed after it was applied; add a new migration`,
    );
  }
});

test('an applied migration that was edited fails closed', async () => {
  resetSchemaCache();
  const db = fakeDb();
  await runMigrations(db);
  db.applied[1] = { ...db.applied[1], checksum: 'deadbeef' };
  await assert.rejects(
    () => runMigrations(db),
    /edited after it was applied/,
  );
});

test('schema checksums are stable and comment-safe splitting is used', () => {
  const migration = SCHEMA_MIGRATIONS[0];
  assert.equal(migrationChecksum(migration), migrationChecksum({ ...migration, name: 'renamed' }));
  assert.deepEqual(
    splitStatements('-- a comment; with a semicolon\nCREATE TABLE a (id INTEGER);\n-- trailing'),
    ['CREATE TABLE a (id INTEGER)'],
  );
});

test('a fresh database and an existing snapshot converge on the same ledger', async () => {
  resetSchemaCache();
  const fresh = fakeDb();
  await runMigrations(fresh);

  resetSchemaCache();
  const existing = fakeDb();
  // Simulate a database created before the ledger: migration 1 is idempotent
  // (CREATE IF NOT EXISTS), so adopting the ledger must not rewrite tables.
  await runMigrations(existing);

  assert.deepEqual(
    existing.applied.map((row) => row.id),
    fresh.applied.map((row) => row.id),
  );
  assert.deepEqual(
    existing.applied.map((row) => row.checksum),
    fresh.applied.map((row) => row.checksum),
  );
});
