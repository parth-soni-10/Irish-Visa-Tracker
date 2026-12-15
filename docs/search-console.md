# Monthly Search Console feedback loop

The verification tag is already in the site. This is a monthly content review,
not an indexing campaign.

## Baseline: 4 December 2026

Read from the Search Console API rather than the CSV export.

| Measure | Value |
| --- | --- |
| Clicks / impressions, 5 Nov – 2 Dec | 278 / 7,534 (CTR 3.7%, average position 9.5) |
| Pages receiving impressions | 3: `/` (268 clicks), `/data-study` (10), `/reports/beijing/2026-11-22` (0) |
| Sitemaps submitted | 5, all `isPending`, 0 errors, 0 warnings |
| Indexed, of the seven core URLs inspected | 2: `/` and `/dublin-visa-decisions` |
| Priority sample indexed | 3 of 18 on 4 December 2026 (`/`, `/data-study`, `/dublin-visa-decisions`); the 28 November snapshot was 2 of 18 (11%) |

The other five office pages — New Delhi, Beijing, Abu Dhabi, Abuja and Ankara —
return 200 and are listed in `sitemap-offices.xml`, but URL Inspection reports
"URL is unknown to Google". That is a discovery/crawl gap, not a broken page.
They are the documented exceptions for this baseline: the monthly review should
re-inspect them and record the date each one is first indexed, rather than
requesting indexing as a batch.

## Once a month

1. **Performance → Search results → Export.**
   - Date range: the last 28 days (or the last 3 months for a quarterly view).
   - Tabs: Queries, Pages. Export each as CSV.
2. **Run the review helper.**
   ```bash
   node tools/search/search-console-review.mjs --file queries.csv
   node tools/search/search-console-review.mjs --file queries.csv --json > review.json
   ```
   It surfaces high-impression/low-CTR queries, striking-distance queries
   (positions 5–20) and country/office terms.
3. **Compare the query wording with the page.**
   - Does the title, H1 and first paragraph answer the query in the same words?
   - Is the page the right office/country page, or should it link to one?
   - Is the page's snippet being rewritten because the description is vague?
   - For a report-date query, does a dated `/reports/...` page exist?

   To classify the export against the existing pages:
   ```bash
   node tools/search/query-page-map.mjs --file queries.csv
   node tools/search/query-page-map.mjs --file queries.csv --write
   ```

   `--write` creates `data/query-page-map.json` with the query metrics, the
   suggested page and the intent reason. Use it as a review queue: change one
   page title, H1 or contextual internal link at a time. Do not generate a new
   page for every query, and do not mass-request indexing.

   The first reviewed map uses the top 40 queries by impressions from
   30 October–26 November (`data/query-page-map.json`). It points 13 queries at
   New Delhi, 12 at the homepage and 3 at the today page. The 236-impression
   “ireland visa decisions today” query already has a dedicated page, while the
   183-impression “ireland visa decisions” query still points at the homepage;
   those are title/link review items, not reasons to create more pages.
4. **Check Pages → Indexing.**
   - Confirm the six office pages are indexed.
   - Look for 404s, soft 404s and “Crawled – currently not indexed”.
   - A page that is not indexed yet does not need a mass indexing request.
5. **Make one meaningful change per page.** Update copy, a title, an internal
   link or a missing dated report. Rebuild, run the link and accessibility
   checks, then deploy.
6. **Only after the change**, use URL Inspection for that URL and request
   indexing if it is appropriate. Do not use URL Inspection as a batch tool,
   and do not request indexing for pages you did not change.

## Technical health (monthly or after a cutover)

## Priority indexing queue — 28 November 2026

All six URLs below returned **URL is unknown to Google** in URL Inspection on
28 November 2026. The sitemap index was resubmitted at 12:25 UTC the same day
and is pending with zero errors. Request indexing is a signed-in action; the API
cannot press the button. Do one URL at a time, only after the live page returns
200, and record the date here.

| URL | Inspected 28 Nov | Requested | Recheck |
| --- | --- | --- | --- |
| `/new-delhi-visa-decisions` | Unknown | — | 5 Dec 2026 |
| `/irish-visa-decisions-today` | Unknown | — | 5 Dec 2026 |
| `/daily-summaries` | Unknown | — | 5 Dec 2026 |
| `/visa-processing-times` | Unknown | — | 5 Dec 2026 |
| `/stamp-1g-processing-dates` | Unknown | — | 5 Dec 2026 |
| `/monthly-report` | Unknown | — | 5 Dec 2026 |

**4 December 2026 recheck:** all five are still `URL is unknown to Google`. Googlebot last crawled `/` on 2 December and `/data-study` on 4 December; the five sitemaps remain pending. No Request Indexing was performed because it needs the signed-in Search Console UI.

The weekly coverage run carries the same queue with live coverage states
(download the `search-coverage-dashboard` artifact from the monitor run),
so update this table only when a request is actually made. Do not mass-request
the 136 sitemap URLs; the target is 8–10 indexed URLs by 15 December 2026.

**Changed-page refresh:** `/data-study` was retitled around the office-approval
query and now carries the explicit freshness label. It was already indexed
before the change, so it is not part of the unknown-URL table; inspect it once
after the domain decision and deploy, then request indexing only if the live
page still needs the refresh. Do not request it before the domain is live:
URL Inspection would refresh the old origin.

## Technical health (monthly or after a cutover)

- **Sitemaps:** keep the index at
  `https://irishvisaupdatetracker.pages.dev/sitemap.xml` (or the custom-domain
  equivalent) and its four children in Search Console — the children give
  per-family diagnostics, the index is what `robots.txt` names. `/sitemap` is
  not a sitemap and should not be submitted. The sitemap is generated by the build and
  the live files contained 153 URLs when checked on 6 December 2026 (the 4 December
  pass recorded 170; treat any older count in this file and in Search Console as
  historical). Search
  Console’s sitemap count can lag the live XML after a deploy or recrawl; confirm
  the URL count in the live `sitemap.xml` before treating a lower GSC number as
  missing pages. If Search Console reports a “couldn't fetch” status on the
  shared `pages.dev` host, that is a reason to move to the custom domain, not
  to resubmit the same URL.
- **Page indexing:** compare the sitemap count with the indexed count. A page
  that is excluded because it is new, thin or `noindex` is not automatically a
  defect; check its purpose before changing it. `/community-timelines` is
  intentionally `noindex, follow` until its aggregates clear the minimum sample.
- **Core Web Vitals:** use the GSC report for field data when enough traffic
  exists, and PageSpeed Insights/CrUX for a lab cross-check. The current lab
  baseline is recorded in `perf/BASELINE.md`. Do not rebuild the bundle for a
  single lab run; verify field data first.
- **Custom domain:** after cutover, submit the new sitemap, keep the old
  property verified, and use Settings → Change of address. Do not request
  indexing for the whole sitemap to force a domain move.
- **Bing:** the property is verified and `sitemap.xml` is submitted in Bing
  Webmaster Tools. On 25 November 2026 the refreshed feed reported Success with
  127 URLs. Let IndexNow announce changed URLs; do not resubmit the sitemap for
  each content change.

## What not to do

- Do not mass-request indexing or submit the same URL repeatedly.
- Do not create city doorway pages for country queries. Extend the existing
  office page, which already carries the country scope.
