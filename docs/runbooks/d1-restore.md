# D1 restore and recovery drill

Two different things are often called "restore":

- **Time Travel** reverts one database **in place** to a bookmark or timestamp.
- **Export/import** copies data into a **different** database.

A bookmark belongs to one database, so it cannot be applied to a scratch
database. Drill with export/import; use Time Travel only for a real in-place
recovery, with the returned `previous_bookmark` recorded for roll-forward.

## Read-only preflight

```bash
CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... \
  node tools/qa/d1-restore-drill.mjs --timestamp=2026-12-04T00:00:00Z --counts
```

This returns the nearest bookmark at or before the timestamp and the row counts
of the stable tables. It never writes. The response includes
`"readOnly": true` and `"production": true|false`.

The monthly Source health scrub job runs `--counts` and `--schema`. `--schema`
reads `sqlite_master` and `schema_migrations` with SELECTs only and compares
them with the migration set in `functions/_lib/data/db-schema.js`; it fails on
missing or unexpected tables, missing migrations, checksum drift or unknown
ledger rows.

### Recorded read-only preflight (31 December 2026)

Run `52922755128`, database `d7dc618b-1d18-463c-80d0-c9f4d0b9e6ab`
(`production: true`), bookmark
`00001447-00000000-00005152-b771117de4bad6737dd1f50b97457ae3`:

| Table | Rows |
| --- | ---: |
| submissions | 1 |
| conversion_events | 18,898 |
| client_errors | 218 |
| rate_limits | 41 |
| telegram_subscriptions | 15 |
| prediction_feedback | 0 |
| wait_times | 2 |

This is the read-only preflight only; the export/import drill into a separate
scratch database has still not been executed.

## Drill into a scratch database

```bash
node tools/qa/d1-restore-drill.mjs --plan --timestamp=2026-12-04T00:00:00Z
```

The plan prints the `wrangler d1 time-travel info`, `d1 export`, `d1 create` and
`d1 execute` commands. Run them with a token scoped to D1, then compare counts:

```bash
node tools/qa/d1-restore-drill.mjs --database=<drill-uuid> --counts
```

Expected: the same table list and the same counts as the preflight, and the
migrations table lists every migration in `functions/_lib/data/db-schema.js`. Record the
bookmark, timestamp, both count sets and the operator in the recovery log.
Delete the scratch database afterwards.

## In-place recovery (maintenance window only)

1. Take a fresh export and record the current bookmark.
2. Announce the window; the app will serve 503 from `/api/health` while D1 is
   restoring.
3. Restore only after the drill reproduced the expected counts. The drill tool
   deliberately refuses to restore the production database id, so use Wrangler
   for the in-place production restore:

```bash
npx wrangler d1 time-travel restore irish-visa-tracker-submissions \
  --bookmark=<bookmark>
```

Wrangler prints the new bookmark and the previous bookmark. Record both: the
previous bookmark is the roll-forward path if the restored state is wrong.
The tool's `--restore` path exists only for scratch databases and requires
`--allow-in-place`.

4. Run `node tools/qa/smoke-deploy.mjs` and check `/api/health` reports D1 healthy.
5. Record what was lost between the bookmark and the failure.

## What not to do

- Do not "fix" a restore by re-running a migration against production.
- Do not restore to an arbitrary timestamp to make a single row disappear; the
  whole database moves with it.
- Do not treat a successful export as a verified backup. Only the drill counts.
