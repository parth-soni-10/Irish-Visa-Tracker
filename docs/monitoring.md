# Monitoring and alerting

Sentry was removed from the application; there is no Sentry DSN, SDK or browser
loader left. One scheduled **Consolidated Monitor** workflow covers uptime,
freshness, the funnel, search latency and weekly coverage; decision alerts stay
separate so a monitoring failure cannot suppress them.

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

`functions/_lib/http/monitoring.js` emits one JSON object per API request, failed static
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

## Client errors

`client_errors` backs the application-level view. It is created by
`ensureSchema` and stores no request body, query string, IP address,
application number or free text: a fixed failure `kind`, the page `path` and
`created_at`.

The browser beacon `/scripts/error-reporting.js` posts to
`POST /api/client-errors` with one of `script_error`, `unhandled_rejection`,
`chunk_load`, `api_error` or `api_timeout`, plus `location.pathname`. The
handler strips query strings and rejects any other kind. Reporting is
best-effort and never interrupts the page.

Alert delivery failures are written as the server-only `alert_delivery_failed`
event. The hourly **Decision Alerts** workflow now fails when the runner reports
any failed send, so a blocked Telegram chat or expired push endpoint reaches the
shared alert path instead of only a log line. Permanent Telegram failures
(blocked bot, missing chat, deactivated user) deactivate that subscription.

The same workflow also calls `POST /api/telegram/broadcast` on each hourly run.
That endpoint is idempotent and posts at most one channel message per office
report, so the new-file cadence is "within an hour of the deploy that publishes
the file". The first call seeds the existing history instead of backfilling the
channel, and an unconfigured bot is a skip rather than a failed alert run.

The daily **Scrape Visa Decisions** workflow runs `tools/ops/retention-purge.sh`
after the data commit, and the manual **Manual operations** workflow (`purge`
job) re-runs it. The script runs `tools/data/d1-retention.mjs`, which needs
`CLOUDFLARE_API_TOKEN` (D1: Edit) and `CLOUDFLARE_ACCOUNT_ID` and queries D1
directly. The response reports both the expired rows `found` and the rows
`deleted`, and a count or delete failure, or a table with more expired rows
`found` than `deleted`, fails the run, so a failed prune cannot look like a
clean run. Without the token the workflow fails instead of silently skipping.
Set `RETENTION_DAYS` or `RATE_LIMIT_RETENTION_HOURS` only when changing the
documented defaults; put the same values in the Pages environment and in the
repository variables.

## Scheduled checks run on GitHub, not Cloudflare

There is no monitoring Worker. The account carries no Worker, no cron
trigger and no Logpush job, because every scheduled check now runs on GitHub
Actions:

| Check | Where | Cadence |
| --- | --- | --- |
| Readiness, per-office freshness, stream contracts, Stamp 1G | `monitor.yml` → `tools/ops/monitor.mjs` | every six hours |
| Search coverage | `monitor.yml` → `tools/data/coverage-dashboard.mjs` + `coverage-alert.mjs` | weekly |
| Daily Search Console read (off) | `tools/search/search-console-daily.mjs`, no schedule | none — the repo has no `GSC_SERVICE_ACCOUNT_JSON` secret |
| Official data publish | `monitor.yml` → `tools/qa/check-data-publish.mjs` | every monitor run |
| Decision alerts | `alerts.yml` → `POST /api/alerts/run` | hourly, separate |
| Data jobs and the retention purge | `scrape.yml`, `track_1g.yml`, `track_permits.yml` | their own schedules |
| Failed monitor run | `monitor.yml` notify job | on failure |
| Failed data workflow | `cron-failure-alerts.yml` | on failure |

The run log is the persisted record Workers Logs used to hold. The cost of
that move is cadence: a six-hourly probe cannot see a ten-minute outage, but
it spends no Cloudflare request, cron or Logpush quota, and `/api/health`
plus the alert, scrape and failure workflows cover the rest. The four check
jobs in `monitor.yml` never report on their own: one `notify` job turns any
combination of failures into one GitHub issue. Decision alerts remain in `alerts.yml`.

## Daily Search Console read

This read is off on purpose. It needs a `GSC_SERVICE_ACCOUNT_JSON` secret, the
repository has none, and Parth will not add one, so a scheduled run could only
fail with `Search Console token: missing`. The tool and its history file stay
in the repo; run it by hand once the secret exists. The weekly search-coverage
snapshot runs without it (`--sources=bing,cloudflare`).