- Do not change a title only to chase a query if the page does not answer it.
- Do not treat impressions as demand for a new page; check whether the
  existing page is simply unclear.

## Bing and IndexNow

Google ignores IndexNow; Bing, Copilot and Yandex use it. The deploy workflow
runs `tools/search/indexnow.mjs --send --changed` after a successful deploy, using the
public key file `5ba7cee4d0b7816bb7950443892c3b7d.txt`. The set covers home,
status, reports, monthly report, open data, the six office pages, Help, Daily
summaries and the today page; it is rebuilt from the latest data and generated
HTML, so removed pages are never announced.

`--changed` fingerprints each built HTML page and compares it with
`.cache/indexnow-state.json`. The fingerprint ignores asset-version query
strings and generated check/build timestamps, so an ordinary rebuild with no
content change submits nothing. New report permalinks, changed report pages and
edited priority pages are submitted once; the workflow caches the state file
between deploys. A first run with no state (or a deleted state file) submits the
current set once, which is the intended baseline. The 25 November 2026 baseline
is also checked in as `.indexnow-state.json`; the workflow copies it into an
empty cache so a cold cache does not resend all 120 URLs. `--send` without
`--changed` still forces the full set for recovery. Dry-run it locally after
`npm run build`:

```bash
node tools/search/indexnow.mjs --dry-run --changed
```

The deploy workflow does this automatically. For a deliberate one-off subset,
combine `--only` with the normal state-backed run:

```bash
node tools/search/indexnow.mjs --send --only=irish-visa-decisions-today,help
```

`--only` accepts route paths, `.html` names or absolute URLs and intersects
them with the generated set, so a path that is not public is never announced.
It composes with `--changed`, which is useful for a targeted post-deploy check.

The working state file lives under `.cache/` and is gitignored. The deploy
workflow caches it and falls back to the checked-in `.indexnow-state.json`
baseline when the cache is empty. Both files store only the URL-to-fingerprint
map; no secrets or page content are kept. Delete the cache only when you
deliberately want to resubmit the full current set.

The property is verified and `https://irishvisaupdatetracker.pages.dev/sitemap.xml`
is already submitted, so do not resubmit it for each content change. Let the
post-deploy `--changed` step announce later changes. Never run the live IndexNow
command without a deploy authorisation.

## Discovery run: 25 November 2026

This was the one controlled sweep. It is recorded here so a later deploy does
not repeat it as if it were new work.

- **Live sitemap:** 127 URLs, HTTP 200.
- **Bing sitemap:** resubmitted once. Bing reported `Success`, 127 URLs, last
  crawled 25 November 2026. Crawl diagnostics returned no issue rows.
- **Bing URL API:** 14 priority URLs accepted once. Quota used: 14 of 100 for
  the day. The submitted set was the today page, `/vfs-tracking`, the six office
  pages and each office's newest report permalink. The list is recorded in
  `data/bing-submissions.json`; do not resubmit an unchanged URL from it.
- **IndexNow:** one baseline run accepted 120 URLs (HTTP 200), covering 96
  report/date URLs and 24 priority URLs. The state file records all 120
  fingerprints; later deploys use `--changed`.
- **Google:** URL Inspection sampled 15 URLs. The homepage is `Submitted and
  indexed`. All 14 other sampled URLs, including today, VFS, the six office
  pages, `/reports`, `/monthly-report`, a dated report and a dated decision
  view, returned `URL is unknown to Google`. The sitemap remains pending with
  0 errors and 0 warnings.
- **Bing inspection:** crawl/discovery dates existed for 13 of the 15 sampled
  URLs. `/reports/new-delhi` and `/decisions/2026-11-24` had no discovery or
  crawl date. Bing returned `http_status: 0` and `document_size: 0` for every
  URL, so those two fields are not treated as evidence either way. The current
  month has no `/monthly-report/YYYY-MM` archive URL; `/monthly-report` is the
  live current-month page.
- **Crawl access:** `npm run audit:bots` passed 21/21 checks with Googlebot,
  Bingbot and YandexBot user agents: homepage, `robots.txt`, `sitemap.xml`,
  today, VFS, the sitemap and the IndexNow key all returned HTTP 200 with no
  `cf-mitigated` challenge. That is a point-in-time fetch check, not a
  Cloudflare firewall-event review. The homepage is deliberately
  `no-store, no-cache, must-revalidate, max-age=0`; the sitemap is
  `public, max-age=3600, must-revalidate`.

The scorecard lives in the `search-coverage-dashboard` artifact attached to the
weekly monitor run (the committed snapshot is `data/search-coverage.json`). It
distinguishes a submitted URL from a discovered, crawled or indexed one, and
breaks the sample down by core page, office hub, report hub, dated report,
monthly report and date view.

## Crawl and index trend, 26 November 2026

Bing's crawl diagnostics (`GetCrawlDiagnostics`, daily `stats`) show the first
crawl six days after discovery:

| Date | 2xx responses | Crawled pages | In index |
| --- | --- | --- | --- |
| 9–22 Nov | 0 | 0 | 0 |
| 23 Nov | 8 | 15 | 8 |
| 24 Nov | 12 | 0 | 12 |
| 25 Nov | 21 | 11 | 20 |

So `in_index` is exposed after all: a daily count of URLs Bing holds for this
host. It is a crawl-diagnostics series, not a query series. The site-level
search-performance report still shows zero impressions for 11–24 November and no
query rows, and that API returns only a 14-day window, so older Bing traffic
cannot be re-read from it. URL Inspection still reports a 7 November last crawl
and `http_status: 0`, so prefer the daily series for questions about indexing.

The submitted `sitemap.xml` (127 URLs) was last crawled 25 November 00:40 UTC
with status `Success`. On 26 November the three priority pages that had never
been sent through Bing's URL API — `/daily-summaries`,
`/stamp-1g-processing-dates` and `/monthly-report` — were submitted once in a
second controlled sweep (3 of 100 for the day; 17 URLs submitted in total, now
recorded in `data/bing-submissions.json`). Re-check the crawl series, the sitemap
status and impressions on **3 December 2026**. Do not resubmit an unchanged URL
before then.

## Google priority indexing queue (manual)

URL Inspection can inspect a URL through the API, but Request indexing is a
button only a signed-in Search Console user can press. The 26 November priority
set is these five pages, in this order:

1. `https://irishvisaupdatetracker.pages.dev/new-delhi-visa-decisions`
2. `https://irishvisaupdatetracker.pages.dev/irish-visa-decisions-today`
3. `https://irishvisaupdatetracker.pages.dev/daily-summaries`
4. `https://irishvisaupdatetracker.pages.dev/stamp-1g-processing-dates`
5. `https://irishvisaupdatetracker.pages.dev/monthly-report`

All five returned HTTP 200 to a Googlebot user agent on 26 November with a
self-referencing canonical, no `robots` meta tag and a sitemap entry, so the
manual request is the only remaining step. Request them one at a time. The other
five office pages and `/vfs-tracking` are the next set, not the first.

For each: open URL Inspection, confirm the live URL and canonical, press
**Request indexing**, and record the date. Do not request the whole sitemap, do
not repeat a request for an unchanged page, and do not treat a request as an
indexing guarantee. The pending sitemap remains the path for the archive.

### 28 November 2026 post-change batch

