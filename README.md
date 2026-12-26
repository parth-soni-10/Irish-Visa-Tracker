# Irish Visa Decision Tracker

A public, unofficial tracker for Irish visa decisions, with a searchable archive, community wait times, local watchlists, reports and anonymous alerts.

**Live:** https://irishvisaupdatetracker.pages.dev

**Data citation:** https://irishvisaupdatetracker.pages.dev/data-study — the DOI deposit, DataCite/OpenAIRE steps and the Dataset markup fields are in [`docs/data-citation.md`](docs/data-citation.md).

## What it tracks

- **New Delhi, Beijing, Abu Dhabi, Abuja, Ankara and Dublin** official decision publications.
<!-- data-facts:start -->
- **69,895 latest-report rows** across the six offices; the dated archives contain **80,087 rows**.
- New Delhi’s daily tracker contains **47,925 decisions plus 66 dated placeholders** (47,991 tracker rows).
- Weekly PDF offices keep their historical report dates: Abu Dhabi has 16 dated reports, Abuja 31 and Ankara 10.
<!-- data-facts:end -->
- Only official public files are ingested. A missing official file is left as a gap, never filled with inferred decisions.

The Abuja **31 August–6 September 2026** report, long listed as missing, was recovered from the office's own asset archive (`ApplicationDecisionReport_30.08__06.09.pdf`) and is now in the history. The dated series runs continuously from 30 August through 13 September.

## Product surface

- Application lookup, daily summaries, monthly reports and historical trends.
- VFS Global appointment handoff for the India/Ireland VACs. VFS shows the booking calendar only after sign-in; the tracker links to the official portal and never claims availability.
- PWA install; the service worker keeps no fetch cache, so a fresh deploy is shown on the next load.
- A browser-local watchlist (no account) plus anonymous Telegram alerts; the Telegram daily/weekly digest covers linked bot applications only, with a preferred local delivery hour and timezone plus `/digest status` and `/digest preview`.
- A first-run activation path on the New Delhi dashboard: a prominent Telegram
  call to action, a persisted three-step checklist, and privacy-light
  conversion events (`/api/events`) that record only a fixed event vocabulary
  and surface name.
- The monthly report announced as one Telegram channel post, with no address to collect or verify.
- Document checklist, public analytics and a transparent decision-time baseline.
- A model card with a minimum-sample calibration gate and an `/accuracy` page that compares the transparent baseline with anonymous community wait times; the retired calibration feedback form is closed, and the synthetic-data ML tree is paused until it can beat the baseline on real outcomes.
- A public RSS/JSON feed of new official office files, optional Telegram channel announcements, a rolling all-office webcal subscription at `/api/calendar/offices.ics` with explicit expected and published events, and a source-linked correction ledger at `/corrections` with a structured error-report form.
- Agent-facing HTML/Markdown negotiation, `/llms.txt`, sitemap and accessible trust pages.

## Services and configuration

The app degrades explicitly when a service is absent. See [`docs/services.md`](docs/services.md) for the complete list, Cloudflare commands and current configuration status.

The important variables are:

- `APP_BASE_URL`, `SCRAPER_CRON_SECRET`
- `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`; optional `TELEGRAM_BOT_USERNAME`, `TELEGRAM_CHANNEL_ID`, `TELEGRAM_CHANNEL_URL`

The tracker sends no marketing email. The monthly report is announced as one post in the Telegram channel, and ongoing per-application alerts go to Telegram. An optional one-time email alert sends the latest published decision through Mailjet; the address is used for that message and is not stored.

## Development and verification

```bash
npm ci
python -m pytest test_scraper.py test_track_1g.py test_permits.py -q
node --test tests/*.test.mjs
python tools/qa/check_html_scripts.py
node tools/qa/check-js-syntax.mjs
node tools/qa/check-dead-code.mjs
npx playwright test --project=chromium --timeout=120000
npm run build
```

The archive-specific checks are:

```bash
node tools/qa/verify-embassy-checksums.mjs
node tools/qa/verify-ankara.mjs
```

Fonts in `fonts/` are subset to the characters the site actually prints. After
adding copy that introduces a new character, rebuild them (this needs Python
`fonttools` and `brotli`), then commit the fonts and the manifest:

```bash
npm run fonts:subset
node --test tests/font-subset.test.mjs
```

## Page speed

The `Page speed` workflow runs Lighthouse CI on every pull request and every push to `main`. It measures the built tree in `.pages-dist`, so the numbers come from the same files the deploy uploads.

