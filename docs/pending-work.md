# Pending and blocked work

Last updated: 2026-12-31. One row per item that is known to be unfinished, with
what it is waiting on. An item leaves this file when it is done or when it
becomes a tracked issue; this is a record of the gaps, not a backlog promise.

## Blocked on a credential

| Item | Why it is open | Next action |
| --- | --- | --- |
| Production schema inventory, then legacy removal | **Done (2026-12-05):** the inventory ran against the fresh export (`ledger 1-6`, 16 tables) and production holds none of `users`, `user_sessions`, `email_subscriptions`, `watchlists`, `saved_searches` or the employer tables. Migration 5 (`1489c554`) dropped the three dead admin tables after that export was taken and validated, and migration 6 (`eaf9b302`) moved the five handler-created Telegram and feedback tables into the schema.  Migration 7 (`c59df667`, `digest-and-announcement-tables`) moved the last two handler-created tables (`digest_broadcasts`, `telegram_official_announcements`) into the ledger, so no Function under `functions/` runs DDL any more and the test that allowed those two exceptions now fails on any `CREATE TABLE` there. The schema fixture records the expected post-migration-9 shape (18 tables): the 2026-12-05 16:46 export minus `push_subscriptions`, which migration 8 drops, plus `idempotency_keys` from migration 9; migration 7 recorded `c59df667` in the production ledger. **Rechecked 2026-12-31:** production has 18 application tables (plus Cloudflare's `_cf_KV`), no legacy tables, and ledger ids 1, 2, 3, 4 (`admin-audit`), 5, 6, 7, 8, 9 with matching checksums, recorded in `docs/database.md`. | No action; `node tools/qa/d1-restore-drill.mjs --schema` now runs with the monthly archive scrub. |

## Blocked on a decision

| Item | Why it is open | Next action |
| --- | --- | --- |
| SheetJS risk sign-off | **Signed 2026-12-05.** Accepted with the parser isolated in `tools/data/xlsx-parse-worker.mjs`; the risk record is at `docs/security/xlsx-risk.md`. | No action; review 2027-03-04 or when a fixed release appears. |
| Community timelines vs wait times | **Decided and closed 2026-12-05:** `/wait-times` is the only live community surface. The 1G/visa timeline forms are retired, `/api/community-submissions` is gone, and the frozen one-row archive (`community_timelines.json`, its schema and meta file) was removed on 2026-12-06 along with the 1G median box and the dead "Share your timeline" CTA. | No action; do not reopen the timeline sync. |
| Browser push | **Removed 2026-12-05:** the unproven push path (route, client script, subscriptions and VAPID settings) was deleted, and migration 8 drops its table from databases that still have it. Telegram is the only alert channel. | No action; the 2026-12-31 production schema check confirms migration 8 applied and `push_subscriptions` is absent. |
| Custom domain | **Decided 5 December 2026:** stay on `pages.dev` until 28 November 2027; no domain is bought. The code side of a cutover stays ready, and the decision is reviewed on 28 May and 28 November 2027. | Reopen only if the office pages become indexed, an earned link arrives, a sponsor covers the domain, or Search Console shows a host-trust problem. |

## External last mile

The code and the artifacts are in place; these rows need a person, an account or
a signature, not another implementation. The ordered checklist is
`docs/runbooks/manual-closeout.md`.

| Item | Artifact | What is left |
| --- | --- | --- |
| Manual a11y pass | `docs/a11y/manual-2026-12-05.md`, `docs/runbooks/manual-a11y.md` | **Automated evidence done 2026-12-05:** skip-link and result-focus pass, 200% zoom and forced-colour screenshots captured. Sign the human checklist (screen reader, zoom, high contrast, reduced motion), then replace the report's `Result: pending — automated evidence only` with `pass`, `pass with notes` or `fail`. |
| DOI deposit | `tools/lib/doi-readiness.mjs`, `tools/data/zenodo-bundle.mjs` | `doi-readiness` reports snapshot 2026-12-31 ready (metadata, CITATION.cff, zenodo.json). Run `npm run zenodo:bundle -- --tar` to stage the current bundle, upload it to Zenodo, then set `doi`/`doiUrl` in `data/dataset-identity.json`. |
| Pre-2026 history | `tools/data/backfill-pre2026.mjs`, `docs/pre-2026-backfill.md` | Supply a real checksummed pre-2026 archive; the tool writes `data/history/pre-2026.json`. |
| Admin token cleanup | `docs/security/token-rotation.md`, `tools/qa/token-audit.mjs` | **Local name removed 2026-12-05.** Deleted the value from the secret store if it was stored there; no route accepts it. |
| Wikidata / catalogs | `tools/data/wikidata-proposal.mjs`, `docs/wikidata.md` | Check notability and QIDs, disclose the conflict of interest, then add the item or use the DOI route. |
| Bluesky / Mastodon | `tools/ops/social-post.mjs`, `docs/social-posting.md` | Add the platform secrets; the daily workflow then posts one file once. |
| Newsletter | `tools/data/newsletter.mjs`, `docs/newsletter/2026-12.md` | The committed 2026-12 draft was generated from data through early December; the scheduled Monthly operations run on 2 January regenerates the final month. Publish or send it through the chosen channel after review. |
| Outreach | `docs/outreach/drafts-2026-12-05.md`, `tools/data/outreach-status.mjs` | Drafts are ready for ICOS, IUA and University College Dublin; send them and update each status. |

## Waiting on time or a measurement

| Item | Why it is open | Next action |
| --- | --- | --- |
| Search p95 after the hot-path change | **Done (2026-12-05):** the admin latency view is gone with the admin API, so this is a client burst against the current deploy. 60 distinct numbers (cold cache) measured p50 135 ms, p95 610 ms, p99 760 ms, 0 errors; the field Core Web Vitals gate also passed. p95 is under the 1000 ms target, so no numeric prefix index is needed. **Rechecked 2026-12-31** against live build `dd0ea82d`: 60 distinct application numbers measured p50 66 ms, p95 101 ms, p99 620 ms, 0 errors (all samples served from DUB). Both p95 and p99 stay inside the SLO targets (< 1000 ms and < 3000 ms). | No action; re-measure after any later search change and record the number here. |
| `/visa.html` LCP | **Fixed 2026-12-05:** measured 1,010 ms against the 2,500 ms lab budget (was 2,721 ms), FCP 1,010 ms, CLS 0, TBT 55 ms. The chain was in the first paint, not the hero: the served `#home-lookup-copy` paragraph started its paint from the `#tab-body` entry animation (`opacity: 0`), and the core bundle, data fetches and hydration all finished before it, so the lab model charged every one of them to the LCP at a 4x CPU slowdown. The static shell now paints without the entry animation (a tab switch still fades), and `scripts/index-loader.js` swaps the core bundle in after the first contentful paint. Verified with the full budget set on the eight URLs that are built. **Rechecked 2026-12-31** on build `dd0ea82d` after later search-shell and loader changes: a targeted `npx lhci autorun` with only `/visa.html` (three runs, full budget set) passed with median LCP 904 ms (runs 908 / 777 / 904 ms), FCP 904 ms, CLS 0, TBT 88 ms, Speed Index 1,416 ms and performance score 1.00. | No action; re-run `npx lhci autorun` with only this URL after any later change to the search shell or the loader. |
| Python coverage floor | Done: measured 76.67% on Python 3.11 after the timeline-sync retirement, and the required job fails below 74% for `scraper`, `track_1g` and `track_permits`. | - |

## Known gaps without an owner yet

| Item | Detail |
| --- | --- |
| Five office pages are unknown to Google | Checked 5 December 2026 with the URL Inspection API: New Delhi, Beijing, Abu Dhabi, Abuja and Ankara still return "URL is unknown to Google" with every fetch and index field `*_UNSPECIFIED`, so Google has never fetched them. All five sitemaps are still `pending` (four submitted 25 November, `sitemap.xml` 1 December) with 0 errors. The pages are not the block: each returns 200 with a self-canonical, is listed in `sitemap-offices.xml`, is linked 5-7 times from `/`, from every `/decisions/<date>` page and from each sibling office page, and IndexNow ran on the 5 December deploy (`IndexNow: no new or changed URLs (141 checked); nothing submitted`). Bing accepted all five URLs on 5 December. Request Indexing is the only remaining lever and it needs a signed-in Search Console session. | Re-inspect the five on 2026-12-19. If they are still unknown, treat it as crawl demand and work the external citations in `docs/link-building.md` instead of changing the pages. **Not checked on 2026-12-31:** the repository has no Search Console credential and the browser session is not signed in; the 19 December recheck has not been run. |
| Stamp 1G (issue #5) | 4 December was read from the official table in a headed browser and recorded as five manual observations; 1 and 3 December are still reviewed gaps from the ledger and now carry explicit `estimate_from` provenance naming the 30 November / 2 December read they copy, so no day is blank and none is mistaken for a read. The method is written down in `docs/stamp-1g-method.md`. The origin returns HTTP 403 to every automated client, so the daily job cannot read it by itself. |
| Archive capture of `irishimmigration.ie` | Save Page Now is authenticated in CI, but the archive is blocked by the same challenge: run 47185468466 recorded `error:no-request` with `HTTP status=403`. Authenticated SPN is therefore a real path for other sources, not a fix for this origin. Since 2026-12-31 the ZenRows full-table read recovers the Dublin table and its HTML is retained in `data/source-artifacts/dublin/` (for example the 31 December capture), so the published snapshot bytes are archived in-repo even while SPN stays blocked. |
| `xlsx` dependency advisories | GHSA-4r6h-8v6p-xvw6 and GHSA-5pgg-2g8v-p4x9 remain in `npm audit` with no fix; the package stays until a replacement lands. Dependabot (`dependabot.yml`), CodeQL (`security.yml`) and Actions pinning are now in place: all 90 `uses:` entries pin a commit SHA. |

## Known, deliberately unchanged

- `handleScraperHealth` calls `daysSince()` twice for the same office. No
  behaviour change; left alone to keep the diff reviewable.
- `__searchInternals` and `percentile()` are exported for tests and the bench
  only, not for production callers.
- **Legal review of the disclaimers is not pursued** (maintainer decision,
  5 December 2026). The packet remains at `docs/legal-review-packet.md` as
  background; the site keeps its independent/unofficial and not-advice wording.