The navigation release changed all six office pages, the report hubs, the dated
report pages, the date archive and the monthly archive. After that release is
live, request indexing for the following twelve URLs in three daily batches.
Do not request them before the deploy: URL Inspection would inspect the old
page. Record the request date beside each URL.

**Batch A — the first screen and the office hub:**

1. `https://irishvisaupdatetracker.pages.dev/`
2. `https://irishvisaupdatetracker.pages.dev/irish-visa-decisions-today`
3. `https://irishvisaupdatetracker.pages.dev/sitemap.xml`
4. `https://irishvisaupdatetracker.pages.dev/new-delhi-visa-decisions`

**Batch B — the report family:**

5. `https://irishvisaupdatetracker.pages.dev/reports`
6. `https://irishvisaupdatetracker.pages.dev/reports/new-delhi`
7. `https://irishvisaupdatetracker.pages.dev/reports/new-delhi/2026-11-24`
8. `https://irishvisaupdatetracker.pages.dev/monthly-report`

**Batch C — the remaining office pages and archives:**

9. `https://irishvisaupdatetracker.pages.dev/beijing-visa-decisions`
10. `https://irishvisaupdatetracker.pages.dev/abu-dhabi-visa-decisions`
11. `https://irishvisaupdatetracker.pages.dev/abuja-visa-decisions`
12. `https://irishvisaupdatetracker.pages.dev/decisions/2026-11-24`

The 26 November five-page queue above still has priority if any of those URLs
remain `URL is unknown to Google`. Do not replace it with this batch; merge the
lists and keep one request per URL. Recheck sitemap status and the sampled URLs
on **5 December 2026**. If a page is still unknown after the request, do not
press Request indexing again; fix the internal links or wait for the next crawl.

## Yandex Webmaster (manual, blocked)

No Yandex account or integration is connected to this project, so verification
and sitemap submission cannot be completed here. Do not invent a verification
token or claim Yandex indexing. The manual sequence is:

1. Add `https://irishvisaupdatetracker.pages.dev` as a property in Yandex
   Webmaster and verify it by DNS or the supplied meta tag.
2. Submit `https://irishvisaupdatetracker.pages.dev/sitemap.xml` once.
3. Check **Diagnostics** and **Indexing → Pages** for crawl, robots and
   canonical errors. Use reindex only for the eight priority pages.
4. Confirm YandexBot can fetch `/<indexnow-key>.txt`; this is already public and
   returns the key. IndexNow is the fallback announcement channel until the
   property exists.
5. Record the verification date and the first sitemap status in this file.

Yandex is likely a small channel for this audience. Do not add Russian-language
copy, regional landing pages or paid promotion until analytics show meaningful
Yandex impressions. Fixing Google and Bing discovery and earning a handful of
relevant links is the higher-value work.

## Bot access audit

Run the live probe after a deploy, or when a crawler reports a fetch error:

```bash
npm run audit:bots
npm run audit:bots -- --json
```

It sends Googlebot, Bingbot and YandexBot user agents to the homepage, sitemap,
robots.txt, all five sitemap files, today, daily summaries, processing times,
Stamp 1G, monthly report, reports, VFS, the sitemap and the IndexNow key. It fails
on a non-200 status, a `cf-mitigated` challenge, an HTML challenge page, a wrong
content type, a malformed sitemap, a missing robots sitemap line or a key-body
mismatch. A passing run proves the origin and Cloudflare edge are serving those
paths to that user agent at that moment; it does not replace the Cloudflare
firewall/bot-management event log, which needs dashboard access.

On 4 December 2026, the audit was expanded to cover `/sitemap-pages.xml` and the priority queue.

## Bing site scan and diagnostics

`GetCrawlIssues` is available through the Bing Webmaster API and returned no
rows on 25 November 2026. A full **Site Scan** is a signed-in dashboard action,
not an API action in the current integration. Review crawl errors, canonical
warnings, robots warnings, sitemap status and IndexNow history monthly. Fix only
reproducible errors; do not chase generic recommendations that would add pages
or noise to the static site.

## Refresh the weekly scorecard

The dashboard is generated from `data/search-coverage.json`. Each source is
measured independently: Search Console (Search Analytics, URL Inspection,
sitemaps), Bing Webmaster crawl stats and Cloudflare Web Analytics (RUM
traffic and Core Web Vitals). A source whose credential is missing keeps the
previously committed section and adds a warning, so a run with only one
credential still produces a fresh snapshot. Credentials come from the
environment, then from the gitignored `.dev.vars`/`.env`; `--sources=gsc,bing,cloudflare`
restricts a run and `--days=N` sets the Cloudflare RUM window (default 28).

The cross-engine `indexing_scorecard` object is a small manual
snapshot because Bing does not expose an indexed count and Yandex has no
property yet:

1. Replace `indexing_scorecard.checked_at` and `next_check` (one week later).
2. Refresh the Google and Bing inspection sample. Record `Unknown` or
   `Not exposed` rather than turning a missing API field into zero.
3. Count submitted URLs from the live `sitemap.xml`, not from an old seed.
4. Run `node tools/data/coverage-dashboard.mjs --html=/tmp/search-coverage.html`; it
   preserves the scorecard, writes the JSON snapshot and a self-contained
   dashboard you can open locally.
5. Commit `data/search-coverage.json` only. The workflow uploads the dashboard
   as a run artifact; it is operational data and is no longer deployed, and
   `/search-coverage` redirects to `/status`.

## Split sitemaps (per-family diagnostics)

The build still assembles one URL list, then `tools/build/sitemap-index.mjs` writes four
family sitemaps and turns `/sitemap.xml` into a sitemap index:

| File | Contents |
| --- | --- |
| `/sitemap-pages.xml` | trust, guide, data and tool pages |
| `/sitemap-offices.xml` | the six office pages and their report indexes |
| `/sitemap-reports.xml` | dated report permalinks |
| `/sitemap-decisions.xml` | `/decisions`, date pages and monthly archives |

robots.txt still names `/sitemap.xml`; a sitemap index is a valid target. In
Search Console, submit the index once, then read **Sitemaps → the child file**
for the family you care about. Bing Webmaster shows the same split under
Sitemaps.

Why it matters: 130 URLs in one file make "office pages indexed, report
permalinks ignored" invisible. With the split, the family totals are the
diagnostic. It does not by itself make Google crawl anything; links and content
do that.

The build refuses to finish if a child sitemap is missing
(`tools/qa/audit-discovery.mjs`), and `npm run audit:bots` fetches every child so a
wrong content type or a 404 is caught before it reaches an index.

## Link reclamation

Mentions that never became links are the cheapest links available. Record
candidate pages in `data/link-reclamation.json`, then run:

```bash
npm run audit:links
```

Runbook, outreach rules and the monthly story package are in
[`docs/link-building.md`](link-building.md). Dataset/DOI and catalog steps are in
[`docs/data-citation.md`](data-citation.md).

## Measure the crawl after a change

1. Use URL Inspection for the one URL that changed. Record its coverage state
   and canonical; do not inspect a batch.
2. Open Crawl Stats and check that Googlebot is fetching the new path, not only
   the homepage. A new path can take days to appear.
3. Track the indexed count weekly. Do not resubmit the sitemap or request
   indexing again while a URL is already queued or indexed.
