# D1 schema and legacy tables

The live schema is created by ordered migrations in `functions/db-schema.js`.
`schema.sql` is the readable reference copy. Every applied migration is recorded
in `schema_migrations` (id, name, checksum, applied_at); editing an applied
migration fails closed, so a change is always a new entry.

```bash
node --test tests/db-migrations.test.mjs
node tools/schema-inventory.mjs
```

## Legacy tables

Old versions of the site created accounts, email subscriptions, watchlists,
saved searches and employer tables. Current code creates none of them:
`functions/employer.js` deliberately answers `410`/`404`, and there are no
account routes. The local D1 snapshot still contains several of them.

Do **not** drop a table because this file lists it. Production has not been
inventoried from this repository, and the local snapshot is not production.
The order is:

1. **Back up and inventory production.** Export the database and record the
   table list and row counts. Keep the export outside the repository.
2. **Classify.** Run `node tools/schema-inventory.mjs --tables <snapshot>.json`.
   A table is removable only when it is in the snapshot, absent from the active
   schema, and absent from `functions/` (the tool exits non-zero if live code
   still references one).
3. **Verify a restore first.** Follow `docs/runbooks/d1-restore.md`. A backup
   that has never been restored is a hope, not a backup.
4. **Drop in a separate change**, after a second export, with the table list in
   the commit message. Never combine a drop with a deploy.

The local `.wrangler` snapshot is useful for schema shape and tests only. It
contains seeded submissions; never copy its rows into production.

## Current tables

Created by migration 1: `submissions`, `wait_times`, `push_subscriptions`,
`embassy_config`, `visa_type_rules`, `vac_transit_rules`, `admin_tokens`,
`rate_limits`, `conversion_events`, `prediction_feedback`, `client_errors`,
`api_metrics`. Migrations 2 and 3 add the funnel columns and the
community-timeline link to `prediction_feedback`. `schema_migrations` is created
by the runner.