When it runs, the read takes one finished Search Console day and appends it
to `data/search-console-daily.json`: one row per day with clicks, impressions,
click-through rate, average position and the 7-day median, plus one row per
page in the day's top ten. The read is three days behind today because Search
Console finalises a day two to three days late; comparing a half-filled day with
finished ones is how a reporting lag becomes a false drop.

A day more than 30% below the 7-day median fails the read, so a manual run
reports it with one line that names the number, the median and the change. A weekend day, a median under 5 clicks and a baseline under four days
never warn. Each known failure prints one labelled line and fails the check:
`Search Console token: missing`, `Search Console token: refused`,
`Search Console rate limit` and `Search Console empty day`. When the day's data
has not arrived yet the job prints `Search Console not ready` and stays green.

```bash
node tools/search/search-console-daily.mjs                     # read and print only
node tools/search/search-console-daily.mjs --write             # update the history
node tools/search/search-console-daily.mjs --date=2026-12-11 --write
```

## Manual Stamp 1G observation

If both the live page and the archive fail, an operator can record the date
shown on the ISD page without waiting for a scrape. Run **Track Stamp 1G
Processing Date** from the Actions tab, enter the page's processing date in
`YYYY-MM-DD`, and add a note saying where it was read. The workflow calls
`track_1g.py --manual-processing-date`, which writes the row with `manual:
true`, `operator` (the GitHub actor), `note` and the entry time. It is an
observation, not a backfill: it does not invent rows, does not run a scrape,
does not overwrite a real automated observation, and refuses a date older than
the newest verified one.

If a completed day is missing and a reviewed copy of that day's page exists
(for example an Internet Archive capture), set `run_date` to that day as well
as `processing_date`, and put the evidence in `note`; a backdated entry is
rejected without one. The workflow records a successful manual attempt, writes
the derived reliability files, and publishes the row through the normal data
PR. Leave `processing_date` empty for a normal scrape.

## Consolidated monitor

This is the only scheduled monitor, so it is what notices a Pages outage.
`.github/workflows/monitor.yml` runs its uptime job every six hours from GitHub
infrastructure: it is outside Cloudflare, so a Pages outage cannot suppress it,
while GitHub's best-effort scheduler is not asked for 96 runs a day. The
uptime job checks:

1. `/api/health` returns HTTP 200 with healthy D1 and asset checks.
2. `/data/freshness.json` reports no office as publication-overdue, and every
   office's last successful read is within its own `cadence_days + 1` limit.
   A readable source whose latest ingest succeeded and still returns the newest
   official report is logged as **waiting on official publication** and does not
   fail the job while the next report is overdue. A source error, a failed or
   missing ingest, a different report file, or an old read still fails. The
   monitor compares `due_at` with the probe time, not just the build-time
   `overdue` flag, so a site built before the due date cannot stay green. When
   the payload records `last_attempt_at`, the comparison uses that last scrape
   run date instead of the probe date: a 06:17 probe cannot call a report overdue
   before the day's 08:15 scrape has read the source. There is no flat maximum
   age: Beijing is expected to be quiet for weeks while New Delhi is checked
   daily.
3. `/data/stamp_1g.json` has a verified 1G row within the source's weekly
   cadence. ISD updates the renewal table weekly, normally on Monday, so
   carried-forward placeholders between updates are expected. A carried row
   and other stamp categories never count as a verified 1G read. The probe
   fails only when the last verified read is older than the weekly cadence
   plus one day of slack (eight days).

The 1G workflow records a blocked final attempt as `skipped` with a warning
rather than a failed run. The weekly-age alert lives here: a blocked weekend
or a few carried days do not fail the monitor, but a missed weekly update does.
Do not backfill a carried day from an unverified source just to silence the
monitor.

The external probe ends its log with one plain line: `STATUS: PASS` (or
`STATUS: PASS (N readable source(s) waiting on official publication)`) or
`STATUS: FAIL (N failures)`. A failed check marks its job failed; the single
notify job opens or comments on one `Monitor failure` issue with the combined
failure, and a `resolve` job closes it only on a fully green weekly run (all
three checks run together there; a six-hour uptime-only success cannot clear
the issue). An external
uptime service can watch `/api/health` independently (for example, an HTTP monitor
every five minutes expecting the body `"status": "healthy"`); no additional
application code is needed.

## Official data publish