4. Compare the Pages and Queries exports: if Google still associates “today”
   with the homepage after the today page is indexed, adjust the internal anchor
   or the page copy — not the indexing tools.
5. After a deploy, confirm the sitemap lastmod for the changed office pages is
   the content revision date (the build uses `data/content-dates.json`), not the
   older report date.

## Crawl recency comes first

Before reading queries, inspect the homepage and read `lastCrawlTime`. On
25 November 2026 it was **7 November** — 18 days earlier — while Bing was
crawling the same page daily. That single field explained every other symptom:
the office pages were unknown, the today page was unknown, and the impressions
gaining ground came from the 7 November snapshot rather than from the new work.

On 4 December 2026, `/` was last crawled **2 December** and `/data-study`
**4 December**, so Google is looking at the tracker. The office pages and the
priority queue are still unknown and the five sitemaps are still pending: the
gap is discovery of the linked pages and the sitemap queue, not a stale
homepage snapshot. The shared header lists all six office pages as static
links; re-read those URLs after the next crawl before concluding the page
itself is the problem.

- `lastCrawlTime` inside 48 hours: Google is looking. Diagnose content.
- Older than 7 days: Google is not looking. Nothing in the markup, sitemap or
  internal links will change that. The work is demand: the manual
  `Request indexing` for the eight priority URLs, one or two real external
  citations, and time.
- Older than 14 days with no movement after a sitemap resubmission: check
  Cloudflare's verified-bot handling on the zone and confirm Googlebot fetches
  are not being challenged, then move to the custom domain. The shared
  `pages.dev` host is not a reason to keep resubmitting the same sitemap.

A crawl gap also means a content experiment cannot start: there is no new
snapshot to test. Record the date in `data/search-baseline.json` whenever it is
read, so a later review can tell a slow crawl from a fast one.

## Office-query ownership (weekly until indexing settles)

On 25 November 2026 the office-intent queries already ranked at positions 5–10
with almost no clicks, and every query/page pair resolved to the homepage — 132
pairs, one page. The baseline is recorded in `data/search-baseline.json`:

| Query | Impressions | Clicks | Position | Page |
| --- | --- | --- | --- | --- |
| visa decisions new delhi | 40 | 0 | 6.3 | `/` |
| irish visa decisions delhi | 25 | 0 | 9.9 | `/` |
| ireland visa decisions delhi | 24 | 1 | 11.0 | `/` |
| irish embassy new delhi visa decisions | 17 | 0 | 5.4 | `/` |
| irish visa decisions new delhi | 15 | 0 | 5.8 | `/` |
| dublin visa decisions | 8 | 0 | 22.5 | `/` |

Each week, export Queries and Pages and answer one question per office: does the
office page appear for its own query yet?

- **Office page still absent and URL Inspection says “unknown to Google”** — the
  problem is discovery. Submit nothing again if the URL is already in the
  queue; fix links and wait.
- **Office page indexed, homepage still ranking** — the problem is the internal
  anchor and the first paragraph, not the indexing tools. Change those, not the
  sitemap.
- **Office page ranking** — the intent split worked. Record the query, page,
  position and date beside `data/search-baseline.json` and stop touching the
  page for 14 days.

Do not resubmit a sitemap or request indexing for a URL that is already queued
or indexed, and do not add pages to chase a query that an existing page answers.

## CTR experiment protocol

2.7% CTR at position 9–11 is the largest visible loss in the account. Change one
page at a time, and only once that page is indexed and its position has been
stable for a week:

1. Record the page's 14-day clicks, impressions, CTR and average position.
2. Change **one** title or description. Keep the H1, URL, canonical and content
   unchanged, so the only variable is the snippet.
3. Wait 14 days. Compare the same window length, not a longer one that flatters
   the result.
4. Keep the change only if CTR improves without average position dropping by
   more than 2 places. A title that wins clicks on a lower ranking is a loss.
5. Record the before/after block next to `data/search-baseline.json`.

Do not run two experiments on the same page at once, and do not change a title
before the page is indexed — there is nothing to measure yet.

## Split-sitemap resubmission (25 November 2026)

After the split sitemap went live, five entries were submitted once through the
Search Console API: the index and its four children. Submitting a child on its
own gets it fetched without waiting for Google to re-read the index, and gives it
its own diagnostics row.

In the same sweep IndexNow accepted 122 URLs (HTTP 200) and the Bing URL API
accepted the six office pages, `/irish-visa-decisions-today` and
`/daily-summaries` (8 URLs). The exact lists and the capture date are in
`data/search-baseline.json`. `Request indexing` remains a signed-in button; the
queue is above.

## Record the result

Keep a short note per month: query, page, change made, date deployed, and the
next month's clicks/CTR. The repository's `data-study` and `press` pages are
the durable assets; Search Console tells you which of them need clearer copy.

## API check, 28 November 2026

A read-only Search Console API pass replaced the assumption that the queue was
still waiting. The result is unchanged from 25 November:

| URL | Coverage state |
| --- | --- |
| `/new-delhi-visa-decisions` | URL is unknown to Google |
| `/irish-visa-decisions-today` | URL is unknown to Google |
| `/daily-summaries` | URL is unknown to Google |
| `/stamp-1g-processing-dates` | URL is unknown to Google |
| `/monthly-report` | URL is unknown to Google |

All five sitemaps are still **Pending** with **0 errors** and **0 warnings**: the
index and the four family files (`sitemap-pages`, `sitemap-offices`,
`sitemap-reports`, `sitemap-decisions`). The index was last submitted on
28 November at 12:25 UTC. This is a processing delay, not a malformed sitemap.

The Search Console API can inspect a URL but still cannot press **Request
indexing**. The five manual requests above remain the only missing action; do
not resubmit the sitemaps, which are already pending. Recheck with URL
Inspection on **5 December 2026** and record the new coverage state here.

## API and live recheck, 4 December 2026

Read-only Search Console API pass plus a production crawl. No Request Indexing
was performed.

| Check | Result |
| --- | --- |
| Indexed sample | 3 of 18: `/`, `/data-study`, `/dublin-visa-decisions`; 15 unknown |
| Sitemaps | 5 submitted, all `isPending`, 0 errors, 0 warnings; children last submitted 25 Nov, index 1 Dec |
| Homepage | Last crawled 2 Dec 2026 14:10 UTC, mobile, successful |
| Data study | Last crawled 4 Dec 2026 06:43 UTC, mobile, successful |
| Dublin office | Last crawled 2 Dec 2026 22:23 UTC, mobile, successful |
| Live sitemap | 170 URLs in 4 children; all 200; valid XML |
| Page checks | 170/170 return 200 with a self-referencing canonical, no `robots` meta and no `X-Robots-Tag: noindex` |
| Bot access | 48/48 on the pre-change audit; 66/66 after the expansion (4 December) |
| Internal links | `/` has 141 static anchors; the shared header lists all six office pages |

The committed `data/search-coverage.json` is the 28 November seed and still
shows 2/18; the live API pass above is the current figure. The weekly monitor
will refresh it.

**Diagnosis.** There is no on-page or sitemap defect to fix. Google has crawled
the homepage and data study, but URL Inspection still returns "URL is unknown
to Google" for the five office pages and the priority queue, and none of the
five sitemaps has been processed. That is a discovery/crawl-demand gap, not a
malformed sitemap: the files are valid and the queue has not advanced. The
shared `pages.dev` host is the documented structural risk; see
`docs/custom-domain.md`.

