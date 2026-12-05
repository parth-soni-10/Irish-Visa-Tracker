# Pending and blocked work

Last updated: 2026-12-04. One row per item that is known to be unfinished, with
what it is waiting on. An item leaves this file when it is done or when it
becomes a tracked issue; this is a record of the gaps, not a backlog promise.

## Blocked on a credential

| Item | Why it is open | Next action |
| --- | --- | --- |
| D1 restore drill | Needs a D1-authorized credential. The drill has not been executed against a non-production database. | `npm run db:restore-drill` with a D1-capable token, record row counts, then write the result into `docs/runbooks/d1-restore.md`. |
| Production schema inventory, then legacy removal | The local snapshot still contains `users`, `user_sessions`, `email_subscriptions`, `watchlists`, `saved_searches` and the employer tables that no current code creates. Production was never inspected, so nothing was dropped. | `npm run db:inventory` against production, take a backup, then remove dead code and tables in one reviewed change. |

## Blocked on a decision

| Item | Why it is open | Next action |
| --- | --- | --- |
| SheetJS risk sign-off | A decision record exists at `docs/security/xlsx-risk.md`; it is accepted in scope but not signed, and the advisory has no fix. | Maintainer review before 2027-03-04. |
| Community timelines vs wait times | Community timelines has 1 row with a null `generated_at`; local `wait_times` has 0 rows. Two contribution surfaces, neither with real data. | Keep one privacy-gated surface with a minimum-sample rule, or retire both. |
| Browser push | One subscriber, one denied permission. Delivery has never been proven on a real device. | Test a real subscription end to end, or remove the UI and route. |
| Custom domain | `docs/custom-domain.md` recommends moving off the shared `pages.dev` host before links and rankings accumulate; the decision is due 5 December 2026. | Choose and buy a domain, attach it to the Pages project, set `SITE_ORIGIN` and `PAGES_DEV_REDIRECT_ORIGIN`, then submit the new sitemap and use Change of address. |

## Waiting on time or a measurement

| Item | Why it is open | Next action |
| --- | --- | --- |
| Search p95 after the hot-path change | **Done (2026-12-05):** the admin latency view is gone with the admin API, so this is a client burst against the current deploy. 60 distinct numbers (cold cache) measured p50 135 ms, p95 610 ms, p99 760 ms, 0 errors; the field Core Web Vitals gate also passed. p95 is under the 1000 ms target, so no numeric prefix index is needed. | Re-measure after any later search change and record the number here. |
| `/visa.html` LCP | **Measured 2026-12-05:** 2,718 ms against the 2,500 ms lab budget (FCP 1,099 ms, TBT 0). The LCP element is the static `#home-lookup-copy` paragraph, already in the served HTML; the LCP breakdown shows 16 ms TTFB and 465 ms element render delay, and the font-display and render-blocking insights are empty. The 2.5 s budget stands: the remaining delay is not a font, render-blocking CSS or a JS-built hero, so it needs a trace-level look rather than a budget change. | Re-run `npx lhci autorun` with only this URL after any change to the search shell. |
| Python coverage floor | Done: measured 76.67% on Python 3.11 after the timeline-sync retirement, and the required job fails below 74% for `scraper`, `track_1g` and `track_permits`. | - |

## Known gaps without an owner yet

| Item | Detail |
| --- | --- |
| Five office pages are unknown to Google | Checked 4 December 2026: `/`, `/data-study` and `/dublin-visa-decisions` are indexed; New Delhi, Beijing, Abu Dhabi, Abuja and Ankara still return "URL is unknown to Google". All five sitemaps are pending with 0 errors. All 170 sitemap URLs return 200 with self-canonicals, no `robots` meta and no `X-Robots-Tag: noindex`; the bot audit passes 66/66. The shared header lists all six offices as static links. The remaining gap is Google crawl demand and the unprocessed sitemap queue, not an on-page block. Recorded in `docs/search-console.md`. |
| Stamp 1G (issue #5) | 4 December was read from the official table in a headed browser and recorded as five manual observations; 1 and 3 December are still reviewed gaps from the ledger and now carry explicit `estimate_from` provenance naming the 30 November / 2 December read they copy, so no day is blank and none is mistaken for a read. The method is written down in `docs/stamp-1g-method.md`. The origin returns HTTP 403 to every automated client, so the daily job cannot read it by itself. |
| Archive capture of `irishimmigration.ie` | Save Page Now is authenticated in CI, but the archive is blocked by the same challenge: run 47185468466 recorded `error:no-request` with `HTTP status=403`. Authenticated SPN is therefore a real path for other sources, not a fix for this origin. |
| `xlsx` dependency advisories | GHSA-4r6h-8v6p-xvw6 and GHSA-5pgg-2g8v-p4x9 remain in `npm audit` with no fix; Dependabot, CodeQL and Actions pinning were named in the plan but are not in place. |

## Known, deliberately unchanged

- `handleScraperHealth` calls `daysSince()` twice for the same office. No
  behaviour change; left alone to keep the diff reviewable.
- `__searchInternals` and `percentile()` are exported for tests and the bench
  only, not for production callers.
