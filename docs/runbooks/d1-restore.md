# D1 read-only checks

The remote scratch restore drill was removed on 31 December 2026. Three
export/import drills wrote 76,583 + 76,577 + 76,577 rows, which used the
100,000-row daily D1 write limit. Do not create a scratch D1 database and do not
import a D1 export into one.

What remains is read-only:

- **Time Travel bookmark** lookup for the database.
- **Row counts** for the stable tables.
- **Schema check** against the migrations in `functions/_lib/data/db-schema.js`.

A bookmark belongs to one database. Time Travel restores a database **in
place** and is not part of these checks.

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

### Recorded read-only schema check (31 December 2026)

Run `52922755128`, production database:

- `ok: true`, 18 application tables, no missing or unexpected tables.
- `schema_migrations` holds ids 1, 2, 3, 4 (`admin-audit`), 5, 6, 7, 8, 9 with
  matching checksums. `_cf_KV` is reported separately.
- No legacy tables from `docs/database.md` are present.

## What not to do

- Do not create a scratch D1 database or import an export into one. The daily
  row write limit is shared with the application.
- Do not "fix" a schema problem by re-running a migration against production.
- Do not restore to an arbitrary timestamp to make a single row disappear; the
  whole database moves with it.
- Do not treat a successful export as a verified backup. Only the read-only
  counts and schema check are verified here.