**Remaining actions, all owner- or signed-in-only:**

1. Request Indexing for the priority queue in Search Console, one URL at a
   time. Do not batch the archive.
2. Check Cloudflare's verified-bot and firewall event log for this host.
3. Make the custom-domain decision and attach the domain; the build already
   supports `SITE_ORIGIN` and `PAGES_DEV_REDIRECT_ORIGIN`.
4. Earn one or two relevant external citations; do not mass-submit the
   sitemaps.

A separate priority sitemap was considered and rejected for now: the 13-URL
`sitemap-offices.xml` is already pending, so there is no evidence a smaller file would bypass
the host-level queue. Revisit after a custom-domain cutover.

Do not resubmit the five sitemaps while they are pending, and do not treat the
static header links as a guarantee of indexing.

## 5 December 2026: five office pages re-inspected

The URL Inspection API still reports every non-Dublin office page as unknown.
There is no fetch, crawl or index record at all - the coverage state is
"URL is unknown to Google" with `PAGE_FETCH_STATE_UNSPECIFIED`,
`ROBOTS_TXT_STATE_UNSPECIFIED` and `INDEXING_STATE_UNSPECIFIED`.

| URL | Coverage state | Verdict |
| --- | --- | --- |
| /new-delhi-visa-decisions | URL is unknown to Google | NEUTRAL |
| /beijing-visa-decisions | URL is unknown to Google | NEUTRAL |
| /abu-dhabi-visa-decisions | URL is unknown to Google | NEUTRAL |
| /abuja-visa-decisions | URL is unknown to Google | NEUTRAL |
| /ankara-visa-decisions | URL is unknown to Google | NEUTRAL |

Sitemaps: all five are `isPending` with 0 errors and 0 warnings. The four
child sitemaps were submitted on 25 November 2026; `sitemap.xml` on
1 December 2026. Google has not processed any of them in ten days.

Why the pages are not the block, checked the same day:

- All five return 200 with a self-referential canonical.
- All five are in `sitemap-offices.xml`, which is submitted and error-free.
- `/` links each of them five to seven times, including in the shared header
  and the visible office strip.
- Every `/decisions/<date>` page links all six office pages.
- Each office page cross-links the other five with office-qualified anchors.
- `/data` and `/data-study` each link all six.
- `robots.txt` allows them and serves no `noindex`.
- IndexNow is running on every production deploy; the 5 December deploy
  reported `no new or changed URLs (141 checked)`, so the office URLs are
  already in its accepted state.
- Bing accepted all five URLs through URL Submission on 5 December 2026, so
  the Bing index no longer depends on this queue.

The remaining lever is Request Indexing in the Search Console UI, one URL at a
time, in this order: New Delhi, Beijing, Abu Dhabi, Abuja, Ankara. It is a
signed-in action with no API. Re-inspect on 2026-12-19. If the five are still
unknown then, the cause is crawl demand at the host level, and the next move is
the external citations in `docs/link-building.md`, not another page change.

## 6 December 2026: all five sitemaps resubmitted

`/sitemap.xml` is an index with four children: offices 13, decisions 42, pages 29,
reports 69 = **153 URLs**, all HTTP 200. The index and all four children were
submitted through the Search Console API against the URL-prefix property
`https://irishvisaupdatetracker.pages.dev/` at 10:28:34 UTC. All five returned
success; re-listing them the same minute shows `errors` 0, `warnings` 0,
`lastSubmitted` 2026-12-06T10:28:34Z and `isPending` true.

`isSitemapsIndex` still reads **false** for `/sitemap.xml`. Search Console sets
that flag when it parses a file, and this path was last parsed while it was a flat
urlset (submitted 1 December). It will read **true** after the next fetch; it is
not a submission error.

**Source and live now agree at 153 URLs.** The committed `sitemap.xml` is the
pre-split list, so the build prunes it before publishing:

- `tools/build/sitemap-lastmod.mjs` now drops any route that `_redirects` answers with
  a 301 or 302 — 18 entries, mostly retired guide and per-office subpages whose
  old `.html` file was still on disk, which is what kept re-adding them.
- It also drops any route whose page was never emitted. Six stale Dublin report
  permalinks — `/reports/dublin/2026-11-20`, `2026-11-21`, `2026-11-24`,
  `2026-11-25`, `2026-11-26` and `2026-11-27` — were 404 in production, absent
  from the report hub and linked from no HTML page, so the files were deleted on
  6 December instead of listing them.

Do not hand-edit `sitemap.xml`; run `node tools/build/sitemap-lastmod.mjs --write` so the
lastmod map stays authoritative. Do not resubmit the five entries while they are
pending: recheck `isPending`/`lastDownloaded` with the API on 2026-12-19 and record
the result here.

## 6 December 2026: priority URL inspection

The five office pages, `/irish-visa-decisions-today` and `/help` were inspected
through the Search Console API. All seven still return **URL is unknown to
Google** with `verdict: NEUTRAL`; no fetch, crawl or index record exists. The
API can inspect a URL but cannot press **Request indexing**. The browser session
for this workspace is not signed in to Search Console, so the manual request
remains outstanding.

| URL | Coverage state | Request indexing |
| --- | --- | --- |
| `/new-delhi-visa-decisions` | URL is unknown to Google | Pending manual request |
| `/beijing-visa-decisions` | URL is unknown to Google | Pending manual request |
| `/abu-dhabi-visa-decisions` | URL is unknown to Google | Pending manual request |
| `/abuja-visa-decisions` | URL is unknown to Google | Pending manual request |
| `/ankara-visa-decisions` | URL is unknown to Google | Pending manual request |
| `/irish-visa-decisions-today` | URL is unknown to Google | Pending manual request |
| `/help` | URL is unknown to Google | Pending manual request |

Bing Webmaster Tools reports **0 inbound links** for the host at this check, so
the outreach work is still the path to an external citation.

## 6 December 2026: homepage description experiment

The homepage description now names the six offices instead of saying only
"all six offices": New Delhi, Beijing, Abu Dhabi, Abuja, Ankara and Dublin. The
title, H1, URL, canonical and page body are unchanged, so the snippet is the
only variable. This is built locally but not deployed; the live snippet changes
only after the next production deploy.

The supplied office-cluster baseline is **2.02% CTR**. The 28-day Search Console
window checked before the change (7 November–4 December) recorded 381 clicks and
9,072 impressions for `/` overall (4.20% CTR). Re-read the office-cluster query
segment on **3 January 2027** and keep the description only if its CTR improves
without average position dropping by more than two places.

## 6 December 2026: report-title template

The 69 report pages now use `{office} Ireland Visa Decisions — {date} — Approved and Refused`,
with the date shortened to `3 Dec 2026`. The previous long-date suffix pushed
42 titles to 71–75 characters; the new titles are 64–69 characters, retain the
approved/refused query words, and give `node tools/qa/seo-audit.mjs` no title length
warnings. This is built locally but not deployed; the live report pages keep
the old titles until the next production deploy.

## 15 December 2026: dated pages moved to noindex, follow (item 182)

