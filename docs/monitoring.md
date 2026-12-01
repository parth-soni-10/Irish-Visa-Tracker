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
Logpush. Persistent Workers Logs/Logpush therefore live in the separate
monitoring Worker below, not in the Pages project.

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
with the cron secret after the data commit. That is the only scheduled purge
trigger. The monitoring Worker is configured but not deployed, and it does not
call this endpoint. The response reports both the expired rows
`found` and the rows `deleted`, and a count or delete failure, or a table with
more expired rows `found` than `deleted`, returns HTTP 500 with `ok: false`, so
a failed prune cannot look like a clean run. A missing secret or a failed prune
fails the workflow. Set `RETENTION_DAYS` or
`RATE_LIMIT_RETENTION_HOURS` only when changing the documented defaults.

## Monitoring Worker (Workers Logs and Logpush)

`monitoring/worker.js` is configured but not deployed. It is a separate Worker
designed to own the clock for jobs GitHub's scheduler can delay. Every ten
minutes it probes the Pages readiness
endpoint, `/data/freshness.json`, `/data/stream-freshness.json` and
`/data/stamp_1g.json`, applies the per-office dead-man (`cadence_days + 1`),
the stream freshness contracts and the Stamp 1G two-consecutive-day rule,
writes a `monitor_check` record and sends the alert webhook when a check
fails. The 1G check ignores `carried_forward` rows and non-1G categories,
because neither proves the 1G source was read; one carried day stays quiet,
and the second consecutive missing day alerts only after the 18:10 UTC final
attempt. It also dispatches the scrape and source-contract workflows and calls
the alert endpoint directly. It does not dispatch the 1G workflow; that stays
on GitHub's own schedule. It has no user data or request-proxying
responsibility, and it does not own the retention purge.

Because the Worker is not deployed, none of its schedules are active. GitHub
Actions remains the only active scheduler, and `scrape.yml` is the only
scheduled retention purge.

The Worker persists an invocation/dispatch heartbeat in the shared D1
`dispatch_heartbeats` table and rejects a stale or failed expected dispatch
from its ten-minute monitor. Recent rows are available at `GET /heartbeats`
only when `MONITOR_READ_SECRET` is configured and the `X-Monitor-Secret`
header matches; `tools/dispatch-heartbeat.mjs --fetch` writes a local copy for
the SLO check. This is the control-plane check: a healthy page with a dead
dispatcher is still an incident.

Deploying it (not currently deployed):

```bash
npx wrangler deploy --config monitoring/wrangler.toml
npx wrangler secret put ALERT_WEBHOOK_URL --config monitoring/wrangler.toml
npx wrangler secret put GITHUB_DISPATCH_TOKEN --config monitoring/wrangler.toml
npx wrangler secret put ALERTS_CRON_SECRET --config monitoring/wrangler.toml
npx wrangler secret put MONITOR_READ_SECRET --config monitoring/wrangler.toml
```

`GITHUB_DISPATCH_TOKEN` is a fine-grained token with **Actions: write** on this
repository. It cannot start a scrape by itself: the workflow ignores a dispatch
unless its `confirm` input is `run`, and the Worker supplies it. The cron secret
is the same value as the Pages `ALERTS_CRON_SECRET` (or
`SCRAPER_CRON_SECRET`). The five schedules in `monitoring/wrangler.toml` cover
the scrape windows, the daily source-contract probe, the hourly alert safety
net and the ten-minute dead-man. `track_1g.yml` remains on GitHub's schedule;
the Worker only checks its published freshness.

`monitoring/wrangler.toml` enables Workers Logs and `logpush = true`. View the
stored checks under **Workers & Pages → irish-visa-tracker-monitor →
Observability**. `logpush = true` requires Workers Paid. The config currently
has five cron triggers, within Workers Free's five-trigger limit, so no
dispatch has to be dropped. Run `node tools/activation-preflight.mjs` before
deploying.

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

Workers Trace Events Logpush requires the Workers Paid plan and a Logpush job
with an R2/S3/log-provider destination. Create that job in **Analytics & Logs →
Logs** (or through the Logpush API) after deploying; `logpush = true` only marks
the Worker as eligible. No destination credentials belong in this repository.

## External uptime check

The monitor Worker is the primary ten-minute probe once it is deployed (see
above); it is configured but not deployed today. `.github/workflows/uptime.yml`
runs `tools/monitor.mjs` on GitHub's
infrastructure every six hours as an independent fallback: it is outside
Cloudflare, so a Pages outage cannot suppress it, while GitHub's best-effort
scheduler is no longer asked for 96 runs a day. Until the Worker is deployed,
this six-hour job is the only live probe. It checks:

1. `/api/health` returns HTTP 200 with healthy D1 and asset checks.
2. `/data/freshness.json` has every office within its own `cadence_days + 1`
   limit. There is no flat maximum age: Beijing is expected to be quiet for
   weeks while New Delhi is checked daily.
3. `/data/stamp_1g.json` has a verified 1G row newer than two consecutive UTC
   calendar days, checked after the 18:10 UTC final attempt. Carried-forward
   placeholders and other stamp categories do not count; one missing day
   passes and the second fails.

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
| `ALERT_WEBHOOK_URL` | GitHub Actions secrets and the monitor Worker secret | Shared Slack/Teams/Discord/Telegram/generic alert destination |
| `APP_BASE_URL` | Optional GitHub Actions repository variable | Overrides the production origin for the external probe |
| `GITHUB_DISPATCH_TOKEN` | Monitor Worker secret | Fine-grained token with Actions: write; dispatches scrape and source-contract workflows |
| `MONITOR_READ_SECRET` | Monitor Worker secret and local shell only for the read-only heartbeat fetch | Authenticates `GET /heartbeats`; never a Pages or client secret |
| `IA_ACCESS_KEY` / `IA_SECRET_KEY` | GitHub Actions secrets | Authenticated Save Page Now capture for the final Stamp 1G attempt; optional for the monitor, required for the on-demand archive fallback |
| `ALERTS_CRON_SECRET` (or `SCRAPER_CRON_SECRET`) | Pages and monitor Worker secret | Authenticates direct alert calls from Cloudflare; the scrape workflow uses it for retention |

No secret values are stored in this repository.

## Verification

```bash
node --test tests/health.test.mjs tests/monitoring.test.mjs
node tools/check-js-syntax.mjs
node tools/activation-preflight.mjs
MONITOR_BASE_URL=http://127.0.0.1:8801 node tools/monitor.mjs
npx wrangler deploy --dry-run --config monitoring/wrangler.toml
```
