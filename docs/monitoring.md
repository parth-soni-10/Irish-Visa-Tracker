# Monitoring and alerting

Sentry was removed from the application; there is no Sentry DSN, SDK or browser
loader left. Monitoring now has five small pieces, chosen so a monitoring outage
cannot take down the tracker.

## Readiness endpoint

`GET /api/health` (alias `GET /health`) is the probe used by every monitor. It
returns `200` only when both dependencies work:

- D1 answers `SELECT 1`.
- The Pages asset binding serves `/data/data_manifest.json`.

Anything else returns `503` with `status: "degraded"` and no internal error
message. The response is `Cache-Control: no-store` and uses `X-Request-Id` so a
probe can be correlated with the structured logs.

```bash
curl -fsS https://irishvisaupdatetracker.pages.dev/api/health
```

## Application error logs

`functions/monitoring.js` emits one JSON object per API request, failed static
request or uncaught exception. The shape is stable and contains no request
bodies, query strings, IP addresses, cookies or email addresses:

```json
{"timestamp":"...","level":"info","event":"request","service":"irish-visa-tracker","request_id":"...","method":"GET","path":"/api/health","duration_ms":12,"status":200,"outcome":"ok"}
```

View live logs from a deployment:

```bash
npx wrangler pages deployment tail --project-name=irishvisaupdatetracker
```

The Cloudflare dashboard shows the same stream under the deployment's
**View details → Functions** view. Cloudflare Pages Functions logs are live
only: they are not stored and Pages does not support Workers Logs or Workers
Logpush. Nothing in this repository relies on Workers Logs or Logpush.

## Search latency and client errors

Two bounded D1 tables back the application-level view. Both are created by
`ensureSchema` and neither stores a request body, query string, IP address,
application number or free text:

| Table | Contents |
| --- | --- |
| `api_metrics` | `endpoint`, `status`, `duration_ms`, `created_at` for `/api/search` only |
| `client_errors` | fixed `kind`, page `path`, `created_at` |

The browser beacon `/scripts/error-reporting.js` posts to
`POST /api/client-errors` with one of `script_error`, `unhandled_rejection`,
`chunk_load`, `api_error` or `api_timeout`, plus `location.pathname`. The
handler strips query strings and rejects any other kind. Reporting is
best-effort and never interrupts the page.

Admin reads (bearer token required):

```bash
curl -fsS -H "Authorization: Bearer $ADMIN_DASHBOARD_TOKEN" \
  https://irishvisaupdatetracker.pages.dev/api/admin/latency
curl -fsS -H "Authorization: Bearer $ADMIN_DASHBOARD_TOKEN" \
  https://irishvisaupdatetracker.pages.dev/api/admin/errors
curl -fsS -H "Authorization: Bearer $ADMIN_DASHBOARD_TOKEN" \
  'https://irishvisaupdatetracker.pages.dev/api/admin/funnel?days=7'
```

`/api/admin/latency` reports the last 7 days: samples, failures, p95 and whether
p95 is within `SEARCH_P95_TARGET_MS` (default **1000 ms**). A successful search
must not fail because metric storage is unavailable; the recorder logs a warning
and returns without changing the response.

`/api/admin/funnel?days=7` reports event counts and distinct page sessions for
the first clean post-deploy week. Its `health` block flags a window with events
but no homepage view, low page-session coverage, or unusually high event volume
per session. The daily **Funnel instrumentation health** workflow runs
`tools/funnel-alert.mjs`; it skips a genuinely quiet window and sends
`ALERT_WEBHOOK_URL` when events are malformed. The deploy smoke check remains a
separate guard for a bundle that lacks the event names entirely.

Coverage is intentionally measured only over client events from the first
session-keyed event onward. Before that point, legacy rows would make a healthy
deployment look broken for a full seven-day window. The health response exposes
`clientEvents`, `coverageStartedAt`, `coverageMeetsMinimum` and
`coverageStatus`, and the daily job does not raise a coverage alarm while the
post-deployment sample is still below the minimum.

Alert delivery failures are written as the server-only `alert_delivery_failed`
event. The hourly **Decision Alerts** workflow now fails when the runner reports
any failed send, so a blocked Telegram chat or expired push endpoint reaches the
shared alert path instead of only a log line. Permanent Telegram failures
(blocked bot, missing chat, deactivated user) deactivate that subscription.

`POST /api/admin/retention` removes aggregate funnel rows, expired rate-limit
counters and suggestion, feedback and correction rows older than seven days.
The daily **Scrape Visa Decisions** workflow runs `tools/retention-purge.sh`
after the data commit; that shared script is the only caller, and the manual
**Funnel and form retention** workflow re-runs it. With
`CLOUDFLARE_API_TOKEN` (D1: Edit) and `CLOUDFLARE_ACCOUNT_ID` the shared script
queries D1 directly, so the routine purge does not need the cron secret; without
them it falls back to the authenticated endpoint and its cron secret. The
response reports both the expired rows `found` and the rows `deleted`, and a
count or delete failure, or a table with more expired rows `found` than
`deleted`, fails the run, so a failed prune cannot look like a clean run. If
neither the direct token nor the endpoint secret is configured, the workflow
fails instead of silently skipping. Set `RETENTION_DAYS` or
`RATE_LIMIT_RETENTION_HOURS` only when changing the documented defaults; put the
same values in the Pages environment and in the repository variables so the
direct and endpoint paths prune to the same age.

