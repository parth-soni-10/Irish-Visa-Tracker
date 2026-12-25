# Services and secrets

This page is the operational record for the optional integrations. Values are
never stored in this repository and must not be pasted into chat or committed.

## Cloudflare Pages project

- Project: `irishvisaupdatetracker`
- Production origin: `https://irishvisaupdatetracker.pages.dev`
- D1 binding: `DB`
- Existing production secrets (names only): `APP_BASE_URL`,
  `SCRAPER_CRON_SECRET`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`,
  `MAILJET_API_KEY`, `MAILJET_API_SECRET` (or `MAILJET_LOGIN` /
  `MAILJET_PASSWORD`); optional `MAILJET_FROM_EMAIL`, `MAILJET_FROM_NAME`.
  Channel settings:
  `TELEGRAM_CHANNEL_ID` (monthly digest and official-file announcements),
  `TELEGRAM_CHANNEL_URL`.
  Optional custom-domain cutover setting: `PAGES_DEV_REDIRECT_ORIGIN` (the new
  `https://` origin; absent means no old-host redirect).

## Deployments

Production is uploaded by the `Deploy production` job in
`.github/workflows/test.yml`, after the fast `test` job passes. The merged PR
already ran the two required checks (`test`, `chrome`); the deeper
accessibility, QA, E2E, WebKit and Lighthouse suites run nightly and on manual
branch dispatches, not on PRs or the main commit. The deploy job runs for a
push to `main` or a main-only manual dispatch, so work happens on a branch and
merging is the deploy action; `main` stays the stable product.

Required repository secrets:

- `CLOUDFLARE_API_TOKEN` — Account → Cloudflare Pages → Edit. Add Account →
  D1 → Edit as well if the daily retention purge should query D1 directly.
- `CLOUDFLARE_ACCOUNT_ID` — the account id. It is not a secret: set it as a
  repository variable (`vars.CLOUDFLARE_ACCOUNT_ID`). The workflows also accept
  it as a secret, for repositories that already store it that way.

Disconnect the Pages project's Git integration in the Cloudflare dashboard
(Workers & Pages → `irishvisaupdatetracker` → Settings → Builds & deployments).
While it is connected, every push still creates a Pages build (the 500/month
quota) and can publish before the CI gate finishes. Direct uploads from Actions
do not use that build quota.

The deploy job verifies production with `tools/qa/verify-deploy.mjs`: it waits for
`build-info.json` to report the pushed commit, compares every artifact once,
and retries only the files that differed. That keeps an unsettled edge from
triggering another full crawl of Function-backed routes.

The raw evidence archive is in Git under `data/source-artifacts/`; see
`docs/archive-policy.md` for the retention and restore decision. The daily
source contract, stream freshness, OCR review and reconciliation files are
derived/audit JSON, not user data.

## Cloudflare analytics (read-only)

Traffic figures for the deployed origin come from Cloudflare Web Analytics
(RUM) through the GraphQL Analytics API.

- Token name: `freebuff-analytics-readonly`. Permissions
  **Account → Account Analytics → Read** (the Web Analytics/RUM datasets) and
  **Account → Account Settings → Read** (required by the Web Analytics site
  API: without it `/rum/site_info/list` returns `10000 Authentication error`).
  Account-scoped to this account only, no other permissions.
- Locally it lives in the gitignored `.dev.vars` (`CLOUDFLARE_API_TOKEN`,
  plus the non-secret `CLOUDFLARE_ACCOUNT_ID`); it is never a Pages secret or
  a site asset. In CI the weekly field gate reads **`CLOUDFLARE_ANALYTICS_TOKEN`**
  and `.github/workflows/perf-field.yml` falls back to `CLOUDFLARE_API_TOKEN`
  only for a repository that keeps one token. Never overwrite
  `CLOUDFLARE_API_TOKEN` (Account -> Cloudflare Pages -> Edit, used by the
  production deploy and D1 retention) with an analytics-only value: that token
  has no analytics scope, which is why the gate failed with
  `9106 Authentication failed` until the secret was split. Do not reuse the
  analytics token for uploads or retention either.
- The GraphQL endpoint accepts API tokens only; the Wrangler OAuth login used
  for `wrangler pages deploy` is rejected there.

