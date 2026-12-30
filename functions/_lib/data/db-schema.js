/**
 * The tracker's base D1 schema and idempotent bootstrap.
 *
 * Kept out of the router so schema changes are reviewable on their own and
 * can be imported by tests or one-off maintenance scripts without pulling in
 * request routing.
 */

import { PREVIEW_READ_ONLY } from "./db-guard.js";

// Database schema
export const SCHEMA = `
CREATE TABLE IF NOT EXISTS submissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  form TEXT NOT NULL,
  fields TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS wait_times (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  fields TEXT NOT NULL,
  office TEXT NOT NULL,
  visa_type TEXT NOT NULL,
  applied_date TEXT NOT NULL,
  decided_date TEXT NOT NULL,
  outcome TEXT NOT NULL,
  days_waited INTEGER NOT NULL,
  submitted_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_wait_times_filters ON wait_times(office, visa_type);

CREATE TABLE IF NOT EXISTS push_subscriptions (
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

CREATE UNIQUE INDEX IF NOT EXISTS idx_push_endpoint_app_office ON push_subscriptions(endpoint, application_number, embassy_slug);
CREATE INDEX IF NOT EXISTS idx_push_app_embassy ON push_subscriptions(application_number, embassy);

CREATE TABLE IF NOT EXISTS embassy_config (
  slug TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  flag TEXT,
  countries TEXT NOT NULL,
  source TEXT NOT NULL,
  url TEXT NOT NULL,
  schedule TEXT NOT NULL,
  parser TEXT NOT NULL,
  decision_cols TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS visa_type_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  visa_type TEXT NOT NULL,
  subtype TEXT,
  min_app_num INTEGER NOT NULL,
  max_app_num INTEGER NOT NULL,
  confidence REAL NOT NULL DEFAULT 0.5,
  embassy_slug TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_visa_type_range ON visa_type_rules(min_app_num, max_app_num);

CREATE TABLE IF NOT EXISTS vac_transit_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  embassy_slug TEXT NOT NULL,
  vac_city TEXT NOT NULL,
  vac_address TEXT NOT NULL,
  vac_hours TEXT,
  vac_phone TEXT,
  vac_email TEXT,
  required_docs TEXT NOT NULL,
  processing_time TEXT,
  fee TEXT,
  transit_visa_required INTEGER DEFAULT 0,
  transit_exempt_countries TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_vac_embassy ON vac_transit_rules(embassy_slug);

CREATE TABLE IF NOT EXISTS admin_tokens (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT,
  revoked INTEGER DEFAULT 0,
  last_used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Shared fixed-window counters. A row is keyed by bucket, subject and the
-- window's UTC epoch milliseconds, so every edge isolate sees the same count.
CREATE TABLE IF NOT EXISTS rate_limits (
  bucket TEXT NOT NULL,
  subject TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (bucket, subject, window_start)
);
CREATE INDEX IF NOT EXISTS idx_rate_limits_window ON rate_limits(window_start);

-- Conversion funnel. Deliberately contains no email, IP, cookie or free text.
CREATE TABLE IF NOT EXISTS conversion_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event TEXT NOT NULL,
  source TEXT,
  application_number TEXT,
  device TEXT,
  office TEXT,
  session_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_conversion_events_event ON conversion_events(event, created_at);

-- Anonymous, finished-application dates used only to calibrate the published
-- timeline baseline. No application number, email, IP or free text is stored.
CREATE TABLE IF NOT EXISTS prediction_feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  model_version TEXT NOT NULL,
  source_submission_id INTEGER,
  office TEXT NOT NULL,
  visa_type TEXT NOT NULL,
  application_date TEXT NOT NULL,
  decision_date TEXT NOT NULL,
  actual_days INTEGER NOT NULL,
  baseline_days INTEGER NOT NULL,
  baseline_error INTEGER NOT NULL,
  within_14_days INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_prediction_feedback_model ON prediction_feedback(model_version, created_at);

-- Browser failures, reduced to a fixed kind and a pathname. Never a message,
-- stack, query string, application number, IP address or cookie.
CREATE TABLE IF NOT EXISTS client_errors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  path TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_client_errors_created ON client_errors(created_at);

-- Search timing without request content. One row per /api/search request.
CREATE TABLE IF NOT EXISTS api_metrics (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  endpoint TEXT NOT NULL,
  status INTEGER NOT NULL,
  duration_ms INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_api_metrics_endpoint ON api_metrics(endpoint, created_at);
`;