## Scheduled checks run on GitHub, not Cloudflare

There is no monitoring Worker. The account carries no Worker, no cron
trigger and no Logpush job, because every scheduled check now runs on GitHub
Actions:

| Check | Where | Cadence |
| --- | --- | --- |
| Readiness, per-office freshness, stream contracts, Stamp 1G | `uptime.yml` → `tools/monitor.mjs` | every six hours |
| Decision alerts | `alerts.yml` → `POST /api/alerts/run` | hourly |
| Data jobs and the retention purge | `scrape.yml`, `track_1g.yml`, `track_permits.yml`, `timelines.yml` | their own schedules |
| Failed runs | `cron-failure-alerts.yml` | on failure |

The run log is the persisted record Workers Logs used to hold. The cost of
that move is cadence: a six-hourly probe cannot see a ten-minute outage, but
it spends no Cloudflare request, cron or Logpush quota, and `/api/health`
plus the alert, scrape and failure workflows cover the rest. `ALERT_WEBHOOK_URL`
is the shared destination for every one of them.

## Manual Stamp 1G observation

If both the live page and the archive fail, an operator can record the date
shown on the ISD page without waiting for a scrape. Run **Track Stamp 1G
Processing Date** from the Actions tab, enter the page's processing date in
`YYYY-MM-DD`, and add a note saying where it was read. The workflow calls
`track_1g.py --manual-processing-date`, which writes the row with `manual:
true`, `operator` (the GitHub actor), `note` and the entry time. It is an
observation, not a backfill: it does not invent rows, does not run a scrape,
does not overwrite a real automated observation, and refuses a date older than
the newest verified one. Leave `processing_date` empty for a normal scrape.

## External uptime check

This is the only scheduled probe, so it is what notices a Pages outage.
`.github/workflows/uptime.yml` runs `tools/monitor.mjs` on GitHub infrastructure
every six hours: it is outside Cloudflare, so a Pages outage cannot suppress
it, while GitHub's best-effort scheduler is not asked for 96 runs a day. It
checks:

1. `/api/health` returns HTTP 200 with healthy D1 and asset checks.
2. `/data/freshness.json` has every office within its own `cadence_days + 1`
   limit. There is no flat maximum age: Beijing is expected to be quiet for
   weeks while New Delhi is checked daily.
3. `/data/stamp_1g.json` has a verified 1G row for every completed UTC day.
   Carried-forward placeholders and other stamp categories do not count. The
   first completed day without a verified observation fails the probe; a
   second consecutive day is the stale-source threshold.

The 1G workflow records a blocked final attempt as `skipped` with a warning
rather than a failed run. The day-level alert lives here: once a UTC day ends
without a verified observation, the next probe names the missing day instead
of waiting for a second one.

A failure fails the workflow and posts to `ALERT_WEBHOOK_URL` when the
repository secret is configured. Without the secret, the failed workflow is the
fallback notification. The same endpoint can be used by an external uptime
service (for example, an HTTP monitor every five minutes with the expected body
`"status": "healthy"`); no additional application code is needed.

## Failed cron runs

`.github/workflows/cron-failure-alerts.yml` listens for failed runs of the
scraper, alerts, digest, exports, ML retraining, community timeline, Stamp 1G
and permit workflows, whatever triggered them (schedule, workflow_dispatch or
push). It posts the workflow name, conclusion, trigger and run URL to
`ALERT_WEBHOOK_URL`. If the secret is absent, the job records the failure in a
GitHub issue instead — one open issue per workflow, commented on for each later
failure — and adds a `::warning::` to the run summary. That needs no setup and
notifies the repository owner, and it keeps the alert job green because the
original run is already red: a missing channel must not turn one failure into
two. A configured endpoint that rejects the POST still fails the alert job, so
a broken alerting path stays visible.

GitHub's native scheduled-workflow notification goes only to the person who
last changed the cron syntax, and a manual dispatch notifies only the account
that started it, so the webhook is the shared team alert path.
GitHub does not emit a failure event when a scheduled run is skipped entirely;
the external health and data-freshness probe covers that case.

## Required repository configuration

| Name | Where | Purpose |
|---|---|---|
| `ALERT_WEBHOOK_URL` | GitHub Actions secret | Shared Slack/Teams/Discord/Telegram/generic alert destination |
| `APP_BASE_URL` | Optional GitHub Actions repository variable | Overrides the production origin for the external probe |
| `IA_ACCESS_KEY` / `IA_SECRET_KEY` | GitHub Actions secrets | Authenticated Save Page Now capture for the final Stamp 1G attempt; optional for the monitor, required for the on-demand archive fallback |
| `ALERTS_CRON_SECRET` (or `SCRAPER_CRON_SECRET`) | Pages and GitHub Actions secret | Authenticates the alert and digest endpoints; the retention fallback uses it when direct D1 is unavailable |
| `RETENTION_DAYS` / `RATE_LIMIT_RETENTION_HOURS` | Optional Pages environment variables and GitHub Actions repository variables | Override the documented purge ages; keep both copies in sync |

No secret values are stored in this repository.

## Verification

```bash
node --test tests/health.test.mjs tests/monitoring.test.mjs
node tools/check-js-syntax.mjs
node tools/activation-preflight.mjs
MONITOR_BASE_URL=http://127.0.0.1:8801 node tools/monitor.mjs
```