The index held four child sitemaps and **182 URLs** before this change. It now
lists three children and **57 URLs** (offices 25, decisions 2, pages 30). The
reports child is omitted because every URL in it was a dated report page; the
family is empty, so no empty sitemap is published.

Exactly 125 dated URLs left the sitemap:

| Family | URLs removed |
| --- | ---: |
| `/decisions/<date>` | 34 |
| `/reports/<office>/<date>` | 80 |
| `/monthly-report/<year>-<month>` | 11 |

All 125 dated pages now carry `<meta name="robots" content="noindex, follow">`.
They remain reachable by real links: each office page carries a date picker
and the complete list of that office's dated report links, and `/decisions`,
`/reports/<office>` and the monthly report navigation keep their links. The
57 real-text pages stay in the sitemap and keep their existing robots tags. No
data was deleted and no published figure changed.

Before any page changed status, `tools/qa/record-date-referrers.mjs` wrote
`data/date-page-referrers.json` at commit `1074d49d` on 2026-12-15. For every
dated URL it records the in-site pages that linked it, its sitemap status
before the change and any Search Console page figures already committed in the
repository. It is the baseline for later checks of where dated-page traffic
came from.

The bot audit no longer requests `/sitemap-reports.xml` because that child is
not published now. `node tools/qa/audit-discovery.mjs` fails if a dated page is
in the sitemap, lacks `noindex, follow`, or is not linked from its office page.

## 15 December 2026: "Excluded by noindex" finding (item 376)

URL Inspection through the connected Search Console property reports
`Excluded by 'noindex' tag` for exactly three URLs:

| URL | Google canonical | Last crawled | Decision |
| --- | --- | --- | --- |
| `/visa` | `/visa` | 8 Dec 2026, 14:29 UTC | Leave unchanged |
| `/visa?tab=alerts` | `/visa` | 8 Dec 2026, 14:29 UTC | Leave unchanged |
| `/visa?tab=search` | `/visa` | 8 Dec 2026, 14:29 UTC | Leave unchanged |

These are not the 404 page or dead addresses. They are the single `/visa`
search shell and two tab query views of it. `/visa` deliberately sends
`noindex, follow` in both the page meta tag and the `X-Robots-Tag` header, and
both tab URLs canonicalise to `/visa`. It is a search tool rather than a text
page and is linked from the site header for people to use, so keeping it out
of the index is the intended policy. No real page is wrongly excluded and no
change is made.

All 182 URLs in the pre-change sitemap were inspected: 8 returned
`Submitted and indexed`, 174 returned `URL is unknown to Google`, and none
returned `Excluded by 'noindex' tag`. The likely wrong-exclusion addresses
were also inspected and return `URL is unknown to Google`: `/404.html`,
`/404-internal`, `/404-internal.html`, `/feed`, `/feed/`,
`/community-timelines`, `/community-timelines.html` and `/visa.html`. Live
checks show `/404.html` and `/404` return HTTP 404 with a noindex meta tag and
`X-Robots-Tag: noindex`; `/404-internal` returns HTTP 200 with the same noindex
signals; `/community-timelines` redirects to `/wait-times`; and `/feed`
returns the RSS feed with `X-Robots-Tag: noindex`.


## 15 December 2026: "Crawled - currently not indexed" finding (item 377)

The single URL in that Search Console state is
`https://irishvisaupdatetracker.pages.dev/llms.txt`. URL Inspection returned
`Crawled - currently not indexed` with verdict `NEUTRAL`: crawled as mobile on
30 November 2026 at 02:06 UTC, fetch successful, robots allowed, Google
canonical equal to the URL, and referring URL
`https://irishvisaupdatetracker.pages.dev/`. It was the only URL that returned
that state across the 125 dated pages and the 57 real-text sitemap pages.

It is not a thin date page. It is the plain-text `/llms.txt` guidance file for
LLM clients, served `text/plain; charset=utf-8` with HTTP 200. It already holds
substantial real text (scope and limits, when to use the site, data endpoints,
page list and contact details). Trusted pages already link it: the homepage and
other pages carry `<link rel="describedby" href="/llms.txt" type="text/plain">`,
and that is the link Google followed from the homepage.

Decision: leave it unchanged. It is a machine-readable sidecar, not a
person-facing page, so being crawled but not indexed is acceptable. Adding it to
a sitemap for a `lastmod` would also change the sitemap outside item 182, which
item 378 asks us not to do. No content, link or sitemap change was made.


## 15 December 2026: built-output SEO audit (item 391)

### Scope and method

The audit read four skill sets cloned into a temporary folder outside the repo
and did not commit them: `coreyhaines31/marketingskills` (`seo-audit`, `ai-seo`,
`schema`, `programmatic-seo` and their references), `AgriciDaniel/claude-seo`
(38 skills, 20 agents; the temporary `skills/seo/SKILL.md` promo footer was
removed before reading), `addyosmani/web-quality-skills` (`seo`) and
`everyinfra/seo-skills` (world-market parts skipped). Advice to rewrite page
copy "for AI answers" was ignored.

Paid-tool checks were skipped: no DataForSEO, Ahrefs, Semrush, Firecrawl,
paid API or new-account checks were run, and the Search Console Page Indexing
report API was not available. The metrics below are the supplied Search
Console and Bing Webmaster Tools figures plus live HTTP checks.

Checks ran against a fresh `npm run build` of `.pages-dist` at commit
`9feed5df` (the live `/build-info.json` commit at the start of the check). All
185 built HTML pages were fetched live and their title, description, canonical,
robots meta and `h1` count matched the built output (185/185). The live
`/irish-visa-decisions-today` body differs from the local build only in the
`Page built` timestamp line.

Built-in audits passed: `node tools/qa/seo-audit.mjs` (185 pages, 0 failures,
0 warnings), `node tools/qa/audit-discovery.mjs` (57 sitemap URLs, 125 dated
pages, max crawl depth 2) and the earlier live bot-access audit
`node tools/qa/audit-search-bots.mjs` (63/63 checks for Googlebot, Bingbot and
YandexBot).

### Every live page: title, description, H1, canonical, robots, sitemap, links

| Check | Result across all 185 built/live HTML pages |
| --- | --- |
| Title | Present on every page; 35-64 characters; unique except the `/404` and `/404-internal` error-page pair. |
| Meta description | Present on every page; 64-155 characters; unique except the same error-page pair; `/terms` is the shortest at 64 characters and is a complete sentence. |
| `h1` | Exactly one `h1` on every page; all pages have `<html lang="en">`. |
| Canonical | 183/185 have a self-referencing canonical. `/404` and `/404-internal` have none (both error pages, not in the sitemap). `/visa` canonicalises to `/` while carrying `noindex, follow`; this is the intentional search shell recorded under item 376 and is left unchanged. |
| Robots | 57 sitemap pages have no robots meta and are indexable; 125 dated pages and `/visa` carry `noindex, follow` (126); `/404` and `/404-internal` carry `noindex`. Live headers confirm `X-Robots-Tag: noindex` on `/404` and `/404-internal` and `noindex, follow` on `/visa`. |
| Sitemap | Live `sitemap.xml` returns 200 and lists 3 child sitemaps: offices 25, decisions 2, pages 30 = 57 unique URLs. All 57 return live 200 with no `noindex` meta. No dated page is in a sitemap; no `noindex` page is in a sitemap. |
| robots.txt | Live 200, `User-agent: *` / `Allow: /`, one sitemap reference and two feed references; no rule blocks a sitemap page or asset. |
| Internal links | 14,486 anchors in the built pages; 358 unique internal targets (pages, files and function endpoints) all return live 200 with 0 redirects and 0 errors; 240 unique fragment targets all exist. `/404` and `/404-internal` are the only pages with no inbound internal link, which is expected for error pages. Every sitemap page is reachable within depth 2. |
| Error endpoints | `/404` returns HTTP 404 with `noindex`; `/404-internal` returns HTTP 200 with `noindex` and is not linked; unknown URLs return the 404 page. |