```bash
node tools/ops/cloudflare-analytics.mjs --check   # token, Web Analytics sites, live beacon (exit 1 if MISSING)
node tools/ops/cloudflare-analytics.mjs --days=7  # daily pageviews, top pages, countries, CWV
```

`--json` returns the same figures plus a `webVitals` array. Two traps when
querying the RUM datasets directly: web vitals live in
`rumWebVitalsEventsAdaptiveGroups`, not the pageload dataset, and their
`quantiles` arrive in **microseconds** with `-1` meaning "no sample for this
metric" (shown as `n/a`). The query filters `bot: 0`, so the CWV table is human
traffic only.

The report also splits human from bot pageviews and homepage `/` from every
other subpage. Cloudflare does not support excluding an individual IP address
from Web Analytics, and Web Analytics Rules (hostname/path include-exclude) only
exist for zones proxied through Cloudflare, so `.pages.dev` has neither. The
human series plus the subpage share is the supported way to read growth; do not
read the raw homepage total as demand.

Set or rotate a Pages secret with a local value file. The value is piped to
Wrangler and is not printed by the command:

```bash
npx wrangler pages secret put NAME --project-name=irishvisaupdatetracker < path/to/value
```

D1 also stores the operational counters and the activation funnel:

- `rate_limits` — shared fixed-window API counters (`bucket`, `subject`,
  `window_start`, `count`). The subject is the client IP for the general API
  bucket; `predict-feedback` is a separate, stricter bucket. Old rows are pruned
  opportunistically; losing this table only degrades the limiter to a
  per-isolate fallback.
- `conversion_events` — fixed-vocabulary funnel events (`homepage_view`,
  `search_started`, `application_search`, `search_match_office`,
  `alert_cta_view`, `alert_telegram_click`, `alert_telegram_opened`,
  `alert_prompt_view`, `alert_telegram_link_confirmed`, `alert_telegram_linked`,
  `alert_first_delivery`, `alert_delivery_failed`, `search_no_result`,
  watchlist, activation and PWA events), with
  optional `device` and `office` dimensions. Client
  events also carry a random `session_id` held only in page memory, so distinct
  page sessions can be counted without a cookie or persistent identifier. `search_started` is once per page session;
  `application_search` is deduplicated across the Enter keydown/submit pair;
  `search_no_result` is emitted once per settled valid search; `alert_cta_view`
  is once per search when a result or no-result CTA is rendered. It stores no
  email address, IP address, cookie or free text. The rows are read only by the
  scheduled retention purge, which deletes them after `RETENTION_DAYS`. A
  session is capped at 40 events per minute; the existing per-IP API limit still
  applies.

The scheduled purge (`tools/ops/retention-purge.sh` running `tools/data/d1-retention.mjs`)
deletes aggregate `conversion_events` older than `RETENTION_DAYS` (default 180),
`rate_limits` rows older than `RATE_LIMIT_RETENTION_HOURS` (default 48), and
`submissions` rows for the `suggestions`, `feedback` and `corrections` forms
once they are more than 7 days old. It never touches anonymous wait-time reports,
subscriptions, application rows or alert history. This is the only place those
form rows are pruned: pruning only when a new form arrived could not bound a
row's age, because the row that needs deleting is the one nothing new follows.
The daily **Scrape Visa Decisions** workflow runs the script after the data
commit; it needs `CLOUDFLARE_API_TOKEN` (D1: Edit) and `CLOUDFLARE_ACCOUNT_ID`
and queries D1 directly. The response reports both the expired rows `found` and
the rows `deleted`, and a count or delete failure, or a table with more expired
rows `found` than `deleted`, fails the run, so a failed prune cannot pass as a
clean run. The workflow fails instead of skipping when the token is not
configured, and its failures are forwarded by **Cron Failure Alerts**.

## ISD processing-date fetch

`track_1g.py` reads the Stamp tables from `irishimmigration.ie`. Since
2026-11-30 that host answers every non-browser request with a Cloudflare
managed challenge (`403`, `Cf-Mitigated: challenge`, "Just a moment...") — the
whole zone, including `robots.txt`, feeds and the WordPress REST API. A
TLS-impersonating client and public readers (r.jina.ai, Google's translate
proxy, allorigins) are challenged too, so no plain HTTP route reaches the page
directly.