/** Strip full-line SQL comments BEFORE splitting on semicolons. Splitting
 *  first lets a semicolon inside a comment become a bogus SQL statement. */
export function splitStatements(sql) {
  return String(sql || '')
    .replace(/^\s*--.*$/gm, '')
    .split(';')
    .map((statement) => statement.trim())
    .filter(Boolean);
}

/**
 * Ordered, reviewable migrations. Every schema change is one entry; nothing is
 * applied implicitly from a request handler. Migration 1 is the original
 * idempotent base schema, so an existing database that predates this table
 * adopts the ledger without a destructive rewrite.
 *
 * A change that already shipped (for example the conversion funnel columns)
 * keeps its "column may already exist" tolerance: SQLite has no
 * ADD COLUMN IF NOT EXISTS.
 */
export const SCHEMA_MIGRATIONS = Object.freeze([
  {
    id: 1,
    name: 'base-schema',
    statements: [{ sql: SCHEMA }],
  },
  {
    id: 2,
    name: 'conversion-funnel-columns',
    statements: [
      { sql: "ALTER TABLE conversion_events ADD COLUMN device TEXT", ignoreDuplicate: true },
      { sql: "ALTER TABLE conversion_events ADD COLUMN office TEXT", ignoreDuplicate: true },
      { sql: "ALTER TABLE conversion_events ADD COLUMN session_id TEXT", ignoreDuplicate: true },
      { sql: 'CREATE INDEX IF NOT EXISTS idx_conversion_events_session ON conversion_events(session_id, created_at)' },
    ],
  },
  {
    id: 3,
    name: 'prediction-feedback-source',
    statements: [
      { sql: 'ALTER TABLE prediction_feedback ADD COLUMN source_submission_id INTEGER', ignoreDuplicate: true },
      { sql: 'CREATE UNIQUE INDEX IF NOT EXISTS idx_prediction_feedback_source ON prediction_feedback(source_submission_id)' },
    ],
  },
  {
    // Id 4 is taken in a live database by a migration named `admin-audit`
    // (applied 2026-12-04) that this file no longer declares. The ledger keeps
    // it, so reusing id 4 fails closed on the checksum and every ensureSchema
    // call throws. A new change therefore claims the next free id.
    id: 5,
    name: 'drop-unused-admin-tables',
    // The retired admin API (removed with the dashboard) created these three and
    // was their only writer. Nothing under functions/ reads or writes them, but
    // the production export of 2026-12-05 still carried them: 1,695 api_metrics
    // rows, one bootstrap admin token and 30 audit rows. DROP ... IF EXISTS keeps
    // the migration safe on a database where an operator already pruned them.
    statements: [
      { sql: 'DROP TABLE IF EXISTS api_metrics' },
      { sql: 'DROP TABLE IF EXISTS admin_audit' },
      { sql: 'DROP TABLE IF EXISTS admin_tokens' },
    ],
  },
  {
    id: 6,
    name: 'telegram-and-feedback-tables',
    // The Telegram and feedback handlers used to run their own
    // CREATE TABLE IF NOT EXISTS, so a fresh database had these five tables only
    // after the matching endpoint was first hit - while production already had
    // them. They are schema now. The columns added by later features ship here
    // too, because CREATE IF NOT EXISTS does nothing to an existing table.
    statements: [
      {
        sql: `CREATE TABLE IF NOT EXISTS telegram_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id TEXT NOT NULL,
  application_number TEXT NOT NULL,
  embassy TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  immediate INTEGER NOT NULL DEFAULT 1,
  last_alert_sent TEXT,
  first_alert_sent TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(chat_id, application_number, embassy)
)`,
      },
      { sql: 'CREATE INDEX IF NOT EXISTS idx_telegram_active ON telegram_subscriptions(active)' },
      {
        sql: `CREATE TABLE IF NOT EXISTS telegram_links (
  token TEXT PRIMARY KEY,
  application_number TEXT NOT NULL,
  embassy TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  linked_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`,
      },
      {
        sql: `CREATE TABLE IF NOT EXISTS office_subscriptions (
  chat_id TEXT NOT NULL,
  office TEXT NOT NULL,
  last_report_date TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (chat_id, office)
)`,
      },
      {
        sql: `CREATE TABLE IF NOT EXISTS feedback_notify_chats (
  chat_id TEXT PRIMARY KEY,
  added_at TEXT NOT NULL DEFAULT (datetime('now'))
)`,
      },
      {
        sql: `CREATE TABLE IF NOT EXISTS telegram_preferences (
  chat_id TEXT PRIMARY KEY,
  digest_frequency TEXT NOT NULL DEFAULT 'off',
  last_digest_sent TEXT,
  digest_started_at TEXT,
  digest_hour INTEGER NOT NULL DEFAULT 9,
  digest_timezone TEXT NOT NULL DEFAULT 'UTC',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
)`,
      },
      // A database that predates digest mode and preferred delivery hours has
      // the tables without these columns; SQLite has no ADD COLUMN IF NOT EXISTS.
      { sql: 'ALTER TABLE telegram_subscriptions ADD COLUMN immediate INTEGER NOT NULL DEFAULT 1', ignoreDuplicate: true },
      { sql: 'ALTER TABLE telegram_subscriptions ADD COLUMN first_alert_sent TEXT', ignoreDuplicate: true },
      { sql: 'ALTER TABLE telegram_links ADD COLUMN linked_at TEXT', ignoreDuplicate: true },
      { sql: 'ALTER TABLE telegram_preferences ADD COLUMN digest_hour INTEGER NOT NULL DEFAULT 9', ignoreDuplicate: true },
      { sql: "ALTER TABLE telegram_preferences ADD COLUMN digest_timezone TEXT NOT NULL DEFAULT 'UTC'", ignoreDuplicate: true },
      { sql: 'ALTER TABLE telegram_preferences ADD COLUMN digest_started_at TEXT', ignoreDuplicate: true },
    ],
  },
  {
    id: 7,
    name: 'digest-and-announcement-tables',
    // The monthly digest and the official-file broadcast each created their
    // own single-row table on first use, so a fresh database only had them
    // after that endpoint had been hit at least once. Nothing under
    // functions/ runs DDL now: the ledger is the only writer of schema.
    statements: [
      {
        sql: `CREATE TABLE IF NOT EXISTS digest_broadcasts (
  month TEXT PRIMARY KEY,
  sent_at TEXT NOT NULL DEFAULT (datetime('now'))
)`,
      },
      {
        sql: `CREATE TABLE IF NOT EXISTS telegram_official_announcements (
  entry_id TEXT PRIMARY KEY,
  announced_at TEXT NOT NULL DEFAULT (datetime('now'))
)`,
      },
    ],
  },
  {
    id: 8,
    name: 'drop-push-subscriptions',
    // Browser push was retired in #189; this table was its last piece and no
    // Function reads or writes it. DROP ... IF EXISTS makes the change a no-op
    // where an operator already pruned it. Details: docs/database.md.
    statements: [
      { sql: 'DROP TABLE IF EXISTS push_subscriptions' },
    ],
  },
  {
    id: 9,
    name: 'idempotency-keys',
    // A small durable claim table for write paths whose side effects must happen
    // at most once under a retry or a concurrent double-fire: Telegram update
    // ids, form submission tokens and one-time email alert request ids. Each
    // claim is a primary-key insert so only one request can win it.
    statements: [
      {
        sql: `CREATE TABLE IF NOT EXISTS idempotency_keys (
  scope TEXT NOT NULL,
  key TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (scope, key)
)`,
      },
      { sql: 'CREATE INDEX IF NOT EXISTS idx_idempotency_keys_created ON idempotency_keys(created_at)' },
    ],
  },
]);