No sitemap file, sitemap reference or robots rule was changed. Item 378 remains
watch-only.

### Page content: real text or only a dated table

All 185 pages contain real explanatory text; none is only a table with a date
in the title. The shortest sitemap page is `/south-africa-visa-decisions` at 204
words; the homepage has 262 words and `/terms` has 540. The 125 dated pages also
have prose beyond their tables: the 34 `/decisions/<date>` pages have 300-306
words (233-237 outside tables), the 80 dated report pages have 621-705 words
(404-453 outside tables) and the 11 `/monthly-report/<month>` pages have
1,437-1,521 words (1,069-1,090 outside tables). Only the two 404 pages are under
200 words (64 words each).

### Item 182 fit: dated pages, sitemap and office date picker

The built tree has 125 dated pages carrying `noindex, follow` and 0 of them in
the sitemap; the sitemap is 57 URLs in 3 child sitemaps. All 125 dated pages
remain crawlable and reachable to a person: every one is linked from its office
page's `<details>` report-date list (and dated reports link their date page).
Date-page GSC impressions were small and clicks were 0 in the supplied window,
so keeping them out of the index does not remove a measured search entry point.

Each of the six office pages has the date picker: a labelled `<input type="date">`
with min/max matching available reports, an `Open that date` submit button,
a `role="status"` live message, and all report dates in a `<details>` list.
Picker report links: New Delhi 22, Abu Dhabi 14, Abuja 30, Beijing 5, Ankara 5,
Dublin 4. Office pages are 114-124 KB with 117-158 anchors. The loaded
`/scripts/office-date-picker.js` builds a map from the report links, opens only
an existing dated report, and shows a message for a gap date rather than
navigating to a 404. Without JavaScript, the form's GET to
`/reports/<office>?date=...` returns the office report hub (live 200 verified)
and every dated link is still present in the `<details>` list. The picker and
links add HTML size but do not hide, remove or break any route a person needs.

### Structured data against Google's rules

181 of 185 pages carry JSON-LD with no parse errors. The four pages without
JSON-LD are `/404`, `/404-internal`, `/data` and `/page-index`. Pages carrying
each type: `BreadcrumbList` 151, `WebPage` 109, `Article` 55, `FAQPage` 11,
`CollectionPage` 11, `Organization` 8, `Person` 6, `WebSite` 2,
`SoftwareApplication` 2, `AboutPage` 1, `WebApplication` 1, `ContactPage` 1,
`ItemList` 1. No BreadcrumbList required-property issues (at least two
`ListItem`s with `position`, `name` and `item` on every non-final item);
Organization/WebSite nodes have `name` and `url`; 179 unique internal schema
URLs return live 200.

Findings:

- `/seasonal`, `/refusal-reasons` and `/wait-times` had `CollectionPage` or
  `WebPage` JSON-LD without a `url`. Fixed (see below).
- `/how-to-read-irish-visa-decision-list` had a 4-question `FAQPage` whose
  questions did not match its visible `Common questions` section (3 visible
  questions; schema had 2 different questions, 1 quoted differently and 1 extra
  question not shown). Fixed by aligning the schema to the visible 3 Q&As.
- `/help` had 9 visible FAQ questions but 8 schema answers were paraphrases
  that did not match the visible FAQ section text. Fixed by putting the visible
  answer text into the JSON-LD; all 9 now match.
- `/approval-list` has 4 FAQ questions that are not shown as questions on the
  page (their answer sentences are visible in prose and all 4 answers pass the
  existing FAQ visibility test); `/approved-or-refused` has 3 such questions
  (answers visible in the comparison table). These 2 pages are left unchanged:
  Google retired the FAQ rich result on 7 May 2026, so adding new visible Q&A
  blocks or deleting the recent FAQPage markup/tests would add churn with no
  Google rich-result benefit. The general rule still says markup must reflect
  visible content; note it as low-priority clean-up if FAQPage is ever reused
  for another feature.
- Google's current Article documentation lists no required properties
  (`headline`, `image`, `datePublished`, `dateModified`, `author` are
  recommended). All 21 non-dated Articles have headline, url, datePublished,
  author and publisher; 12 also have `image` and `mainEntityOfPage`, and 9 lack
  those two recommended fields. All 34 dated `/decisions/<date>` Articles lack
  author, publisher, image and `mainEntityOfPage` (they are also `noindex`).
  Left unchanged: these pages already have an `og:image`, the dated pages are
  noindex, and adding generic image/mainEntityOfPage boilerplate would not
  change indexing.
- `SoftwareApplication` on `/` and `/visa` has `name` and `offers.price: 0`
  but no `aggregateRating` or `review`; `WebApplication` on `/check` also has no
  rating/review. That makes them ineligible for a software-app rich result but
  is not a spam or indexing problem. Do not invent ratings or reviews; leave
  unchanged.
- `ItemList` on `/irish-visa-decisions-today` uses valid ListItem `item` URLs;
  no change.

### Changes worth making (applied in the item 391 PR)

1. `tools/build/growth-pages.mjs` (generator) and
   `how-to-read-irish-visa-decision-list.html` (regenerated with
   `node tools/build/growth-pages.mjs --write --only how-to-read-irish-visa-decision-list.html`):
   replace the `how-to-read` FAQPage `mainEntity` with the 3 existing visible
   questions and exact answers:
   - `Does “Approved” mean my visa is ready?` -> `No. It means the published report records an approval. Wait for the office or VFS to return your passport and check the visa before travelling.`
   - `Is a missing number a refusal?` -> `No. It means the tracker did not find the number in the files it could check. Read the missing-number guide before drawing a conclusion.`
   - `Can the tracker change a decision?` -> `No. It is an independent record of published files. Only the visa office can change or explain a decision.`
