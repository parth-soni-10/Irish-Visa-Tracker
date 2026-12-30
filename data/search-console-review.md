# Search Console review pointer

Baseline record: `data/search-console-baseline-2026-12-26.json` (one merged record; the raw query/page export is `data/search-console-queries-2026-11-27_2026-12-24.csv`).

Long-question pull: `data/search-console-long-questions-2026-12-30.json` covers 24 August 2025 to 27 December 2026 final data (1,384 clicks, 26,463 impressions). Search Console returned no query with 8 or more words; the longest rows have 7 words. The long-question page-copy pass is **not checked** and no page copy changed.

- **Baseline window:** 27 November 2026 to 24 December 2026 (28 days), pulled 26 December 2026 at 14:29, refreshed 30 December 2026.
- **Review due:** **20 January 2027**, 3 weeks after the growth changes merged on 29–30 December 2026.
- **Baseline totals:** 1,249 clicks, 22,246 impressions, 5.61% CTR, average position 7.63.
- **Device split:** mobile 1,067 clicks / 16,767 impressions / 6.36% CTR / position 7.16; desktop 171 / 5,232 / 3.27% / 9.14; tablet 11 / 247 / 4.45% / 7.22.
- **Context:** 3-month window 24 September–24 December 2026: 1,324 clicks, 24,866 impressions, 5.32% CTR, position 8.15. The 16-month window starting 24 August 2025 returns the same totals; the earliest returned date row is 7 November 2026.
- **Top countries:** Ireland (`irl`) 642 clicks / 9,509 impressions; India (`ind`) 233 / 5,257; Pakistan (`pak`) 75 / 1,427; Bangladesh (`bgd`) 44 / 359; United Kingdom (`gbr`) 34 / 491.
- **Top queries:** `ireland visa decisions today` 140 / 1,703; `ireland visa tracking weekly decisions` 98 / 981; `visa decisions ireland` 83 / 2,125; `ireland visa decisions` 65 / 1,324; `irish visa decisions` 50 / 877.
- **Top pages:** `/` 1,157 clicks / 19,515 impressions; `/dublin-visa-decisions` 51 / 917; `/data-study` 23 / 537; `/nigeria-visa-decisions` 5 / 889; `/south-africa-visa-decisions` 5 / 46.

The earlier split baseline files had used 29 November–26 December 2026. Their real rows are merged under `supporting_studies` in the baseline record with their own window labels. The brief totals and the Nigeria and Delhi figures match the requested 27 November–24 December window.

## Re-pull and diff

The helper is `tools/search/search-console-baseline.mjs`. It does not call Search Console and nothing schedules it in CI.

1. Pull the same 28-day window from Search Console final data (allow the 2–3 day lag). For a check on 20 January 2027, `node tools/search/search-console-baseline.mjs --end 2027-01-17` prints the 28-day start and end dates.
2. Save the new totals, device, country, query and page rows in the same JSON shape, then run:
   `node tools/search/search-console-baseline.mjs --compare new-baseline.json`
3. `node tools/search/search-console-baseline.mjs --validate` checks the stored shape.

## Changes after the baseline (from git history)

Commits after the 26 December 14:29 baseline:

- **Titles and descriptions rewritten:** `/` (`89880a37`, then `1940c65f`, `b9c1ed8e`); `/nigeria-visa-decisions` (`ddc0f01b`, `b851cab4`, `b9c1ed8e`); `/ankara-visa-decisions` (`75aa3fee`, `376496fc`); `/new-delhi-visa-decisions` (`22703222`); `/india-visa-decisions` (`de4aea1f`); `/bangladesh-visa-decisions` moved to the Dublin office (`b4e8b2c4`). Commit `1940c65f` made titles and descriptions follow the latest data at build time; later data drops updated counts and dates on `abu-dhabi-visa-decisions`, `abuja-visa-decisions`, `approval-list`, `beijing-visa-decisions`, `data-study`, `decisions`, `nepal-visa-decisions`, `sri-lanka-visa-decisions`, `monthly-report`, `when-will-i-hear-abuja`, `when-will-i-hear-ankara`, `when-will-i-hear-beijing`, `when-will-i-hear-new-delhi`, plus `accuracy`, `how-to-read-irish-visa-decision-list`, `my-place` and `privacy` metadata wording.
- **Pages added:** `/ireland-visa-decision-check`, `/ireland-visa-decision-list` and `/ireland-visa-tracking-india` (`01d765e1`); `/pakistan-visa-decisions` (`b4e8b2c4`); `/visa-decisions-archive` plus 12 monthly and 37 weekly archive pages (`e68f9af4`, 50 pages total).
- **Links changed:** plain office-page links on the six office pages and homepage (`17a09370`); `/check` search box and link on `/` (`72644554`); six-office source table links on `/how-to-read-irish-visa-decision-list` (`e9b388b2`); India landing-page links (`de4aea1f`); Dublin country-page links and the old Pakistan redirect removal (`b4e8b2c4`); archive links in office, date and site navigation (`e68f9af4`); share links and alert opt-in blocks sitewide (`d8bd67dc`).
- **Copy and data presentation:** searcher-wording sections on `/`, `/dublin-visa-decisions`, `/nigeria-visa-decisions` and `/ankara-visa-decisions` (`5dbbccb7`); factual Q&A blocks and Dataset structured data (`9d0ecd81`); freshness wording (`72d754e6`); `/check` reviewed date (`61b2a964`); six-office comparison charts on `/data-study` (`d2273cd1`); mobile CSS and chart rendering changes (`23ff1c03`).