The tracker reads the newest crawler capture of the same URL from the CDX
index: it picks the last HTTP 200 capture and the
`…/web/<timestamp>id_/<url>` endpoint returns the original HTML. At the final
attempt (any run from 18:00 UTC), if there is no capture for today, it submits
an authenticated Save Page Now 2 job, polls `/save/status/<job_id>` every five
seconds for up to three minutes, then waits up to one minute for CDX to expose
the capture and reads it through `latest_archive_capture()`. The SPN response
is never parsed as page HTML. The request uses SPN's default HTTP-200-only
mode; `capture_all` is never set, so a Cloudflare challenge cannot be stored
as data. A refusal is reported with the archive's HTTP status and
`Retry-After`, and fails the run; an older crawler capture is not parsed as a
substitute. The on-demand path requires the GitHub Actions secrets
`IA_ACCESS_KEY` and `IA_SECRET_KEY` from
<https://archive.org/account/s3.php>; without them the final attempt cannot
submit a job. Earlier runs can still use a usable crawler capture. Rows
from an archive copy are dated by the capture time, not by the
run date, so a cached table is never recorded as a fresh observation. Captures
older than 36 hours are refused; the crawler captures this page about twice a
day (09:00 and 17:00 UTC). If the archive has no usable copy, the run writes
today's row from the last date it actually saw, flagged
`carried_forward: true`; a later real read replaces that row, so a blocked day
is not a hole and cannot be mistaken for an observation. The 17:40 UTC
recovery attempt runs after the archive's ~17:00 capture but before the final
alert hour. The final attempt (the 18:10 slot, or any run that lands after
18:00 UTC) is the one that asks Save Page Now for a fresh capture. A blocked
page, an unusable archive copy and a refused Save Page Now job are recorded as
a skipped attempt with a warning, even when an older crawler capture exists, so
a red run means real breakage. An upstream block never fails this job, however
many days it lasts; the monitor alerts when the last verified read is older
than ISD's weekly update cadence plus one day of slack. The publish step still runs when the tracker
writes a carried row or fails, so the audit row lands. Earlier runs exit 0
with a `SKIP:`
because a later capture can still cover the day. The monitor also checks
`data/stamp_1g.json` independently, so the alert does not depend on this
workflow running. A
human can also record the date shown on the page through the
**Track Stamp 1G Processing Date** workflow's `processing_date` input. That
writes a row with `manual: true`, `operator`, `note` and the entry time; it
does not scrape, does not overwrite an automated row, and rejects a date older
than the newest verified one. A reviewed read of an older day can set the
workflow's `run_date` input (with evidence in `note`) so the missing day is
filled rather than today getting another row.

The same challenge blocks the Dublin decisions table and the IRP renewal queue
in `tools/data/scrape-embassies.mjs`. The Dublin read first tries the plain live
fetch, then renders the page in headless Chromium when the response is a
Cloudflare challenge; the rendered HTML uses the saved-page parse and SHA-256
archive path (`capture_mode: "browser"`). The Dublin table and IRP queue still
fall back to the newest archive capture when the live and browser reads fail,
then ask Save Page Now for a best-effort fresh capture when that copy is
missing or older than the stored snapshot. When neither the live
page nor a newer archive copy is available, a maintainer can save the official
page from a normal browser and ingest it with `--saved-page` and
`--captured-at`; that path makes no request, archives the exact bytes by
SHA-256, records `capture_mode: "saved-page"` and applies the same parser and
rewind guards as a live read (see `docs/runbooks/dublin.md`).
Rows are dated by the capture, and a capture older than the stored report is
refused, so a long block cannot rewind the site. A capture on the same report
date is accepted only when its capture time is later than the stored check, so
a re-crawl can refresh the checked timestamp without moving the report date.
Dublin's crawler visits roughly weekly, so the archive often lags the last live
read; until a capture overtakes it, the office keeps its last good snapshot and
the site shows “Source unavailable” rather than implying the report itself is
wrong. A failed office is also annotated with `::warning::` in the scrape run
while the other offices still commit.

## Current status