2. `seasonal.html`: add `"url": "https://irishvisaupdatetracker.pages.dev/seasonal"` to its `CollectionPage` JSON-LD.
3. `refusal-reasons.html`: add `"url": "https://irishvisaupdatetracker.pages.dev/refusal-reasons"` to its `CollectionPage` JSON-LD.
4. `wait-times.html`: add `"url": "https://irishvisaupdatetracker.pages.dev/wait-times"` to its `WebPage` JSON-LD.
5. `help.html`: replace the 9 FAQPage `acceptedAnswer.text` values with the
existing visible answer text from these sections (schema-only; visible page
copy is unchanged):
   - `How do I check my Irish visa application status?`: `Open Search, leave the office selector on All six offices, and enter the application number from your receipt or acknowledgement email. It is usually an 8-digit number; an IRL prefix, spaces and dashes are optional. The tracker searches the published decision files only. It cannot see an application that has not been published yet. Fastest route: open the Search tab and enter the number. If the result is missing, it is not a refusal - check the official office file and your own decision letter. See the newest official file from each office for its date and counts before you search.`
   - `Where do I find my application number?`: `Use the application number on your receipt, acknowledgement email or decision email. It is usually an 8-digit number; the tracker accepts 6–12 digits. An IRL prefix, spaces and dashes are optional. Do not use a VFS reference number, a passport number, a payment reference or a courier tracking number. Those are different identifiers and will not match a published decision.`
   - `What do Approved and Refused mean?`: `Approved means the office's published report records this application as approved. It is not your visa, and it does not tell you when your passport will be returned. Refused means the published report records a refusal. The report usually does not give a reason. Read your decision letter or refusal letter for the reason and any review or appeal deadline. Not found means the number is not in the reports the tracker could check. It is not a refusal, and it is not proof that no decision exists. Always confirm the outcome with the official source linked on the result card and with your own decision letter. A published row is a record, not a guarantee or legal advice.`
   - `Why might my result be missing?`: `It may not be published yet. Offices publish on different schedules, and a recent decision may not appear in the latest file. It may be under another office. Search all six offices, or choose the office shown on your receipt. A VFS centre is not necessarily the visa office that decided the case. The number may be in a different format. Use the digits from the application number; an IRL prefix, spaces and dashes are optional. The office may publish a snapshot. Beijing and Dublin currently provide a latest snapshot rather than a full dated history. A report may be unavailable. If a file cannot be loaded, the tracker says which office could not be checked. Do not read that as a refusal.`
   - `What is the difference between decision date and report date?`: `Decision date is the date attached to an individual row. Report date is the date of the office file that published that row. They can differ, especially for weekly reports. The result card shows both, plus when the tracker last checked the office data.`
   - `My result says Approved — where is my passport?`: `An Approved row means the published report records an approval. It does not mean the visa has been issued or that your passport is ready. Passport return is handled by the visa application centre that accepted your documents (VFS where you applied), not by this tracker. Wait for the official decision letter and the return instructions from the centre. See after approval for the checks that follow.`
   - `What should I do after a refusal?`: `Read the refusal letter first: it gives the reason and any review or appeal deadline. The published decision list does not include a reason and cannot be appealed through this tracker. Short-stay refusal appeals changed on 1 June 2026; check the letter and the official appeal route that applies. See after a refusal for the documents and deadlines to check. This is general information, not legal advice.`
   - `My number is still missing after the report date`: `If the office's latest report date has passed and your number is still absent, first confirm you are using the application number rather than a VFS reference. Then check the newest file from each office and the office's own page. A file dated after your decision is not a guarantee that every row was published. Some offices publish only a latest snapshot (Beijing and Dublin), and a weekly report may cover a period that ended before your decision. A missing number is not a refusal; wait for the decision letter or contact the office handling your file.`
   - `Which office handles transferred applications?`: `Your receipt, acknowledgement email or application summary names the office handling your file. A VFS centre is not the visa office. Some categories are transferred to Dublin, including EU Free Movement family applications, specified Join Family categories, Minister of Religion and Volunteer. Join-family applications from residents of Pakistan are considered in Dublin. Search all six offices before treating a number as missing; find my office explains the country and category split.`

The five page fixes are schema-only and invisible to readers; the audit record
is the only documentation change. No visible page copy, figure, option, page
or sitemap entry changed. The FAQPage alignment passes
`tests/faq-jsonld.test.mjs`, `tests/seo-growth.test.mjs`,
`tests/growth-pages.test.mjs`, `tools/qa/seo-audit.mjs` (0 failures, 0
warnings) and `tools/qa/audit-discovery.mjs`.

### Changes not worth making

- Removing `/approval-list` and `/approved-or-refused` FAQPage markup or
  adding visible FAQ blocks for their hidden question wording: FAQ rich results
  were retired on 7 May 2026, answer text is already visible and tested, and
  the change would add visible content or remove recent tested markup for no
  search benefit.
- Changing `/visa` canonical from `/` to `/visa`: the page is deliberately
  `noindex, follow` (item 376); canonical is ignored for indexing and changing
  it would churn the search-shell policy with no benefit.
- Adding canonical or unique titles/descriptions to `/404` and `/404-internal`:
  both are noindex error pages, `/404` returns HTTP 404, `/404-internal` is
  unlinked, and neither is in the sitemap.
- Adding Article `image`/`mainEntityOfPage` or author/publisher to dated noindex
  Articles, or image fields to the 9 non-dated Articles without them: Google
  lists these as recommended, not required; pages already have `og:image`; no
  indexing or rich-result gain.
- Adding ratings/reviews to app schema: that would be fabricated structured
  data; leave it absent.
- Updating auto-generated Article `dateModified` values (for example
  `/approval-list` reports 2026-12-12 while its title updates to 13 Dec 2026):
  `dateModified` is recommended and the content-date policy/tests are separate;
  not worth mixing into this audit.
- Shadowing/changing dated pages, sitemap or robots.txt under item 378: item 378
  is watch-only; the 57-URL sitemap, 125 noindex dated pages and robots rules
  remain untouched.
- Rewriting page copy for sentence-shaped zero-click queries or "AI answers":
  the supplied queries look like questions answered on the results page, not
  page defects; content rewrites are out of scope.

### Search Console read from the supplied data

28 days to 13 December 2026: 768 clicks, 15,586 impressions, about 4.9% CTR,
average position about 8. `/` accounts for 736 clicks / 14,669 impressions;
`/data-study` 19 / 364; `/dublin-visa-decisions` 13 / 538; every other page has
0 clicks. The top query `ireland visa decisions today` has 67 clicks / 1,334
impressions at position 7.7; the other main queries are `visa decisions
ireland` (60 / 1,447, position 6.7), `ireland visa tracking weekly decisions`
(48 / 457, position 7.6) and a long tail mostly at position 5-12 with 0 clicks.
Bing has 74 impressions and 0 clicks, all on 10-13 December, with 4 queries at
position 6-8: measurement has only started and is not actionable yet.

### Likely cause of the 9 December fall (audit only)

The audit points to a Google-side visibility drop on the homepage, not an
on-site technical regression. On 8 December the homepage had 146 clicks /
2,043 impressions at position 7.03; on 9 December it had 9 / 209 at position
12.18 (the daily totals were 156 / 2,300 at 7.36 and 11 / 274 at 12.56). Every
main query fell at once: on 8 December `ireland visa decisions today` had 11
clicks / 233 impressions at position 6.9, but on 9 December it had 1 / 35 at
9.3; `ireland visa tracking weekly decisions` fell from 15 / 149 to 1 / 19;
`irish visa decisions` from 12 / 114 to 1 / 14; and `visa decisions ireland`
from 10 / 202 to no material row. No title, description, canonical, robots,
noindex, sitemap, robots.txt or internal-link defect was found across all 185
pages, all 57 sitemap URLs are live and indexable, and item 182's noindex and
sitemap change was deployed on 15 December, after the fall. The 8 December
peak was therefore most likely a short Google freshness/visibility burst for
the daily decision queries on the homepage; on 9 December Google returned the
homepage to a weaker average position (about 12), and impressions and clicks
normalised. This is a ranking/visibility change, not something the audit found
on the site, so no change is made to chase it.
