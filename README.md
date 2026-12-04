# Irish Visa Decision Tracker

A public, unofficial tracker for Irish visa decisions, with a searchable archive, community processing timelines, local watchlists, reports and anonymous alerts.

**Live:** https://irishvisaupdatetracker.pages.dev

**Data citation:** https://irishvisaupdatetracker.pages.dev/data-study — the DOI deposit, DataCite/OpenAIRE steps and the Dataset markup fields are in [`docs/data-citation.md`](docs/data-citation.md).

## What it tracks

- **New Delhi, Beijing, Abu Dhabi, Abuja, Ankara and Dublin** official decision publications.
<!-- data-facts:start -->
- **65,462 latest-report rows** across the six offices; the dated archives contain **71,741 rows**.
- New Delhi’s daily tracker contains **45,216 decisions plus 57 dated placeholders** (45,273 tracker rows).
- The dated-report archives hold **12 Abu Dhabi**, **29 Abuja** and **7 Ankara** reports; the other three offices publish a single cumulative file.
- Weekly PDF offices keep their historical report dates: Abu Dhabi has 12 dated reports, Abuja 29 and Ankara 7.
<!-- data-facts:end -->
- Only official public files are ingested. A missing official file is left as a gap, never filled with inferred decisions.

The Abuja **31 August–6 September 2026** report, long listed as missing, was recovered from the office's own asset archive (`ApplicationDecisionReport_30.08__06.09.pdf`) and is now in the history. The dated series runs continuously from 30 August through 13 September.

## Product surface

- Application lookup, daily summaries, monthly reports and historical trends.
- VFS Global appointment handoff for the India/Ireland VACs. VFS shows the booking calendar only after sign-in; the tracker links to the official portal and never claims availability.
- PWA install and push notifications; the service worker keeps no fetch cache, so a fresh deploy is shown on the next load.
- A browser-local watchlist (no account) plus anonymous Telegram and browser-push alerts; the Telegram daily/weekly digest covers linked bot applications only, with a preferred local delivery hour and timezone plus `/digest status` and `/digest preview`.
- A first-run activation path on the New Delhi dashboard: a prominent Telegram
  call to action, a persisted three-step checklist, and privacy-light
  conversion events (`/api/events`) that record only a fixed event vocabulary
  and surface name.
- The monthly report announced as one Telegram channel post, with no address to collect or verify.
- Document checklist, public analytics and a transparent decision-time baseline.
- A model card with a minimum-sample calibration gate and anonymous finished-application feedback verified against shared community timelines; the synthetic-data ML tree is paused until it can beat the baseline on real outcomes.
- A public RSS/JSON feed of new official office files, optional Telegram channel announcements, a rolling all-office webcal subscription at `/api/calendar/offices.ics` with explicit expected and published events, and a source-linked correction ledger at `/corrections` with a structured error-report form.
- Agent-facing HTML/Markdown negotiation, `/llms.txt`, sitemap and accessible trust pages.

## Services and configuration

The app degrades explicitly when a service is absent. See [`docs/services.md`](docs/services.md) for the complete list, Cloudflare commands and current configuration status.

The important variables are:

- `APP_BASE_URL`, `SCRAPER_CRON_SECRET`
- `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`
- `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`; optional `TELEGRAM_BOT_USERNAME`, `TELEGRAM_CHANNEL_ID`, `TELEGRAM_CHANNEL_URL`
- Optional shared monitoring alert destination: `ALERT_WEBHOOK_URL`

The tracker sends no email. The monthly report is announced as one post in the Telegram channel, and per-application alerts go to Telegram or browser push, so there is no address to collect, verify or unsubscribe.

## Development and verification

```bash
npm ci
python -m pytest test_scraper.py test_track_1g.py test_permits.py test_timelines.py -q
node --test tests/*.test.mjs
python tools/check_html_scripts.py
node tools/check-js-syntax.mjs
node tools/check-dead-code.mjs
npx playwright test --project=chromium --timeout=120000
npm run build
```

The archive-specific checks are:

```bash
node tools/verify-embassy-checksums.mjs
node tools/verify-ankara.mjs
```

Fonts in `fonts/` are subset to the characters the site actually prints. After
adding copy that introduces a new character, rebuild them (this needs Python
`fonttools` and `brotli`), then commit the fonts and the manifest:

```bash
npm run fonts:subset
node --test tests/font-subset.test.mjs
```

## Deployment

The site is a Cloudflare Pages project (`irishvisaupdatetracker`). Pages compiles `functions/` and serves the assets staged in `.pages-dist` by `tools/deploy-pages.mjs`. Dashboard and page JavaScript live under `scripts/`; extracted styles live under `styles/`. The strict CSP in `_headers` forbids inline executable scripts and `<style>` elements, so new code must be served from those directories.

Production is deployed by the `Tests` workflow's `Deploy production` job after the fast `test` job passes. The merged PR already ran the two required checks (`test`, `chrome`); the deeper accessibility, QA, E2E, WebKit and Lighthouse suites run nightly and on manual branch dispatches, not on PRs or main pushes. It runs for a push to `main` and for the dispatch `tools/publish-data-pr.sh` queues after a data PR merges; work on a branch and merge to deploy. The job needs the repository secrets `CLOUDFLARE_API_TOKEN` (Pages: Edit; D1: Edit for retention) and `CLOUDFLARE_ACCOUNT_ID`. Cloudflare Pages' Git integration must be disconnected, or it will build every push independently of that gate and consume the build quota.

Every same-repository pull request gets a public, read-only Cloudflare Pages preview from `.github/workflows/preview.yml`; a preview is advisory, not a required check. The preview uses the production D1 binding; `functions/_middleware.js` rejects unsafe methods before routing, and `functions/db-guard.js` blocks D1 writes from non-`main` branches and fails closed when a Pages deployment has no branch. It can still read production data, so previews are limited to trusted same-repository PRs. See [branching and previews](docs/branching-and-previews.md) for the branch model, protected data PR path and break-glass rules.

For manual recovery only:

```bash
npm run build
npx wrangler pages deploy .pages-dist --project-name=irishvisaupdatetracker --branch=main
node tools/smoke-deploy.mjs
```

Scheduled GitHub Actions cover scraping, community timelines, Stamp 1G and permit snapshots, decision alerts and monthly digests. Pages Functions cannot define Cloudflare cron triggers, so these workflows call the secret-protected endpoints.

## Monitoring

Sentry was removed. `GET /api/health` is a readiness probe for D1 and static assets, and Pages Functions emit privacy-light JSON request/error logs. Every scheduled check runs on GitHub Actions — nothing on the Cloudflare account uses cron, and there is no monitoring Worker: `monitor.yml` probes production readiness, freshness, stream contracts and Stamp 1G every six hours and runs the funnel, latency and weekly coverage checks. Its single notify job sends one alert for a failed monitor run, or records one GitHub issue when `ALERT_WEBHOOK_URL` is not set; `cron-failure-alerts.yml` remains the notifier for the other scheduled workflows. Decision alerts stay separate in `alerts.yml`. See [monitoring](docs/monitoring.md).

## Scope decision: mobile

The native iOS/Android app is **deferred**. The supported mobile product is the installable PWA, which keeps one codebase, one deployment and the existing push/notification path. The detailed native plan in `IMPLEMENTATION_PLAN.md` is retained as a future option only.

## Notes

- Unofficial; always confirm a decision on the official source.
- Community timelines are submissions, not official decisions.
- A run that finds no new publication fails loudly and can post to an optional alert webhook.