- Pages: the home page and the six office pages (New Delhi, Beijing, Dublin, Abu Dhabi, Abuja, Ankara).
- Settings: phone first (412×823, simulated 4G) for all seven pages, then desktop (1350×940, no throttling) for the home page only, which keeps the job short.
- Budgets live in four configs: `lighthouserc.phone.cjs` (six office pages), `lighthouserc.home.cjs` (home page, three runs, median), `lighthouserc.quality.cjs` (accessibility, best practices and SEO scores) and `lighthouserc.desktop.cjs`. The measured baseline for every page is a comment at the top of `.github/workflows/lighthouse.yml`.
- Timings and quality scores come from different runs. The quality categories inject axe-core into the page, and that work counts toward blocking time, so the timing runs keep performance only. A shared runner is not a quiet host: each office page runs twice and the budget takes the better run, and the home page runs three times and the budget takes the median.
- The check is red when performance drops under 85, accessibility, best practices or SEO drops under 90, or a timing passes its floor: largest contentful paint 4.0 s on a phone (3.0 s on desktop), total blocking time 600 ms, layout shift 0.1. The floors sit below the measured baseline, so a normal change passes.
- Results: the score table is one comment on the pull request and the job summary. The full Lighthouse reports are the `lighthouse-results` artifact.

Run it on the PC, after the build:

```bash
npm run build
npx lhci collect --config=lighthouserc.phone.cjs
npx lhci assert --config=lighthouserc.phone.cjs
node tools/qa/lighthouse-summary.mjs
```

Lighthouse CI needs Chrome. Set `CHROME_PATH` when Chrome is not in the default place. `npm run lighthouse` still runs the nightly budgets in `lighthouserc.cjs`, which cover more pages.

## Deployment

The site is a Cloudflare Pages project (`irishvisaupdatetracker`). Pages compiles `functions/` and serves the assets staged in `.pages-dist` by `tools/build/deploy-pages.mjs`. Dashboard and page JavaScript live under `scripts/`; extracted styles live under `styles/`. The strict CSP in `_headers` forbids inline executable scripts and `<style>` elements, so new code must be served from those directories.

Production is deployed by the `Tests` workflow's `Deploy production` job after the fast `test` job passes. The merged PR already ran the two required checks (`test`, `chrome`); the deeper accessibility, QA, E2E and WebKit suites run nightly and on manual branch dispatches, not on PRs or main pushes. Page speed has its own workflow and runs on both. It runs for a push to `main` and for the dispatch `tools/ops/publish-data-pr.sh` queues after a data PR merges; work on a branch and merge to deploy. The job needs the repository secrets `CLOUDFLARE_API_TOKEN` (Pages: Edit; D1: Edit for retention) and `CLOUDFLARE_ACCOUNT_ID`. Cloudflare Pages' Git integration must be disconnected, or it will build every push independently of that gate and consume the build quota.

Every same-repository pull request gets a public, read-only Cloudflare Pages preview from `.github/workflows/preview.yml`; a preview is advisory, not a required check. The preview uses the production D1 binding; `functions/_middleware.js` rejects unsafe methods before routing, and `functions/_lib/data/db-guard.js` blocks D1 writes from non-`main` branches and fails closed when a Pages deployment has no branch. It can still read production data, so previews are limited to trusted same-repository PRs. See [branching and previews](docs/branching-and-previews.md) for the branch model, protected data PR path and break-glass rules.

For manual recovery only:

```bash
npm run build
npx wrangler pages deploy .pages-dist --project-name=irishvisaupdatetracker --branch=main
node tools/qa/smoke-deploy.mjs
```

Scheduled GitHub Actions cover scraping, Stamp 1G and permit snapshots, the `/wait-times` community data, decision alerts and monthly digests. Pages Functions cannot define Cloudflare cron triggers, so these workflows call the secret-protected endpoints.

## Monitoring

Sentry was removed. `GET /api/health` is a readiness probe for D1 and static assets, and Pages Functions emit privacy-light JSON request/error logs. Every scheduled check runs on GitHub Actions — nothing on the Cloudflare account uses cron, and there is no monitoring Worker: `monitor.yml` probes production readiness, freshness, stream contracts and Stamp 1G every six hours and runs the weekly search-coverage check. Its single notify job records a failed monitor run in one GitHub issue; `cron-failure-alerts.yml` does the same for the other scheduled workflows. Decision alerts stay separate in `alerts.yml`. See [monitoring](docs/monitoring.md).

## Scope decision: mobile

The native iOS/Android app is **deferred**. The supported mobile product is the installable PWA, which keeps one codebase, one deployment and the existing Telegram alert path. The detailed native plan in `IMPLEMENTATION_PLAN.md` is retained as a future option only.

## Notes

- Unofficial; always confirm a decision on the official source.
- Community wait times are submissions, not official decisions.
- A run that finds no new publication fails loudly.
- Each successful scrape copies the stored decision files to `docs/backups/decisions/<date>/` and keeps 30 days. To restore one, run `node tools/data/restore-decisions.mjs --from docs/backups/decisions/<date> --to .`. The script checks every file against the manifest hash.