/** Small deterministic checksum: enough to detect a silently edited migration. */
export function migrationChecksum(migration) {
  const text = (migration.statements || []).map((statement) => statement.sql).join('\n');
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

let schemaPromise = null;

/** Reset the per-isolate cache. Tests only. */
export function resetSchemaCache() {
  schemaPromise = null;
}

/** True when a migration statement failed only because it was already applied. */
export function isDuplicateColumnError(error) {
  return /duplicate column|already exists/i.test(String(error && error.message));
}

/**
 * Apply every pending migration exactly once and record it. The ledger is the
 * source of truth. A fresh database and production converge on the migrations
 * declared here, but a database can also hold a ledger row for an id this file
 * no longer declares (production kept `admin-audit` at id 4), so compare the
 * declared ids rather than the row count. Re-running is a no-op.
 */
export async function runMigrations(db) {
  if (!db) throw new Error('D1 binding missing');
  // Some unit-test stand-ins implement first()/run() but not all(). They still
  // exercise the same DDL; they simply cannot carry a ledger. Production D1
  // always has all(), so the checksum guard is never skipped there.
  let ledger = false;
  try {
    const probe = db.prepare('SELECT id, name, checksum FROM schema_migrations');
    ledger = Boolean(probe && typeof probe.all === 'function');
  } catch {
    ledger = false;
  }
  const applied = new Map();
  if (ledger) {
    await db.prepare(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        checksum TEXT NOT NULL,
        applied_at TEXT NOT NULL DEFAULT (datetime('now'))
      )
    `).run();
    const appliedRows = await db.prepare('SELECT id, name, checksum FROM schema_migrations').all();
    for (const row of (appliedRows && appliedRows.results) || []) {
      applied.set(Number(row.id), row);
    }
  }

  for (const migration of SCHEMA_MIGRATIONS) {
    const checksum = migrationChecksum(migration);
    const previous = applied.get(migration.id);
    if (previous) {
      if (String(previous.checksum) !== checksum) {
        throw new Error(
          `Migration ${migration.id} (${migration.name}) was edited after it was applied. ` +
          'Add a new migration instead of changing an applied one.'
        );
      }
      continue;
    }

    for (const [index, statement] of (migration.statements || []).entries()) {
      for (const sql of splitStatements(statement.sql)) {
        try {
          await db.prepare(sql).run();
        } catch (error) {
          if (statement.ignoreDuplicate && isDuplicateColumnError(error)) continue;
          console.error(`Migration ${migration.id} statement ${index} failed:`, sql.substring(0, 300));
          console.error('Error:', error.message);
          throw error;
        }
      }
    }
    if (ledger) {
      await db.prepare(
        'INSERT OR IGNORE INTO schema_migrations (id, name, checksum) VALUES (?, ?, ?)'
      ).bind(migration.id, migration.name, checksum).run();
    }
    applied.set(migration.id, { id: migration.id, name: migration.name, checksum });
  }
  return { applied: applied.size, migrations: SCHEMA_MIGRATIONS.length };
}

export async function ensureSchema(db) {
  // A preview deployment gets a read-only binding; it must not migrate.
  if (!db || db[PREVIEW_READ_ONLY]) return;
  // Cache the in-flight run, not just its success: concurrent first requests in
  // one isolate must share a single migration pass instead of racing inserts.
  if (!schemaPromise) {
    schemaPromise = runMigrations(db).catch((error) => {
      schemaPromise = null;
      throw error;
    });
  }
  return schemaPromise;
}