| Variable | State | Effect when absent |
|---|---|---|
| `APP_BASE_URL` | Configured | Links fall back to the production origin |
| `PAGES_DEV_REDIRECT_ORIGIN` | Optional until a custom domain is live | The old `pages.dev` host returns no redirect |
| `SCRAPER_CRON_SECRET` | Configured | `/api/alerts/run` and `/api/digest/send` return 503 |
| `ALERTS_CRON_SECRET` | Optional alias for `SCRAPER_CRON_SECRET` | `/api/alerts/run` returns 503 when neither is set, so the hourly alerts workflow cannot authenticate |
| `IA_ACCESS_KEY` / `IA_SECRET_KEY` | Required GitHub Actions secrets for the final 1G fallback | The final 1G attempt cannot submit an authenticated Save Page Now job, so it fails instead of parsing an older crawler capture; earlier runs can still use a usable capture |
| `ZENROWS_API_KEY` | Optional GitHub Actions secret for the Dublin ZenRows fallback | The Dublin table is read by plain fetch and headless Chromium only; when both are challenged the office falls back to the archive. With the key set, ZenRows makes two Free-plan requests (10 credits) and ingests the full TablePress table; it reads the endpoint from single- or double-quoted, escaped or relative script markup, accepts a complete fully inline table, and retries the page once when a render has no usable table |
| `MAILJET_API_KEY` / `MAILJET_API_SECRET` (or `MAILJET_LOGIN` / `MAILJET_PASSWORD`) | Deployment secret | `/api/alerts/email` returns 503 and the email alert form cannot send |
| `TELEGRAM_BOT_TOKEN` | Configured (deployment secret) | Telegram alerts report disabled |
| `TELEGRAM_WEBHOOK_SECRET` | Configured (deployment secret) | The Telegram webhook rejects every update with 503 |
| `FEEDBACK_NOTIFY_SECRET` | Optional | `/notify` replies that form notifications are not configured; suggestions, complaints and data-error reports are stored but not forwarded |
| `TELEGRAM_BOT_USERNAME` | Optional | The worker calls `getMe` to resolve the bot handle; `/api/config` publishes it for office deep links |
| `TELEGRAM_CHANNEL_ID` | Optional | `/api/telegram/broadcast` skips without posting to a public channel |
| `TELEGRAM_CHANNEL_URL` | Optional | The Data status page does not show a public channel link |

## VFS appointment handoff

`GET /api/vfs/appointments?office=<vac-slug>` returns a static handoff to the
official VFS Ireland-India booking portal. VFS does not publish the appointment
calendar publicly; availability is visible only after signing in. The endpoint
makes no outbound request and returns `login_required`, `requires_login: true`,
`public_slots: false`, the official booking/login/tracking links and a message
stating that the tracker cannot see, hold or book a slot.

VFS slot monitoring is intentionally not implemented. It would need a user's
authenticated VFS session and would bypass the portal's access controls.

## Telegram alerts

