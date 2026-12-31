# D1 schema and legacy tables

The live schema is created by ordered migrations in `functions/_lib/data/db-schema.js`,
which is the only source of truth. `schema.sql` is a legacy reference (the `submissions` table plus an unused
`dispatch_heartbeats`) and is not applied at runtime; do not read it as the
current schema. Every applied migration is recorded
in `schema_migrations` (id, name, checksum, applied_at); editing an applied
migration fails closed, so a change is always a new entry.

```bash
node --test tests/db-migrations.test.mjs
node tools/lib/schema-inventory.mjs
```

## Legacy tables

Old versions of the site created accounts, email subscriptions, watchlists,
saved searches and employer tables. Current code creates none of them:
`functions/employer.js` deliberately answers `410`/`404`, and there are no
account routes. The local D1 snapshot still contains several of them.

`push_subscriptions` (browser push) is listed with the same treatment:
migration 8 drops it, and an export taken before that still classifies it as
removable.

Do **not** drop a table because this file lists it. The local snapshot is not
production. The production inventory on 2026-12-05 and the read-only schema
check on 2026-12-31 hold none of the legacy tables below; any future drop still
follows the order:

1. **Back up and inventory production.** Export the database and record the
   table list and row counts. Keep the export outside the repository.
2. **Classify.** Run `node tools/lib/schema-inventory.mjs --tables <snapshot>.json`.
   A table is removable only when it is in the snapshot, absent from the active
   schema, and absent from `functions/` (the tool exits non-zero if live code
   still references one).
3. **Run the read-only checks first.** Follow `docs/runbooks/d1-restore.md`. Do
   not create a scratch D1 database or import the export into one. Check the
   production row counts and schema with SELECTs only.
4. **Drop in a separate change**, after a second export, with the table list in
   the commit message. A drop belongs in its own migration entry in
   `functions/_lib/data/db-schema.js` and nothing else, so the deploy that applies it
   carries no other behaviour change.

The local `.wrangler` snapshot is useful for schema shape and tests only. It
contains seeded submissions; never copy its rows into production.

## Current tables

Created by migration 1: `submissions`, `wait_times`, `embassy_config`,
`visa_type_rules`, `vac_transit_rules`, `rate_limits`, `conversion_events`,
`prediction_feedback`, `client_errors`. Migrations 2 and 3 add
the funnel columns and the verified-source link field on `prediction_feedback`.
Migration 6 creates the Telegram and feedback tables. `schema_migrations` is
created by the runner.

Migration 1's text is frozen, so it still creates `admin_tokens` and `api_metrics`;
migration 5 drops them again. A fresh database passes through the same
create-then-drop sequence as production, and ends without them.

Migration 5 (`drop-unused-admin-tables`) removes `api_metrics`, `admin_audit`
and `admin_tokens`. The retired admin API created them and was their only
writer; no current Function references them. It shipped after the 2026-12-05
export (`sha256 7ab4444e…4d732f`), which restored cleanly with 19 tables and
held 1,695 `api_metrics` rows, 1 `admin_tokens` row and 30 `admin_audit` rows.
The statements use `IF EXISTS`, so the migration is a no-op on a database where
they were already dropped.

Migration 6 (`telegram-and-feedback-tables`) creates `telegram_subscriptions`
(with `idx_telegram_active`), `telegram_links`, `telegram_preferences`,
`office_subscriptions` and `feedback_notify_chats`, and adds the columns that
later features introduced. These five used to be created by the handlers
themselves (`functions/_lib/telegram/telegram.js` and `functions/_lib/telegram/feedback-notify.js` ran their
own `CREATE TABLE IF NOT EXISTS`), so production had them while a fresh database
only got them after the matching endpoint was first hit. The creates are no-ops
on a database that already has the tables, and the duplicate-column errors the
`ALTER`s raise there are ignored. Neither handler runs DDL any more; a test
asserts that.

Migration 8 (`drop-push-subscriptions`) drops `push_subscriptions` and, with it,
`idx_push_endpoint_app_office` and `idx_push_app_embassy`. Browser push was
retired in #189, which deleted the route, the client script and the VAPID
settings that were its only writer; Telegram is the only alert channel. Nothing
under `functions/` reads or writes the table. Like migration 5 it uses
`DROP TABLE IF EXISTS`, so it is a no-op where an operator already pruned the
table, and migration 1's frozen text still creates it on a fresh database. The
2026-12-05 16:46 export still contains the table, but rows written after that
export are not in it. Migration 8 applies lazily on the first `ensureSchema`
request after deploy, so the rollback path is D1 Time Travel to a timestamp
before that request (Time Travel derives a bookmark from a timestamp); record
the deploy time when old rows matter. The 2026-12-31 production schema check
confirms migration 8 is recorded in `schema_migrations` and `push_subscriptions`
is gone.

Migration 9 (`idempotency-keys`) creates `idempotency_keys (scope, key,
created_at, PRIMARY KEY (scope, key))` with `idx_idempotency_keys_created`.
It is the durable claim table for retried or concurrent writes (Telegram
update ids, contact form tokens and email-alert request ids). The helper is
`functions/_lib/data/idempotency.js`; `tools/data/d1-retention.mjs` removes
claims older than seven days.

It is migration 5, not 4, because a live database already holds a ledger row for
id 4 (`admin-audit`, applied 2026-12-04) that this file does not declare. The
runner fails closed when an applied id reappears with a different checksum, so a
new change always takes the next free id rather than filling a gap.

Migration 1 is frozen. #94 deleted the `admin_tokens` and `api_metrics` blocks
from its `SCHEMA` text instead of adding a migration, which changed the checksum
production had recorded and made every `ensureSchema` call throw: `/api/wait-times`
and the submission form returned 500 while `/api/health` and `/api/search` stayed
healthy, because they never migrate. The literal is restored to the applied text
(`9b89d821`), and `tests/db-migrations.test.mjs` now pins the checksums production
recorded for migrations 1-3 and 5-9 so the same edit fails in CI.

## Production schema observation (31 December 2026)

Read-only check in the Source health scrub job
(`node tools/qa/d1-restore-drill.mjs --schema`, run `52922755128`, database
`d7dc618b-1d18-463c-80d0-c9f4d0b9e6ab`, `production: true`):

- **18 application tables**, matching the migration set exactly: no missing and
  no unexpected tables. Cloudflare's internal `_cf_KV` table is reported
  separately and ignored.
- `schema_migrations` holds ids **1, 2, 3, 4 (`admin-audit`), 5, 6, 7, 8, 9**;
  every declared migration checksum matches the current schema file. Migration
  8 (`drop-push-subscriptions`) and migration 9 (`idempotency-keys`) are both
  applied; `push_subscriptions` is absent and `idempotency_keys` exists.
- No legacy tables from the list above are present.

The same step now runs on every monthly archive scrub and fails when the table
set, migration ids or checksums drift from the code.
