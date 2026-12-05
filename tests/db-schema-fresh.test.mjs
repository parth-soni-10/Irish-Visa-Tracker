import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';

import {
  SCHEMA_MIGRATIONS,
  migrationChecksum,
  resetSchemaCache,
  runMigrations,
} from '../functions/db-schema.js';
import { activeTables, inventory } from '../tools/schema-inventory.mjs';

const DROPPED = ['api_metrics', 'admin_tokens', 'admin_audit'];
const KEPT = [
  'submissions', 'wait_times', 'client_errors', 'schema_migrations',
  // Migration 6: created by the request handlers before, so a fresh database
  // only had them after the matching endpoint was hit.
  'telegram_subscriptions', 'telegram_links', 'telegram_preferences',
  'office_subscriptions', 'feedback_notify_chats',
];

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
  assert.deepEqual(ledger, [1, 2, 3, 5, 6]);
});

test('migration 6 creates the telegram and feedback tables with their later columns', async () => {
  resetSchemaCache();
  const db = sqliteD1();
  await runMigrations(db);

  const columns = (table) => db.raw
    .prepare(`PRAGMA table_info(${table})`)
    .all()
    .map((row) => row.name)
    .sort();

  assert.deepEqual(columns('telegram_subscriptions'), [
    'active', 'application_number', 'chat_id', 'created_at', 'embassy',
    'first_alert_sent', 'id', 'immediate', 'last_alert_sent',
  ]);
  assert.deepEqual(columns('telegram_links'), [
    'application_number', 'created_at', 'embassy', 'expires_at', 'linked_at', 'token',
  ]);
  assert.deepEqual(columns('telegram_preferences'), [
    'chat_id', 'digest_frequency', 'digest_hour', 'digest_started_at',
    'digest_timezone', 'last_digest_sent', 'updated_at',
  ]);
  assert.deepEqual(columns('office_subscriptions'), [
    'chat_id', 'created_at', 'last_report_date', 'office',
  ]);
  assert.deepEqual(columns('feedback_notify_chats'), ['added_at', 'chat_id']);

  // Defaults decide what a row looks like when a handler omits the column, so
  // they are part of the contract, not a formatting detail.
  const defaults = (table) => Object.fromEntries(
    db.raw.prepare(`PRAGMA table_info(${table})`).all().map((row) => [row.name, row.dflt_value]),
  );
  assert.equal(defaults('telegram_preferences').digest_hour, '9');
  assert.equal(defaults('telegram_preferences').digest_timezone, "'UTC'");
  assert.equal(defaults('telegram_preferences').digest_frequency, "'off'");
  assert.equal(defaults('telegram_subscriptions').active, '1');
  assert.equal(defaults('telegram_subscriptions').immediate, '1');

  const index = db.raw
    .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_telegram_active'")
    .all();
  assert.equal(index.length, 1, 'the active-subscription index is part of the schema');
});

test('an older database without the later columns gets them from migration 6', async () => {
  // Production got digests and immediate mode after these tables existed, so the
  // migration's CREATE IF NOT EXISTS is a no-op there and the ALTERs are the
  // only thing that adds the columns. Without this test a typo in one ALTER, or
  // a dropped ignoreDuplicate, would only show up in production.
  resetSchemaCache();
  const db = sqliteD1();
  db.raw.exec(`
    CREATE TABLE telegram_subscriptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chat_id TEXT NOT NULL,
      application_number TEXT NOT NULL,
      embassy TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      last_alert_sent TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(chat_id, application_number, embassy)
    );
    CREATE INDEX idx_telegram_active ON telegram_subscriptions(active);
    CREATE TABLE telegram_links (
      token TEXT PRIMARY KEY,
      application_number TEXT NOT NULL,
      embassy TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE telegram_preferences (
      chat_id TEXT PRIMARY KEY,
      digest_frequency TEXT NOT NULL DEFAULT 'off',
      last_digest_sent TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE office_subscriptions (
      chat_id TEXT NOT NULL,
      office TEXT NOT NULL,
      last_report_date TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (chat_id, office)
    );
    CREATE TABLE feedback_notify_chats (
      chat_id TEXT PRIMARY KEY,
      added_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE schema_migrations (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      checksum TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    INSERT INTO telegram_subscriptions (chat_id, application_number, embassy)
      VALUES ('42', '12345678', 'new-delhi');
  `);
  for (const migration of SCHEMA_MIGRATIONS.filter((entry) => entry.id !== 6)) {
    db.raw
      .prepare('INSERT INTO schema_migrations (id, name, checksum) VALUES (?, ?, ?)')
      .run(migration.id, migration.name, migrationChecksum(migration));
  }

  await runMigrations(db);

  const columns = (table) => db.raw.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name);
  assert.ok(columns('telegram_subscriptions').includes('immediate'));
  assert.ok(columns('telegram_subscriptions').includes('first_alert_sent'));
  assert.ok(columns('telegram_links').includes('linked_at'));
  assert.deepEqual(
    columns('telegram_preferences').filter((name) => name.startsWith('digest_')).sort(),
    ['digest_frequency', 'digest_hour', 'digest_started_at', 'digest_timezone'],
  );
  assert.equal(
    db.raw.prepare('SELECT COUNT(*) AS n FROM telegram_subscriptions').get().n,
    1,
    'an ALTER must not disturb existing rows',
  );
  const ids = db.raw.prepare('SELECT id FROM schema_migrations ORDER BY id').all().map((row) => row.id);
  assert.deepEqual(ids, [1, 2, 3, 5, 6]);
});

test('the request handlers no longer run their own DDL', () => {
  // A CREATE TABLE in a handler is how a fresh database drifted from
  // production: the table appeared only after that endpoint was first hit.
  for (const file of ['telegram.js', 'feedback-notify.js']) {
    const source = fs.readFileSync(new URL(`../functions/${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /CREATE\s+TABLE/i, `${file} must not create tables`);
  }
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
