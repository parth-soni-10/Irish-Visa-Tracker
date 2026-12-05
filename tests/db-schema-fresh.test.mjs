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

const DROPPED = ['api_metrics', 'admin_tokens', 'admin_audit', 'push_subscriptions'];
const KEPT = [
  'submissions', 'wait_times', 'client_errors', 'schema_migrations',
  // Migration 6: created by the request handlers before, so a fresh database
  // only had them after the matching endpoint was hit.
  'telegram_subscriptions', 'telegram_links', 'telegram_preferences',
  'office_subscriptions', 'feedback_notify_chats',
  // Migration 7: the same story for the digest and the official-file
  // broadcast. No handler runs DDL any more.
  'digest_broadcasts', 'telegram_official_announcements',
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
  assert.deepEqual(ledger, [1, 2, 3, 5, 6, 7, 8]);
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
  for (const migration of SCHEMA_MIGRATIONS.filter((entry) => ![6, 7].includes(entry.id))) {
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
  assert.deepEqual(ids, [1, 2, 3, 5, 6, 7, 8]);
});

test('migration 7 creates the digest and announcement tables the handlers used to create', async () => {
  resetSchemaCache();
  const db = sqliteD1();
  await runMigrations(db);

  const columns = (table) => db.raw.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name).sort();
  assert.deepEqual(columns('digest_broadcasts'), ['month', 'sent_at']);
  assert.deepEqual(columns('telegram_official_announcements'), ['announced_at', 'entry_id']);

  const column = (table, name) => db.raw
    .prepare(`PRAGMA table_info(${table})`)
    .all()
    .find((row) => row.name === name);
  assert.equal(column('digest_broadcasts', 'sent_at').dflt_value, "datetime('now')");
  assert.equal(column('telegram_official_announcements', 'announced_at').dflt_value, "datetime('now')");
  assert.equal(column('digest_broadcasts', 'sent_at').notnull, 1);
  assert.equal(column('telegram_official_announcements', 'announced_at').notnull, 1);

  // Both are keyed on their single identity column, so a repeated digest month
  // or a re-announced file is rejected by the database itself.
  assert.deepEqual(column('digest_broadcasts', 'month').pk, 1);
  assert.deepEqual(column('telegram_official_announcements', 'entry_id').pk, 1);
});
test('migration 8 drops push_subscriptions and both of its indexes', async () => {
  // A database that predates the drop still has the table (created by the
  // frozen migration-1 text) and its two indexes. Running the migrations must
  // remove all three and record the drop, rather than leaving the table behind
  // the way an edited migration 1 would.
  resetSchemaCache();
  const db = sqliteD1();
  db.raw.exec(`
    CREATE TABLE schema_migrations (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      checksum TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE push_subscriptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      endpoint TEXT NOT NULL,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      application_number TEXT,
      embassy TEXT,
      embassy_slug TEXT,
      last_alert_sent TEXT,
      first_alert_sent TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE UNIQUE INDEX idx_push_endpoint_app_office
      ON push_subscriptions(endpoint, application_number, embassy_slug);
    CREATE INDEX idx_push_app_embassy
      ON push_subscriptions(application_number, embassy);
  `);
  const seed = db.raw.prepare('INSERT INTO schema_migrations (id, name, checksum) VALUES (?, ?, ?)');
  for (const migration of SCHEMA_MIGRATIONS.filter((entry) => entry.id < 8)) {
    seed.run(migration.id, migration.name, migrationChecksum(migration));
  }

  await runMigrations(db);

  const objects = db.raw
    .prepare("SELECT name FROM sqlite_master WHERE name = 'push_subscriptions' OR name LIKE 'idx_push%'")
    .all()
    .map((row) => row.name);
  assert.deepEqual(objects, [], 'the table and both indexes must be gone');
  const ids = db.raw.prepare('SELECT id FROM schema_migrations ORDER BY id').all().map((row) => row.id);
  assert.deepEqual(ids, [1, 2, 3, 5, 6, 7, 8]);
});

test('a fresh database matches the recorded production schema exactly', async () => {
  // The request's success criterion, as a CI invariant: the live D1 shape was
  // recorded as a fixture (minus the retired push table that migration 8 drops),
  // and a database built only from the migrations must reproduce it. This
  // catches a renamed column, a changed default, a missing index or a table that
  // only exists after some endpoint is hit.
  resetSchemaCache();
  const db = sqliteD1();
  await runMigrations(db);

  const fixture = JSON.parse(fs.readFileSync(new URL('./fixtures/d1-schema.json', import.meta.url), 'utf8'));
  const shapeOf = (raw) => {
    const tables = raw
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all()
      .map((row) => row.name);
    const shape = {};
    for (const table of tables) {
      shape[table] = {
        columns: raw.prepare(`PRAGMA table_info("${table}")`).all()
          .map((row) => ({ name: row.name, type: row.type, notnull: row.notnull ? 1 : 0, dflt: row.dflt_value, pk: row.pk }))
          .sort((a, b) => a.name.localeCompare(b.name)),
        indexes: raw.prepare(`PRAGMA index_list("${table}")`).all()
          .map((index) => ({
            name: index.name,
            unique: index.unique ? 1 : 0,
            origin: index.origin,
            columns: raw.prepare(`PRAGMA index_info("${index.name}")`).all().map((row) => row.name),
          }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      };
    }
    return shape;
  };

  // Production carries columns that predate the migrations and that no code
  // writes. The fixture names them, so they are visible and a stale entry here
  // fails: a fresh database must not invent them.
  for (const [table, names] of Object.entries(fixture.legacy_columns || {})) {
    const recorded = fixture.tables[table].columns.map((column) => column.name);
    for (const name of names) {
      assert.ok(recorded.includes(name), `${table}.${name} is listed as legacy but production no longer has it`);
    }
    fixture.tables[table].columns = fixture.tables[table].columns.filter((column) => !names.includes(column.name));
  }

  const fresh = shapeOf(db.raw);
  assert.deepEqual(Object.keys(fresh), Object.keys(fixture.tables), 'the fresh database has the same tables as production');
  for (const table of Object.keys(fixture.tables)) {
    assert.deepEqual(fresh[table], fixture.tables[table], `${table} must match production`);
  }
});

test('no Function runs DDL: every table comes from a migration', () => {
  // A CREATE TABLE in a handler is how a fresh database drifted from
  // production before migration 6. The last two (digest_broadcasts and
  // telegram_official_announcements) moved into migration 7, so the ledger in
  // db-schema.js is now the only place that declares schema.
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) return walk(new URL(`${entry.name}/`, dir));
    return entry.name.endsWith('.js') ? [new URL(entry.name, dir)] : [];
  });

  for (const file of walk(new URL('../functions/', import.meta.url))) {
    if (file.pathname.endsWith('/db-schema.js')) continue;
    const name = file.pathname.split('/').pop();
    const source = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(source, /CREATE\s+(TABLE|INDEX)/i, `${name} must not create tables`);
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

test('a pre-drop production snapshot classifies every dropped table as removable', () => {
  // A dropped table stays in the inventory's legacy list, so an export taken
  // before the drop is classified instead of surfacing as unknown.
  const result = inventory({ snapshotTables: ['submissions', ...DROPPED] });
  assert.deepEqual(result.removable, ['admin_audit', 'admin_tokens', 'api_metrics', 'push_subscriptions']);
  assert.deepEqual(result.unknown, [], 'dropped tables must be classified, not unknown');
  assert.equal(result.references.length, 0);
});
