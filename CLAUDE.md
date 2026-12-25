# Irish Visa Decision Tracker — Project Instructions

## Architecture

- Frontend: one self-contained SPA in `index.html`, plus `status.html`,
  `monthly-report.html` and the trust pages. Shared styling lives in
  `pages.css` and `site-chrome.css`.
- Hosting: Cloudflare Pages project `irishvisaupdatetracker`.
- Server: `functions/[[path]].js` catches every request and delegates to
  `functions/_lib/core/_router.js`. The Pages app has no separate Worker.
- Monitoring: GitHub Actions only. `monitor.yml` runs `tools/ops/monitor.mjs` every
  six hours (readiness, per-office freshness, stream contracts, Stamp 1G), and
  hosts the daily funnel and cost checks, the weekly source-contract digest and
  weekly coverage; one notify job opens the failure issue and a `resolve` job
  closes it on a fully green weekly run. `alerts.yml` remains the separate
  hourly decision-alert workflow; `cron-failure-alerts.yml` reports other
  failed scheduled workflows, and `tests-failure-alert.yml` reports failed
  `Tests` runs on `main` (the production deploy). There
  is no Cloudflare monitoring Worker and no cron trigger on the account, so
  keep new scheduled work in a workflow rather than a Worker. The app itself
  uses structured Pages Function logs and `/api/health`.
- D1 binding: `DB`, database `irish-visa-tracker-submissions`.
- Static data: `data/*.json`. The Pages assets and the router serve it with a
  short cache; generated decisions are committed by the scraper workflow.
- Digest: the monthly report is announced as one post in the Telegram channel
  (`TELEGRAM_CHANNEL_ID`); ongoing per-application alerts use Telegram. An
  optional one-time email alert sends the latest published decision through
  Mailjet (`MAILJET_API_KEY` / `MAILJET_API_SECRET`, or `MAILJET_LOGIN` /
  `MAILJET_PASSWORD`) and does not store the address.
- Scheduled work: GitHub Actions, because Pages Functions do not support cron
  triggers. Alert and digest endpoints require `X-Cron-Secret`.
- Data workflows (scrape, track_1g, track_permits) publish to `main`
  via PRs opened by `tools/ops/publish-data-pr.sh`. The PR goes through the two
  required Tests checks (test, chrome); the deeper accessibility, qa-sweep,
  e2e, lighthouse and webkit suites run nightly and on manual dispatch.
  The publisher refreshes generated output for a data branch before the first
  push, syncs current main, then merges the PR after the required checks pass.
  It approves the token-created `pull_request` run when GitHub marks it
  `action_required`; the PR gate is never a `workflow_dispatch`, whose checks
  are not eligible for branch protection. After the merge it dispatches Tests
  with `deploy_only=true`: the PR gate tested the same tree, so main skips the
  duplicate `test` and `chrome` jobs, builds in the deploy job, and still runs
  the artifact compare, smoke and canary guards. A failed refresh or raw-data sync stops the
  publish and the pre-merge branch/PR is retained for review. A `DATA_WRITER_TOKEN` (PAT with
  repo scope) can be set as a fallback for the PR authoring token; otherwise
  `GITHUB_TOKEN` is used. Direct pushes to main are blocked by branch protection.

## Data model

Six official offices: `new-delhi`, `beijing`, `dublin`, `abu-dhabi`, `abuja`,
`ankara`. Weekly PDF archives preserve historical report dates. A missing
official report is a gap; never infer or backfill invented rows.

Current integrity checks:

```bash
node tools/qa/verify-embassy-checksums.mjs
node tools/qa/verify-ankara.mjs
node --test tests/*.test.mjs
```

## Conventions

- Plain HTML/CSS/JS, no frontend framework.
- Green/red/amber are reserved for decision states.
- The dashboard must render an explicit empty state with no data.
- Keep public JSON shapes stable: the New Delhi tracker rows are
  `[date, applicationNumber, decision]` arrays.
- API responses that are personalized must be `Cache-Control: no-store`.
- Never commit `.env`, `.dev.vars`, `.wrangler`, `.pages-dist`, logs, browser
  state, OCR language data or generated test output.

## Performance

Two gates, both measured:

- Lab: `npm run lighthouse` runs the budgets in `lighthouserc.cjs`. Content
  pages assert CLS <= 0.02; the hydrated homepage is allowed 0.1. The
  `resource-summary:document:size` budget (320 KB) catches HTML that grew
  because something was duplicated into it.
- Field: `.github/workflows/perf-field.yml` reads Cloudflare Web Analytics RUM
  weekly and fails when a device is outside Google's Good band. It needs
  `CLOUDFLARE_API_TOKEN` (Account Analytics: Read) and
  `CLOUDFLARE_ACCOUNT_ID`; until those exist it reports the gap and skips.

```bash
node tools/ops/cloudflare-analytics.mjs --since=2026-11-29 --by=all --gate
node tools/ops/cloudflare-analytics.mjs --days=28 --write-field --markdown
```