`monitor.yml` → `tools/qa/check-data-publish.mjs` reports two real stalls.
One is an open official-data pull request that has waited longer than 12 hours,
which is two monitor cycles. Every workflow that publishes through the protected
gate is watched: a `data:*` title (the scrape record, a backfill) and a
`permits:*` title (the permit tracker). The other is the latest settled daily
Scrape run that is missing, still running past the four-hour grace window, or
failed. A successful Scrape run that found no new official file and opened no
data pull request is a quiet day and passes: a readable source still serving
its newest report must never turn the monitor red. Each finding is one plain
line that names the pull request number or the scrape run and, for a waiting
pull request, the failed check or checks still running that blocked it. The job
fails, and the notifier puts that line in the `Monitor failure` issue. The daily
slot and cadence are read from `scrape.yml`, so a schedule edit moves the check
with it. A day is judged only after its scrape and the four-hour publish window
have passed.

If the check cannot read GitHub, it fails: a check that cannot see the state
must not report it as healthy.

## Daily scrape start guard

`scrape.yml` runs one daily slot at 08:15 UTC after every fixed publication
window closes. GitHub's schedule has run hours late or not at all, so
`.github/workflows/scrape-start-guard.yml` runs at 09:00 UTC every day and
checks that a `Scrape Visa Decisions` run was created from 08:15 UTC up to the
moment the guard actually runs (schedule or external dispatch). When the guard
starts on time that is the 08:15-09:00 UTC window; when GitHub delays both the
scrape and the guard, the delayed scrape that started before the guard still
counts. On a miss it opens one `Scrape start guard` issue and fails the workflow
run; repeated misses do not add another comment while that issue is open. It
comments once and closes the issue when a later check sees a scrape start. This
guard is separate from the monitor so a missing start is visible before the
official-data publish grace window ends.

```bash
node tools/qa/check-data-publish.mjs                    # live state
node tools/qa/check-data-publish.mjs --now=2026-12-14T18:17:00Z \
  --pr-list=prs.json --run-list=runs.json            # a made-up state
```

## Failed cron runs

`.github/workflows/cron-failure-alerts.yml` listens for failed runs of the
scraper, alerts, digest, exports, ML retraining, community waits, Stamp 1G
and permit workflows, whatever triggered them (schedule, workflow_dispatch or
push). It records the workflow name, conclusion, trigger and run URL in a
GitHub issue, one open issue per workflow, commented on for each later failure,
and adds a `::warning::` to the run summary. That needs no setup and notifies
the repository owner, and it keeps the alert job green because the original run
is already red: alerting must not turn one failure into two.

The consolidated monitor is not listed in `cron-failure-alerts.yml`: its own
`notify` job is the single notifier for every monitor check, and its `resolve`
job closes the issue only on a fully green weekly run (a six-hour success
cannot clear a weekly digest or coverage failure). Both notifiers use
`tools/data/record-failure-issue.mjs`, and the monitor uses
`tools/qa/summarize-failed-checks.mjs` for its combined label list.

A failed `Tests` run on `main` is the production-deploy failure, and
`tests-failure-alert.yml` records it in a `Tests failure on main` issue and
closes that issue on the next green main run. Both its notify and resolve jobs
require the run to be a `push` or `workflow_dispatch` on `main`, so PR and
nightly runs never open or close the issue, and it never checks out the
triggering run's code.

GitHub's native scheduled-workflow notification goes only to the person who
last changed the cron syntax, and a manual dispatch notifies only the account
that started it, so the issue is the shared team alert path.
GitHub does not emit a failure event when a scheduled run is skipped entirely;
the external health and data-freshness probe covers that case.

## Required repository configuration

| Name | Where | Purpose |
|---|---|---|
| `APP_BASE_URL` | Optional GitHub Actions repository variable | Overrides the production origin for the external probe |
| `IA_ACCESS_KEY` / `IA_SECRET_KEY` | GitHub Actions secrets | Authenticated Save Page Now capture for the final Stamp 1G attempt; optional for the monitor, required for the on-demand archive fallback |
| `ALERTS_CRON_SECRET` (or `SCRAPER_CRON_SECRET`) | Pages and GitHub Actions secret | Authenticates the alert and digest endpoints |
| `RETENTION_DAYS` / `RATE_LIMIT_RETENTION_HOURS` | Optional Pages environment variables and GitHub Actions repository variables | Override the documented purge ages; keep both copies in sync |

No secret values are stored in this repository.

## Verification

```bash
node --test tests/health.test.mjs tests/monitoring.test.mjs tests/monitor-overdue.integration.test.mjs
npm run test:site:coverage   # PR gate, includes the real-monitor integration test
npm run test:data
node tools/qa/check-js-syntax.mjs
node tools/qa/activation-preflight.mjs
MONITOR_BASE_URL=http://127.0.0.1:8801 node tools/ops/monitor.mjs
```