Telegram is the only alert channel that needs neither a sending domain nor
business verification. Create a bot with [@BotFather](https://t.me/BotFather),
then set the deployment secrets:

- `TELEGRAM_BOT_TOKEN` — the token BotFather returns.
- `TELEGRAM_WEBHOOK_SECRET` — any high-entropy string; Telegram echoes it in
  `X-Telegram-Bot-Api-Secret-Token` and the webhook rejects mismatches. If the
  secret is unset, the webhook fails closed and processes nothing.
- `TELEGRAM_BOT_USERNAME` — optional; when absent the worker calls `getMe`.

```bash
npx wrangler pages secret put TELEGRAM_BOT_TOKEN --project-name=irishvisaupdatetracker < path/to/token
npx wrangler pages secret put TELEGRAM_WEBHOOK_SECRET --project-name=irishvisaupdatetracker < path/to/secret
TELEGRAM_BOT_TOKEN=... TELEGRAM_WEBHOOK_SECRET=... node tools/ops/setup-telegram-webhook.mjs set
```

After adding or rotating `TELEGRAM_WEBHOOK_SECRET`, re-run
`node tools/ops/setup-telegram-webhook.mjs set` with the new value so Telegram is
told about it. If you skip that step, Telegram keeps sending the old secret (or
no secret header), and the webhook rejects every update with 401.

A visitor enters an application number on the tracker and presses “Get alerts on
Telegram”. A result or saved-application CTA can request the handoff directly;
the Alerts form remains the fallback. The site creates a single-use token that
expires in 15 minutes and opens `https://t.me/<bot>?start=<token>`; pressing
Start stores that chat id against the application. While the browser waits, it
may poll the token-only status endpoint to show whether the link is pending or
confirmed; that endpoint never returns the application number or chat id. The
hourly alert runner then sends one message per
published decision date, updating `last_alert_sent` so retries are idempotent.
New links store the application's currently published decision date as their
baseline, so an already-published decision does not alert; only a later report
does. `/stop` disables the chat and `/status` lists its linked applications and
any office updates.

`/office <office>` subscribes the chat to one message each time that office
publishes a new decisions file, even when the reader's own number is not in it —
the common case during a long wait. The first subscription records the office's
current report date as its baseline, so an already-published file does not
alert; `/office off <office>` removes it and `/office` lists what is on. A deep
link of the form `t.me/<bot>?start=office_new-delhi` does the same from a site
button.
Chat members can switch to `/digest daily`, `/digest weekly` or `/digest off`; a
digest groups the linked applications by office and includes a no-change line
for each office. Add an optional preferred hour and IANA timezone, for example
`/digest daily 8 Europe/Dublin`; the hourly runner waits for that local hour
before sending. `/digest status` shows the frequency, delivery hour, timezone
and last actual delivery, while `/digest preview` shows the next content without
marking anything sent or moving the schedule; a daily no-change preview says
the scheduled digest would be skipped. Daily digests are suppressed when nothing
changed; weekly digests include an explicit no-change summary.
`/immediate <number>` returns one application to immediate mode.
`/digest <number>` returns one to digest mode, and `/remove <number>` stops one
application without affecting the rest of the chat. The digest is
Telegram-only: applications saved only in the browser watchlist are local and
are never uploaded, so link the number to the bot to receive it in the digest.
No email address or phone number is collected for the digest. The separate
one-time decision alert by email uses Mailjet: the address is sent to Mailjet
for that message and is not stored in D1. The request is limited to two emails
per client IP per Dublin calendar day, enforced in `rate_limits`.

For a public low-noise channel, add the bot as a channel administrator and set
`TELEGRAM_CHANNEL_ID` (numeric `-100...` id or `@channelusername`) plus the public
`TELEGRAM_CHANNEL_URL`. After a verified production deploy, the deploy workflow
calls `/api/telegram/broadcast`; its first run seeds existing history rather than
backfilling the channel, and later runs post one message per new official file,
or per new snapshot for an office that publishes only a page. The feed itself is
available at `/feed.xml` and `/official-file-feed.json`. A page snapshot is
identified by its checksum and dated by its first observation, so an unchanged
page re-crawled later does not create a new item or announcement.

## Calendar subscription

`GET /api/calendar/offices.ics` is the public rolling webcal feed for all six
offices. It is generated from `data/reports/index.json`, uses stable UIDs for
each expected window and report date, marks expected windows `TENTATIVE` and
published reports `CONFIRMED`, and links each event to the official source.
The feed covers eight weeks of expected windows and recent published reports
(plus the latest report for every office). Calendar clients can subscribe with
`webcal://irishvisaupdatetracker.pages.dev/api/calendar/offices.ics`; the older
`/api/calendar/next-update.ics` remains as a single New Delhi event.

## Monthly digest

The monthly report is announced in the Telegram channel, not by email.
`POST /api/digest/send` builds one message from the same figures the report
page uses and posts it with the bot token; a reader opts in by following the
channel, so there is no address to collect, verify or unsubscribe.

`digest_broadcasts` records the month once the post succeeds, so the workflow's
monthly cron, its next-day retry and the per-scrape fallback can all call the
endpoint without a second announcement. When `TELEGRAM_CHANNEL_ID` is not set
the endpoint returns `{"success": true, "skipped":
"telegram_channel_not_configured"}` and the workflow stays green: a missing
channel is a configuration gap, not a failed delivery.

`GET /api/digest/preview?month=YYYY-MM` returns the same text (add
`&format=text` for the message alone), so the wording can be checked before a
month is announced.

Both digest endpoints require `X-Cron-Secret`; without it they return `401`.

## Monitoring

Sentry was removed by product decision on 2026-11-12. The supported stack is:

- `GET /api/health` — D1 and static-asset readiness, `200` or `503`.
- `functions/_lib/http/monitoring.js` — structured JSON request/error logs for Pages
  Functions (live tail and dashboard Functions view).
- `data/source-artifacts/` — raw fetched PDF/ODS/HTML bytes, deduplicated by
  SHA-256 and bounded to 30 files per office. Embassy artifacts are indexed for
  `tools/qa/replay-source.mjs`; Stamp 1G raw pages are not indexed. They are
  committed for audit but excluded from the published Pages assets.
- `.github/workflows/monitor.yml` — the consolidated uptime, freshness and
  weekly coverage monitor, with one `notify` job; there is no monitoring Worker.
- `.github/workflows/alerts.yml` — decision alerts, deliberately separate.
- `.github/workflows/cron-failure-alerts.yml` — records failed scheduled data and
  decision-alert workflows (not the consolidated monitor) in a GitHub issue.

Cloudflare Pages Functions do not persist logs, so app errors use the live
structured stream and the GitHub run log. Every scheduled check runs on GitHub
Actions, so the account has no Worker, no cron trigger and no Logpush
requirement.

See [`docs/monitoring.md`](monitoring.md) for the checks and what they assert.

## Raw source archive and replay

The decision scraper and the Stamp 1G tracker archive the fetched source before
parsing under `data/source-artifacts/` (not R2 or D1).
`data/source-artifacts/index.json` records the embassy artifacts' office, URL,
byte length, content type, SHA-256, report date and row checksum. Identical
bytes are stored once; each office keeps the newest 30 artifacts. Stamp 1G pages
are written to `data/source-artifacts/stamp-1g/<capture>-<sha>.html` before
`find_all_stamp_dates()` runs, deduplicated by SHA-256 and pruned to the newest
30 pages; they do not write the shared embassy index. A parse failure therefore
still commits the raw HTML and the run stays red. The directory is committed to
the repository for audit but is excluded from the published Pages assets.

```bash
node tools/qa/replay-source.mjs --office abuja --sha <sha256>
node tools/qa/replay-source.mjs --office ankara --sha <sha256> --ocr
```

Replay uses the same parser and diffs the resulting rows against the published
office file; it never writes data. A mismatch exits non-zero, which is the audit
path for an OCR misread or a parser regression.

## Schedulers

Pages Functions do not support Cloudflare cron triggers, so every scheduled
job is a GitHub Actions workflow: `scrape.yml` (ingestion and the only retention
purge), `monitor.yml` (readiness, freshness, streams and 1G every six hours;
funnel and latency daily; coverage weekly), `alerts.yml` (hourly), `track_1g.yml`,
`track_permits.yml`, `source-health.yml` (daily contract probe, weekly canary
and archive replay, monthly archive scrub), `announcements.yml` (monthly digest
and the daily social draft), `perf-field.yml`,
`monthly-ops.yml` (D1 export, advisory report, SBOM, changelog and the monthly
product report) and `cron-failure-alerts.yml`. There is no monitor Worker and
no cron trigger on the Cloudflare account, so adding scheduled work means
adding a workflow. `track_1g.yml` keeps all seven of its daily attempts.

Every workflow that writes repository data publishes through
`tools/ops/publish-data-pr.sh`. The helper reuses the newest open same-family
data PR branch, closes older same-family open data PRs as superseded, and falls
back to a fresh `data/ci-<run-id>` branch if reuse fails. It approves the
`action_required` Tests run, waits for the two required checks, squash-merges,
and dispatches the production gate; no data workflow pushes directly to `main`.

The GitHub alert and digest workflows call their `/api/*` endpoints with
`X-Cron-Secret` and skip with a workflow warning when the repository’s
`SCRAPER_CRON_SECRET` secret is absent. Add that repository secret (Actions →
Secrets and variables → Actions) with the same value as the Pages secret, then
run each workflow once with `workflow_dispatch` to verify it.

Failed runs of those data workflows are recorded in a GitHub issue by
`cron-failure-alerts.yml`, whatever triggered them. The consolidated monitor does
not use `SCRAPER_CRON_SECRET`: its checks only read public endpoints. Decision
alerts remain separate and continue to authenticate their endpoint with
`SCRAPER_CRON_SECRET`.