A percentile over fewer than 50 sessions is `insufficient data`, never `good`.
The field gate requires **both p75 and p95** to be Good, for every device
aggregate and every path × device row. `unknown` (a missing tail quantile) fails
the gate; it is not a pass. The one exception is INP on a path with sessions
but no recorded interaction: a content page nobody clicked has no INP to judge,
so it is reported as `no interactions` and not gated. LCP and CLS on that path
are still gated.

**Rule:** a client-rendered shell must ship an above-the-fold static
`equivalent` in the served HTML. Cloudflare RUM showed every LCP sample on this
site was text with `lcpResourceLoadDelay = 0` and most of the delay spent
waiting for scripts/index.js to build the element. The static freshness banner
in `index.html` (filled by `injectStaticFreshness`) is the pattern to copy.

## Services

See `docs/services.md` and `docs/monitoring.md` for variable names, current
status and the safe secret procedure. Do not invent provider credentials.
Telegram is the ongoing alert channel and the monthly report is a Telegram
channel post. The site also offers a one-time decision alert by email through
Mailjet; the address is not stored. SMS/WhatsApp are not part of the product.

## Workflows

- `scrape.yml`: the data ingestion and commit job; validates data invariants,
  checksums, source contracts and the build, then publishes through the data
  PR gate. The site test suite is not a publish gate.
- `test.yml`: Node and Chrome on PRs; accessibility, QA, E2E, WebKit and
  Lighthouse run nightly and on manual branch dispatches. Scraper, 1G and
  permit tests are not part of this workflow.
- `data-tests.yml`: scheduled/manual scraper, Stamp 1G and permit tests; never
  a PR check.
- `alerts.yml`: hourly decision-alert safety net.
- `digest.yml`: monthly digest.
- `track_1g.yml`, `track_permits.yml`: community and queue data.
- `monitor.yml`: consolidated uptime/freshness, weekly source-contract digest
  and weekly coverage monitor, with one failure notifier and a resolve job.
- `perf-field.yml`: weekly Cloudflare field Core Web Vitals gate and snapshot.
- `replay-archive.yml`: weekly replay of every retained source artifact.
- `archive-scrub.yml`: monthly checksum, retention and restore test.
- `source-canary.yml`: weekly live/archive/browser fallback canary.
- `tests-failure-alert.yml`: records a failed main `Tests` run (the production
  deploy) in a GitHub issue and closes it on the next green main run.
- `dependabot-patch-merge.yml`: arms squash auto-merge for the npm `patch`
  group only after `dependabot/fetch-metadata` confirms the group and update
  type; the required checks still gate the merge.
- `cron-failure-alerts.yml`: records failed non-monitor workflows in a GitHub
  issue.

Reliability commands: `node tools/qa/activation-preflight.mjs`,
`node tools/data/reliability.mjs --write`, `node tools/qa/archive-maintenance.mjs`,
`node tools/lib/ocr-review.mjs --refresh`, `node tools/qa/reconcile-source.mjs`.
See `docs/runbooks/README.md`; do not hand-edit an office file to clear a gate.

## Deploy

```bash
npm run build
npx wrangler pages deploy .pages-dist --project-name=irishvisaupdatetracker --branch=main
node tools/qa/smoke-deploy.mjs
```

The GitHub deployment workflow also deploys on a push to `main`. Do not push,
publish or rotate production secrets without explicit authorization.

## Scope

Native mobile is deferred; the PWA is the supported mobile product. Keep the
native plan in `IMPLEMENTATION_PLAN.md` as a future option, not active work.

## Explicit state machines

`scripts/state-machine.js` names the states the tracker already moves through
and projects them onto the DOM; `scripts/app-machines.js` declares the machines.
Both are observers - they read what `scripts/index.js` writes and never drive it.

| machine | host | states | source of truth |
| --- | --- | --- | --- |
| tab | `#visa-dash` | search, history, alerts, saved, tools | `.navpill.active` |
| alerts | `#visa-dash` | unsupported, default, granted, denied | `Notification.permission` |
| freshness | `#landing-freshness` | unknown, current, stale, error | the landing freshness sentence |

`data-<machine>-state` on the host is the inspection view, a bubbling
`machine:change` event is the runtime view, and `window.StateMachine.snapshot()`
is the agent view.

## Data tests and the PR gate (2026-12-08)

The required PR `test` job runs `npm run test:site:coverage`, the site/CI suite;
the Python ingestion tests and the explicit `tests/data-suite.json` Node list
run only in the scheduled/manual `Data tests` workflow. The 1G and permit
workflows run their own parser tests before publishing. A real data change
still needs a data PR because `main` requires `test` and `chrome` even for
admins; never open a telemetry-only data PR, and do not disable branch
protection to bypass the last gate without an explicit owner decision.

The Node `tests/data-suite.json` suite includes VFS and the publisher's `data-changed` behavior and has its own 66/58/65 coverage floor; the Python data job keeps 74%. The generated-artifact stale check runs in Data tests, not the PR test.
