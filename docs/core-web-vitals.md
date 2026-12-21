# Core Web Vitals: field baseline and the plan to 100% Good

Field data below is Cloudflare Web Analytics RUM for
`irishvisaupdatetracker.pages.dev`, account `aa3d5156a2c1f5099f6c1521a54d6aec`,
read from the `rumWebVitalsEventsAdaptiveGroups` dataset with `bot: 0`.
Window: **1–29 November 2026** (28 days). Element-level detail comes from the
`largestContentfulPaintElement`, `interactionToNextPaintName` and
`cumulativeLayoutShiftElement` dimensions, which are what make this actionable.

Reproduce with:

```sh
node tools/ops/cloudflare-analytics.mjs --days=28          # needs CLOUDFLARE_API_TOKEN
```

The GraphQL endpoint also accepted this machine's authenticated Wrangler
session, which is how the element-level numbers here were pulled; the script
itself still requires an API token (see step 0.4).

> **Current status (2026-12-06).** The November window below is historical.
> The 2026-12-01..12-05 field window is Good on both devices: mobile INP p95
> 160 ms and desktop 104 ms, CLS p95 0.043 / 0.058. The mobile pointer p95 is
> 200 ms, exactly on the Good boundary, so the headroom is in the interaction
> tail rather than the overall INP. A 4x-throttled Pixel 7 run of the current
> build measured 48 ms on the slowest tab or search interaction, which points
> at device speed, not a blocking handler. The field gate judges the window the
> live build owns, from the deployed `/build-info.json`, so a regression is
> measured against the code that is serving; the trailing week and the 28-day
> trend stay report-only context (section 11).

## 1. What "100% good" has to mean

Google's thresholds, applied to **both p75 and p95 of a 28-day rolling window**:

| Metric | Good | Needs improvement | Poor |
|---|---|---|---|
| LCP | ≤ 2500 ms | 2500–4000 ms | > 4000 ms |
| INP | ≤ 200 ms | 200–500 ms | > 500 ms |
| CLS | ≤ 0.1 | 0.1–0.25 | > 0.25 |

"100% good" is only meaningful with a stated denominator. Three rules keep it
honest:

1. **Per build.** Cloudflare RUM carries no build SHA, and a 28-day window can
   span several deploys. Measure from the deploy timestamp being judged.
2. **Per device.** Mobile and desktop have different p75s; a green mobile number
   hides a red desktop one.
3. **Sample floor.** Below ~50 sessions a single visitor sets the p75. Report
   `insufficient data`, not `good`.

Definition of done: for every path × device with ≥ 50 sessions since the
deploy, all three metrics are Good **at p75 and p95**, and both device
aggregates are Good at both percentiles. A missing p95 is `unknown`, which
fails the gate rather than passing it. INP is the exception only when the path
has sessions but no interaction at all: there is no INP to judge, so it is
reported as `no interactions` instead of failing.

## 2. Where the site actually stands

| Device | Sessions | LCP p75 | INP p75 | CLS p75 | FCP p75 | TTFB p75 |
|---|---|---|---|---|---|---|
| Mobile | 1,020 | 1,148 ms ✅ | 128 ms ✅ | 0.000 ✅ | 852 ms ✅ | 507 ms ✅ |
| Desktop | 250 | 1,110 ms ✅ | **304 ms ⚠️** | 0.034 ✅ | 1,228 ms ✅ | 439 ms ✅ |

By path (both devices):

| Path | Sessions | LCP p75 | INP p75 | CLS p75 |
|---|---|---|---|---|
| `/` | 1,190 | 1,120 ms | 224 ms | 0.000 |
| `/new-delhi-visa-decisions` | 30 | 1,228 ms | – | 0.002 |
| `/help` | 20 | – | – | **0.842** (desktop) |
| `/irish-visa-decisions-today` | 10 | 640 ms | – | 0.000 |
| `/dublin-visa-decisions` | 10 | 1,472 ms | – | 0.000 |

Mobile is already fully Good. The only red mark is desktop INP, and it is not
what it appears to be — see 3.2.

## 3. Root causes, from the element-level data

### 3.1 LCP is 100% render delay

Every LCP sample has `lcpInitiatorType = other`, `lcpResourceLoadDelay = 0` and
`lcpResourceLoadTime = 0`. LCP is always **text**, and it is always late
because the element does not exist until the client builds it. On mobile, 749 ms
of the 1,148 ms (65%) is element render delay.

| LCP element | Sessions | LCP p75 | Render delay |
|---|---|---|---|
| `#site-freshness-banner > ul > li` | 140 | 1,148 ms | 764 ms |
| `#tab-body > p.note` | 50 | 1,416 ms | 994 ms |
| `#home-freshness-copy` | 20 | 1,912 ms | 1,080 ms |
| `#visa-dash > div.titlerow > h1` | 10 | 3,808 ms | 3,607 ms |
| `#home-lookup-results … .home-lookup-stale > ul > li` | 10 | 3,988 ms | 3,988 ms |

All of these are built by the tracker shell string in `scripts/index.js`
(around lines 4547–4590): `#visa-dash`, the freshness banner and the tab body
are injected, not in the HTML. Whichever injected text ends up largest becomes
the LCP element, so the metric is decided by JS scheduling rather than by the
network.

`div.titlerow` is a legacy title variant still styled in `styles/index.css`; it
produced a 3.8 s LCP from a heading that stays hidden until layout settles.

### 3.2 The 304 ms desktop INP is a stale sample, not a live bug

Desktop sessions split into 120 samples above 200 ms and 130 below:

| Date | Sessions | INP p75 |
|---|---|---|
| 2026-11-12 | 40 | 8,320 ms |
| 2026-11-17 | 20 | 9,584 ms |
| 2026-11-23 | 60 | 256 ms |
| 2026-11-27 | 80 | 48 ms |

The 8,320 ms interaction is `#visa-dash > div.gn-on.gooey-nav.navpills >
button.active.navpill` (pointer): input delay 9 ms, processing 274 ms,
**presentation delay 8,280 ms**. `.gn-on` / `.gooey-nav` exist nowhere in
`HEAD` — they were removed in `ad52a17`. The sample is from an older deploy.

The honest reading: the 304 ms pointer group is old-build samples, not the
current code. On the 7 days to 1 December the device p75 is 128 ms mobile and
104 ms desktop; since the 29 November deploy it is 80 ms mobile and 56 ms
desktop. `/` desktop sits exactly on the 200 ms boundary in the 28-day window
only because the pre-29-November samples are still inside it. The 28-day
figure will keep carrying them until they age out, which is why the window
matters more than the headline number.

### 3.4 The 2 s returning-visitor task (fixed 1 December)

The interaction tail was not a paint problem. `sinceBannerHTML()` in
`scripts/index.js` built its cutoff inside the filter predicate:

```js
rows.filter(r => !r._placeholder && r.date > newDelhiDateStr(lastVisitAt))
```

`newDelhiDateStr()` rebuilds an `Intl` formatter through `partsInZone`, so a
returning visitor's Search-tab paint formatted the same timestamp once for
each of 44,000 rows. At 6x CPU that was a **2,068 ms** long task; the same
paint is **101 ms** after formatting the cutoff once. The fix also moves
`buildDatasetModel()` into the sliced preload that already walks the rows
(removing a 600 ms task from the first click that needs the model), halves the
preload slice to 1,000 rows, and defers the 2.1 MB fallback snapshot to idle.

Measured in Chromium with `Emulation.setCPUThrottlingRate` 6 and the full
`data/visa_decisions.json`, on the Search tab after History had loaded:

| Build | Search-tab long task | History chunk tasks |
|---|---|---|
| before | 2,068 ms | 184 ms / 150 ms |
| after | 101 ms | 134 ms / 128 ms |

### 3.3 CLS is a body-level reflow plus three unreserved regions

| Element | Path | Device | Sessions | CLS p75 |
|---|---|---|---|---|
| `html > body` | `/help` | desktop | 10 | **0.842** |
| `footer.sitebar-footer` | `/` | desktop | 10 | 0.427 |
| `#visa-dash > … > div.tracker-grid` | `/` | mobile | 10 | 0.262 |
| `#tab-body` | `/` | mobile | 20 | 0.225 |
| `#home-lookup-results` | `/` | mobile | 10 | 0.129 |

`html > body` at 0.842 is what a document-wide reflow looks like. Two causes were
fixed: there was no `scrollbar-gutter` rule anywhere in `styles/`, and the body
font swapped in after first paint because `/help` was not in the build's inline
stylesheet list and therefore preloaded none of its faces. `#tab-body` also had
no reserved height (`styles/index.css` set width only), so the first tab render
pushed everything below it. See section 7.

## 4. The plan

### Phase 0 — Make the measurement trustworthy (half a day)

**0.1 Window per deploy.** Record the deploy timestamp of the build being
judged and filter `datetime_geq` to it. Never quote a 28-day aggregate that
spans a refactor.

**0.2 Enforce the sample floor.** Add `MIN_SESSIONS = 50`; below it the report
prints `insufficient data` at every percentile. Today only `/` and the device
aggregates clear it, so no per-URL claim is currently supportable for the other
140 pages.

**0.3 Extend the reader.** Add `--since=`, `--by=path|element|interaction` and
`--json` output to `tools/ops/cloudflare-analytics.mjs`, reusing `buildReport`.
Emit `perf/field-<date>.json` so runs are diffable like `perf/BASELINE.md`.

**0.4 Schedule it.** Add `.github/workflows/perf-field.yml` (weekly, plus
`workflow_dispatch`) running the reader and failing the job when any gated
path × device breaks a threshold. Needs `CLOUDFLARE_API_TOKEN` (Account
Analytics: Read) and `CLOUDFLARE_ACCOUNT_ID` (a repository variable; the
workflow falls back to a secret) — neither is configured today, which is why
`perf-field.yml` reports the gap and skips.

**0.5 Instrument interaction targets.** `#home-search` and `#landing-q` must be
identified in the data after the next deploy, so the INP work below can be
verified rather than assumed.

### Phase 1 — CLS to zero (highest certainty, lowest risk)

**1.1** `html { scrollbar-gutter: stable; }` — removes the document-height
scrollbar reflow that produced the 0.842 `html > body` shift on desktop.

**1.2** Reserve `#tab-body` at each breakpoint (`min-height` equal to the
tallest default tab) instead of relying on injected content, or render the
default tab in the HTML and let later tabs swap inside that box.

**1.3** Reserve `#home-lookup-results` (0.129) with a `min-height` matching the
empty state, so the first result cannot push the page.

**1.4** Stop `footer.sitebar-footer` from growing after load (0.427) — check
for anything appended into the footer by `site-chrome.js` / `freshness.js` and
render it statically.

**1.5** Add `/help`, one office page and one decision page to the
`lighthouserc.cjs` URL list, and tighten CLS to `0.02` for the static templates
(the current 0.1 budget would pass the 0.842 shift).

### Phase 2 — LCP: remove the render delay (2–3 days)

**2.1** Render the freshness banner list and `#home-freshness-copy` at build
time into `index.html` instead of building them in the `scripts/index.js` shell.
They are the LCP element in 160 sessions; static text removes 700–1,100 ms of
render delay and cannot regress the metric.

**2.2** Delete the legacy `div.titlerow` heading path from `styles/index.css`
and `scripts/index.js`. One heading variant that only appears after layout is a
guaranteed 3.8 s LCP tail.

**2.3** Render the stale-data warning (`.home-lookup-stale`) statically. Its
worst sample is a 3,988 ms LCP with 3,988 ms of render delay — the element did
not exist until the lookup code decided to show it.

**2.4** Only after 2.1–2.3, preload the heading face if the remaining render
delay is still font-bound. `styles/index.css` declares two `@font-face` rules
and `index.html` preloads nothing, but adding a preload before removing the
injection would optimise the wrong 200 ms.

**2.5** Guard the HTML budget while doing this. `index.html` is already 235 KB
and `styles/index.css` 190 KB raw / 31 KB gzipped; inline only what is
above the fold.

### Phase 3 — INP headroom (1–2 days)

**3.1** `#home-search` (256 ms; 160 ms processing on a keystroke): debounce the
index query (~120 ms) and yield between chunks (`scheduler.yield()` with a
`setTimeout` fallback) instead of filtering the whole index in one task.

**3.2** `#landing-q` (536 ms; 527 ms presentation) and
`#tab-body` re-renders: update only the changed nodes on input, and put
`content-visibility: auto` on inactive tab panels so a keystroke cannot force a
full-tab paint.

**3.3** `header .sitebar-mobile > summary` (344 ms; 274 ms presentation):
animate `transform`/`opacity` only; no filter, no layout animation on the menu
panel.

**3.4** Do **not** chase the 8,320 ms `navpill` sample. That code is gone. If
desktop INP is still above 200 ms after a clean 7-day window, the data will name
the interaction to fix.

### Phase 4 — Keep it green

**4.1** Weekly field job from 0.4 posts a summary row to `perf/BASELINE.md`
alongside the existing lab baseline.

**4.2** A regression budget is cheap only if it fails on a real change: keep
lab budgets (LCP 2,500 ms, CLS 0.1 → 0.02 static, TBT 300 ms) and add the
field gate from 0.4. INP cannot be measured in lab; TBT is the proxy.

**4.3** Any future client-rendered shell must ship an above-the-fold static
equivalent. That is the rule that keeps LCP out of render-delay territory.

## 5. Acceptance and verification

After each phase deploys, wait 7 days, then:

```sh
node tools/ops/cloudflare-analytics.mjs --since=<deploy-date> --by=path --json
npm run lighthouse
npm test
```

A phase passes when:

- every path × device with ≥ 50 sessions since the deploy has LCP ≤ 2,500 ms,
  INP ≤ 200 ms, CLS ≤ 0.1;
- the mobile and desktop aggregates are Good on all three;
- `lhci` holds ≥ 0.90 performance and CLS ≤ 0.02 on static templates;
- no path that was Good before the change is now Needs improvement or Poor.

Expected order of results: CLS goes to 0 on `/` and `/help` almost immediately
(Phase 1). LCP drops from ~1.1 s toward ~400–700 ms on mobile as the injected
text becomes static (Phase 2). Desktop INP needs a clean window before it can
be called either way, and the search work in Phase 3 provides the headroom for
low-end devices.

## 6. What is not in scope

- No new third-party RUM script: Cloudflare's beacon is already in the CSP
  (`static.cloudflareinsights.com`), and the privacy page promises no cookies or
  profiles.
- No "100% of the 141 deployed HTML pages" claim. Only `/` has enough traffic
  for a p75; the rest is covered by lab budgets, and the report should say so.
- No change to the service worker or caching policy. TTFB is 507 ms mobile and
  439 ms desktop — it is not the bottleneck, and asset caching is already
  immutable with hashed URLs.

## 7. Implementation status (29 November 2026)

| Item | Status | What changed |
|---|---|---|
| 0.1 Window per deploy | done | `--since=YYYY-MM-DD` and `--until=YYYY-MM-DD` on `tools/ops/cloudflare-analytics.mjs`; the report states the window it used. |
| 0.2 Sample floor | done | `MIN_SESSIONS = 50`; rows below it print `insufficient data (n<50)` and are excluded from the gate. |
| 0.3 Extend the reader | done | `--by=path,element,interaction,device`, `--gate`, `--markdown`, and `--write-field` which writes `perf/field-<until>.json`. `buildReport` keeps its old four-argument signature. |
| 0.4 Schedule it | done | `.github/workflows/perf-field.yml`: Monday 06:17 UTC plus `workflow_dispatch`, p75/p95/p99 tables in the run summary, snapshot artifact, non-zero exit on a regression at p75 or p95. Skips with an explicit note when the two secrets are absent. |
| 0.5 Instrument interaction targets | no code needed | The RUM dataset already names the interaction by element; `--by=interaction` now prints it. `#home-search` and `#landing-q` are the ids that appear there. |
| 1.1 Scrollbar gutter | done | `html { scrollbar-gutter: stable }` in `styles/blueprint.css`. |
| 1.2 Reserve `#tab-body` | done | `min-height: 320px` (360px below 760px) so the first tab render no longer pushes the page. |
| 1.3 Reserve `#home-lookup-results` | done | A `?q=` deep link now creates the panel with `is-active` in the same `innerHTML` write, and the panel gets `contain: layout style`. |
| 1.4 Stop the footer moving | done differently | Nothing appends to `footer.sitebar-footer`; it moves because content above it reflows. The measurable cause of the `html > body` shift was `/help` swapping its body font after first paint, so `/help` joined `INLINE_STYLE_PAGES` and content pages preload `/fonts/ibm-plex-sans-var.woff2` alongside the display and mono faces. |
| 1.5 Wider Lighthouse set | done | `/help`, `/dublin-visa-decisions` and `/irish-visa-decisions-today` added; `assertMatrix` holds content pages to CLS 0.02 and the hydrated homepage to 0.1. |
| 2.1 Static freshness banner | done | `injectStaticFreshness()` renders the same markup the shell builds into `index.html` between the `static-freshness` markers. It is empty when no office is behind schedule, which is the case for the 27 November data; `tests/static-freshness.test.mjs` pins the rendered sentence for overdue, error and stale offices. |
| 2.2 Remove `div.titlerow` | done | Dead CSS removed. No script in `HEAD` emitted that class, so the 3.8 s sample was an older build. |
| 2.3 Static stale warning | done | The in-results warning is now one line naming the affected offices and linking to `/status`, instead of repeating the header banner's full list. That also removes the duplicate warning seen in the user review. |
| 2.4 Preload the heading face | skipped | Its precondition — a remaining font-bound render delay — is not met: LCP is late because the element does not exist yet, not because the font arrives late. `tests/font-loading.test.mjs` also encodes the deliberate decision that the homepage preloads no font, and adding one would have competed with the stylesheet. |
| 2.5 Guard the HTML budget | done | `resource-summary:document:size` <= 320 KB. `index.html` was 235 KB before the static banner. |
| 3.1 Search index query | done | The fallback scan runs in 4,000-row slices and yields with `scheduler.yield()` (timeout fallback) between them; the 150 ms debounce stays. |
| 3.2 `#landing-q` / `#tab-body` repaint | partial | There are no persistent inactive tab panels to give `content-visibility` to — each tab replaces the single `#tab-body`. Implemented instead: `paintSearchFormat` no longer rewrites text, `data-format-state` and `aria-invalid` when they have not changed, and the results panel is layout/style contained. |
| 3.3 Menu presentation delay | done | `contain: layout paint style` on `.sitebar-more-panel`, so opening the sheet cannot invalidate the rest of the header. |
| 3.4 Do not chase `navpill` | done | No code; the interaction is recorded here as stale (`ad52a17` removed it) so it is not re-opened. |
| 3.5 Returning-visitor filter | done | `sinceBannerHTML()` formatted `lastVisitAt` inside the `rows.filter()` predicate, rebuilding an Intl formatter for all 44k rows on the Search tab (2,068 ms at 6x CPU; 101 ms after hoisting it). `buildDatasetModel()` is now filled during the sliced preload instead of on the first click, slices are 1,000 rows, and the 2.1 MB snapshot waits for idle. |
| 4.1 Weekly field row | done | `--markdown` prints `perf/BASELINE.md`-shaped rows per device; the workflow writes them to the run summary and uploads the JSON snapshot. It does not commit to the repository. |
| 4.2 Regression budget | done | Lab budgets plus the document budget plus the weekly field gate. INP stays a field-only metric with TBT as its lab proxy. |
| 4.3 Static-first rule | done | Recorded in `CLAUDE.md` under Performance, with `injectStaticFreshness` as the pattern. |

### What this does not establish

No browser, Lighthouse or field run was made after these changes. The CLS and
LCP effects are reasoned from the element paths and confirmed only as far as
build output and unit tests allow: `/help` now inlines its stylesheets and
preloads the body face, `#tab-body` reserves height, the banner markup is
deterministic. Confirm with a clean window after the next deploy:

```sh
npm run lighthouse
node tools/ops/cloudflare-analytics.mjs --since=<deploy date> --by=all --gate --write-field
npm test
```

## 8. 29 November–1 December tail pull and the 1 December fixes

The weekly p75 gate was green, but the dashboard's "needs improvement" and
"poor" entries were real: they were the p90–p99 tail. The RUM dataset exposes
P50/P75/P90/P95/P99, so the window was re-pulled with those quantiles. Window:
**29 November 2026 00:00 UTC to 1 December 2026 00:00 UTC**, human traffic
(`bot: 0`).

| Device | Samples | LCP p75 / p95 / p99 | INP p75 / p95 / p99 | CLS p75 / p95 / p99 |
|---|---:|---|---|---|
| Mobile | 506 | 944 / 1,952 / 4,343 ms | 80 / 304 / 1,256 ms | 0.000 / 0.131 / 0.229 |
| Desktop | 200 | 700 / 1,456 / 3,196 ms | 56 / 200 / 1,624 ms | 0.004 / 0.192 / 0.747 |

LCP p95 is Good on both devices; the Poor band is p99. INP p95 is the real
Needs-improvement bucket on mobile (304 ms) and sits exactly on the 200 ms
boundary on desktop. CLS p95 is Needs improvement on both devices.

Named element/interaction buckets in that window:

- LCP `#site-freshness-banner > ul.site-freshness-list > li`: mobile 50
  samples, p75 1,144 ms, p95 1,952 ms; desktop 14 samples, p95 2,548 ms.
- LCP `#visa-dash > div.page-title-block > h1`: desktop 27 samples, p75
  1,136 ms, p95 3,196 ms.
- LCP homepage hero `h1`: mobile 39 samples, p75 1,161 ms, p95 2,636 ms.
- LCP `#tab-body > p.note`: mobile 40 samples, p75 1,416 ms, p95 1,652 ms.
- INP: mobile pointer p95 304 ms, mobile keyboard p95 432 ms, desktop pointer
  p95 296 ms.
- CLS `section.office-directory`: desktop 4 samples, p95 0.747.
- CLS `section.latest-official`: desktop 8 samples, p95 0.716.
- CLS `#tab-body`: mobile 11 samples, p95 0.229; desktop 15 samples, p95 0.103.
- CLS `#office-coverage` on `/status`: desktop 4 samples, p95 0.192.

### What changed on 1 December

1. The freshness `<details>` no longer opens by default, in the hydrated banner
   or the build-time copy. Its list text was the largest late-painted element
   on desktop. The summary still names the number of late offices and opens on
   tap.
2. `paintTabBody()` no longer injects "Loading this section…" text. A non-search
   deep link paints an empty, `aria-busy` skeleton instead, so the placeholder
   cannot become the LCP element.
3. `setTracker()` yields with the existing `afterNextPaint()` helper before it
   rebuilds the tracker shell. The landing search's Enter interaction and the
   tracker-card clicks get a paint before the expensive render.
4. `renderLandingPage()` removes the long static article only when the reader is
   at the top and `.office-directory` is below the viewport. A reader already
   scrolled into the article keeps the real content; the live sections are
   inserted when they return to the top. This removes the collapse that moved
   `office-directory` and `latest-official` by 0.7 of a viewport.
5. Non-search tracker deep links now wait for the lazy tab chunk before inserting
   `#tab-body`, so the first paint is the final table height rather than a 360 px
   skeleton growing to 1,717 px.
6. `/status` reserves the final KPI height (133 px desktop, 232 px mobile), so
   `#office-coverage` does not move when the manifest replaces its loading line.

### Verified locally

- `npm run build` passes.
- `npm run lighthouse` passes all six URLs and all three runs each; the previous
  `new-delhi-visa-decisions.html` CLS 0.02092 failure cleared after a clean
  rebuild.
- Focused tests (`render-consistency`, `csp-inline-style`, `static-freshness`,
  `search-conversion`): 10/10 pass.
- Delayed-hydration probes: the scrolled homepage keeps `[data-landing-static]`
  and does not insert cards; the top-of-page load still inserts all three cards
  and fills the New Delhi count; a delayed `index-tabs.js` history deep link
  paints at 1,717 px with CLS 0.0076 and no page errors.
- Full Node suite: 213/214 with only the pre-existing
  `tests/status-coverage.test.mjs` Beijing last-success label failure. (A full
  suite run can also leave generated-file tests such as `csp-inline-style` and
  `render-consistency` failing because those tests write shared build outputs;
  rerunning `npm run build` restores them.)

### What is still not established

No deploy has been made, so the field numbers above still describe the 29
November build. The 0.7 CLS source and the 1.2 s landing-keyboard INP are fixed
in source and lab-checked, but only a deploy followed by a clean 7-day window can
show the field change. p99 outliers (old devices, very slow networks) can remain
Poor even when p75 and p95 are Good; "Good only" is an official p75 statement,
not a promise that every individual pageview is in the Good band.

## 9. p95 gate and the remaining tail work (1 December)

The weekly gate now reads **p75 and p95** for LCP, INP and CLS. It gates every
device aggregate and every path × device row, and a missing tail quantile is
`unknown`, which fails. `--gate` fetches the path breakdown even when `--by`
does not ask for it, so the gate cannot silently skip per-route data. The report
prints p75/p95/p99 tables by device, path, LCP element and INP target.

### TTFB / homepage cache path

`_routes.json` now excludes `/`, `/index.html` and the static directories
(`/styles/*`, `/scripts/*`, `/fonts/*`, `/assets/*`, `/data/*` and the root
assets) from the catch-all Pages Function. The homepage is served by the static
assets layer, which applies the existing `_headers` policy: browser
revalidation plus `CDN-Cache-Control: public, s-maxage=60,
stale-while-revalidate=300`. Dynamic pages (`/reports/*`, office pages,
`/search-coverage`, APIs) still reach the Function for Markdown negotiation and
redirects. `tools/build/deploy-pages.mjs` copies `_routes.json` into `.pages-dist`;
`tests/routes-policy.test.mjs` pins the exclusions. The scheduled field gate now
uses a **7-day** window, so it judges the deployed build rather than a 28-day
mix of old and new samples.

Tradeoff: the static homepage no longer runs the router's host-based redirect
from `irishvisaupdatetracker.pages.dev` to a custom domain, and it no longer
does `Accept: text/markdown` negotiation. Those behaviours stay on every
dynamic page. If the old-host homepage redirect is still required, configure it
as a zone-level Cloudflare Redirect Rule rather than putting `/` back on the
Function; otherwise the TTFB win is given back on the busiest URL.

### INP tail

- `persistSnapshot()` no longer starts during initial load. Its gzip/base64
  compression of the ~2.1 MB history waits for the first interaction plus a
  2.5 s quiet period, or a 15 s fallback for readers who never interact. It
  still runs in an idle callback with a bounded timeout.
- The scroll-to-top handler coalesces events into one `requestAnimationFrame`
  and only toggles the class when the visible state changes.
- Search results paint the first 20 rows synchronously and append the rest in
  animation frames. A new search or Load more invalidates the previous batch
  sequence, so a late frame cannot append into a stale table.

### CSS audit

The homepage still inlines its critical CSS. Lighthouse reported 27,153 unused
bytes (71.2% of the CSS it attributed), mostly `@font-face` declarations and
hidden tab/panel states. Those rules are not safe to move wholesale: they are
interleaved with above-the-fold selectors and mobile media blocks, and a second
stylesheet would add a round trip. No CSS split was shipped. CLS was left
unchanged (metric fallbacks and `scrollbar-gutter` stay).

The inline-vs-external A/B was run on the built homepage: five mobile Lighthouse
runs per arm, the exact same CSS bytes, one render-blocking external file in the
variant. Median LCP fell from 2,086.7 ms to 1,951.8 ms (-6.5%), but median TBT
rose from 74.0 ms to 215.6 ms and the performance score fell from 0.97 to 0.94.
CLS was unchanged at 0.0047. Because the active problem is the INP/TBT tail, the
external arm was not shipped; the result is recorded in `perf/BASELINE.md`.

### Verification for the next deploy

Judge the deploy on a clean **7-day** p75/p95 window, not the 28-day mixed view:

```sh
node tools/ops/cloudflare-analytics.mjs --since=<deploy-date> --by=all --gate --write-field --markdown
```

`perf-field.yml` finds that date itself: it reads the deployed
`/build-info.json` marker and gates the window that starts at the live build
(`--deploy-window --gate`, section 11). A build younger than the two-day Web
Analytics lag has no final rows and is reported as unmeasured, not failed.

The 29 Nov–1 Dec baseline above is the comparison. No deploy, field re-pull or
CSS A/B has been run from this change set.

## 10. p95 tail investigation (3 December)

### What the 30-day field window showed

Window 3 November–3 December 2026, bots excluded.

| Device | Samples | LCP p75 / p95 / p99 | INP p75 / p95 / p99 | CLS p75 / p95 / p99 |
| --- | --- | --- | --- | --- |
| Mobile | 2,550 | 1,060 / 2,264 / 4,344 ms | 120 / 224 / 536 ms | 0 / 0.165 / 0.225 |
| Desktop | 590 | 780 / 1,912 / 3,988 ms | 88 / **8,320** / 9,584 ms | 0.034 / 0.427 / 0.842 |

The desktop INP tail is not the current build. Every 8-second desktop sample
came from the removed `.gn-on.gooey-nav.navpills > button.active.navpill`
control on an older deployment; the current source has no `.gn-on` or
`.gooey-nav`, and the active-navpill click already returns early. On 2 December
the desktop build measured LCP p95 1,044 ms, INP p95 8 ms and CLS p95 0.058
(n=80), and 1 December measured 496 / 8 / 0 (n=50). The 30-day tail will age out
as those old sessions leave the window; there is no current desktop INP work to
do.

The mobile tail was current and split three ways:

- `/status` mobile p95 LCP 5,460 ms over 11 sessions, with TTFB about 4.95 s.
  The homepage itself measured 1,968 ms p95 on the same day. This is a
  low-volume static document served through the catch-all Function; it is a
  host/edge latency outlier, not a page or element fix. The audit follow-up
  below gives `/status` the same 60 s edge copy as the homepage, while the
  browser still revalidates and `Vary: Accept` keeps Markdown separate.
- Direct tracker loads painted the final `p.page-meta` at 4.3 s (3.9 s render
  delay), and the late freshness `<li>` reached 11.7 s p95.
- CLS at `#visa-dash` 0.165, `latest-official` 0.273, `office-directory` 0.742
  and the desktop footer 0.95.

Current-build INP attribution was `#landing-q` pointer 544 ms (3 sessions) and
`#home-search` keyboard 592 ms (1 session); the old 1.2 s keyboard tail came
from `#landing-q` on 29 November, before the `afterNextPaint()` yield.

### What changed

1. **Homepage fonts no longer swap after first paint.** `inlineIndexStyles()`
   rewrites the inlined homepage copy to `font-display: optional`; the external
   bundle and every content page keep `swap`, and the existing no-homepage-
   preload guard is unchanged. A late font swap in a throttled mobile run
   produced 0.104 of the 0.111 CLS; blocking every font URL left 0.006. With
   `optional` the same run is 0.006, and no preload is added (the 1 December A/B
   remains the reason). Cold first visits may render the metric-matched fallback
   and use the webfont after it is cached; that is the deliberate trade for a
   stable first paint.
2. **Entering a tracker scrolls before it swaps documents.** `setTracker()` moves
   the viewport to the top while the long landing document is still intact.
   Submitting the search from the office directory used to collapse the page
   under the reader: that scenario measured 0.989 CLS; it is now 0.
3. **The landing freshness line reserves its settled height.** The line starts
   as one line and settles on three at 390 px, growing the cover by 56 px after
   first paint. The mobile rule now reserves `4.5em` (3 lines), so the top-of-
   page CLS is 0 rather than 0.006.
4. **The overview meta and tracker-card meta reserve their loaded heights.** The
   overview line grows from one line to two and the Stamp 1G card meta wraps to
   two or three; each growth moved `latest-official` by 18 px while the reader
   was scrolled there. `#landing-overview-meta` reserves 3 lines and
   `.tracker-meta` reserves 3 lines on mobile. The scrolled-homepage lab CLS at
   390 px fell from 0.059 to 0.
5. **The tracker shell paints the freshness banner and search form instead of
   inserting them.** The first paint now includes the breadcrumb, the served
   static page-meta count, a 55 px banner row with “Checking office report
   freshness…”, the tab bar and, on the search tab, the lookup form. The preview
   then fills the lower New Delhi rows and page-meta in place rather than
   creating a new LCP-sized block. The banner becomes “All six office reports
   current.” or the warning summary in place. Previously it was hidden until the
   office manifest resolved, then pushed the tab bar and `#tab-body` down 71 px
   (0.044 CLS); a 3 s-delayed preview made the form copy a 3.4 s LCP. Direct
   tracker CLS is now 0 and its slow-preview LCP is the static summary at
   1.46 s.

### Verified locally

- `npm run build` passes; 266/266 Node tests pass; `npm run lint:css` and
  `node tools/qa/check-js-syntax.mjs` pass.
- `npm run lighthouse` passes all six URLs and all three runs. Homepage LCP
  median 1,006 ms, CLS 0, TBT 281 ms; content pages CLS 0–0.014.
- Throttled Playwright probe (390×844, 6× CPU, 2.4 Mbps): homepage top CLS 0,
  scrolled-to-latest CLS 0, early submit from the directory CLS 0.0198 before
  the card/meta reservations and 0 after; direct tracker CLS 0.
- At 320 and 360 px the same probe gives tracker CLS 0 and scrolled homepage
  CLS 0 after the two narrow cards reserve their settled heights; the 320 px
  warning banner is 73 px and reserves that height before the manifest
  resolves.

### Still not established

Nothing was deployed. The field numbers above still describe the old build; a
deploy followed by a clean 7-day window is the only way to see the p95 change.
`/status` now gets the same 60 s edge copy as the homepage (the browser still
revalidates and `Vary: Accept` separates Markdown), but the 5,460 ms p95 was
11 sessions and its field movement is unverified. The current-build search-input
INP samples (544/592 ms) are few and below the 200 ms p95 target once
aggregated; they were not reworked without a reproducible long task.

### Audit follow-up (3 December)

- The tracker banner is now a real three-state status row: checking, all six
  current (neutral, not the reserved decision green), or “Office report
  freshness is unavailable” when the manifest/freshness request fails. A failed
  manifest previously resolved as an empty map and falsely rendered “All six
  office reports current.”
- The 55 px banner is painted with the shell and replaced in place, never
  injected later.
- The shell’s `page.meta` now carries the served static New Delhi count and the
  final line repeats it; a 3 s-delayed preview run keeps the early static
  summary as LCP instead of waiting for the preview.
- The page-meta reservation is scoped to `.visa-page-title`; Stamp 1G and
  permits keep their natural short meta line.
- `landingCanSwap()` now checks `.latest-official`, the first section after
  `main`, not the farther `.office-directory`.
- `.tracker-meta` reserves 4.5em (three lines at the 12 px mobile floor). At
  320–360 px the Stamp 1G and permits cards now reserve their settled heights
  too, so the scrolled-homepage run is 0 there as well as at 390 px.
- The shell and search form paint before `loadPreview()` resolves; the search
  tab shows “Loading the latest New Delhi decisions…” and the preview replaces
  it with the filled table and page-meta. A 3 s-delayed preview keeps the static
  summary as LCP at 1.46 s instead of a late form copy at 3.4 s; a value typed
  while the request is in flight is preserved across the repaint.
- `loadPreview()` no longer overwrites a completed full history: both loaders
  write `cache`, so the slower preview now returns the authoritative full rows.
  With `search_preview.json` delayed 3 s, History renders all 34 daily-summary
  rows instead of the ten-row preview (the regression that made the page claim
  no decisions were recorded).
- The 320 px warning banner reserves 73 px, matching its two-line settled
  height, so an office manifest that resolves after first paint cannot move the
  tabs.
- `/status` now shares a 60 s edge copy through the same `fetchDocument` path as
  the homepage; the browser still revalidates. The cache-policy test covers the
  headers.
- The new build-output font test makes the homepage `optional` behavior
  fail-safe; the Node suite is 266/266.
- The banner now treats the freshness model's `attention` flag as an issue and
  requires a computed status for every one of the six offices. A partial or
  unknown freshness payload now says freshness is unavailable instead of
  “All six office reports current”; the build-time static banner and the
  hydrated banner use the same rule, with copy for an attention-only office.
- History and Saved no longer wait for the search preview once the full data
  is loaded. A slow preview used to hold a complete history table behind a
  request it did not need; Search still waits for its ten-row preview.
- If the full-history request itself fails, History and Saved wait for a
  successful preview, label it “Full history could not be loaded. Showing the
  latest preview.” and offer a reload. If both fail they say “No decisions
  could be loaded.”, never “No decisions recorded yet.” The empty state in the
  All decisions view follows the same flag.
- The banner count says “flagged” rather than “late”, so an attention-only
  office is not described as late when its body says it needs attention. The
  landing freshness line uses the same word for a mixed or attention-only set,
  instead of calling every non-overdue issue “stale”.
- A tab switch now loads the full 2.3 MB history only for History and Saved;
  Guides and Alerts paint immediately (probe: 67 ms while the history request
  was held for 3 s). This removes the 3.5 s Guides delay the final audit found
  and keeps the same rows contract on every tab.
- Clicking History or Saved after a failed full load now waits for the preview
  and repaints it with the failure notice, instead of leaving a permanent
  “could not load” header. The daily and All decisions empty states use the
  same “No decisions could be loaded.” copy.

## 11. Request and byte reductions (3 December, second pass)

A second pass looked for work every page repeats rather than for a metric
regression.

### What changed

1. **Content pages load one shared script instead of four.**
   `freshness.js`, `error-reporting.js`, `time-mode.js` and `site-chrome.js`
   appeared, in the same order, on almost every page. They are independent
   IIFEs, so `bundleContentPageScripts()` in `tools/build/deploy-pages.mjs` writes one
   minified `/scripts/site-bundle.js` (16.0 KiB) and replaces the four tags on
   the 169 non-home pages. The bundle is version-addressed and immutable, so a
   visitor pays for it once per build and repeat visits hit the HTTP cache. A
   per-page bundle was rejected: it would defeat cross-page caching.
   Page-specific scripts (`public-channel.js`, `bulk.js`, the monthly report,
   status and processing-time scripts) stay separate.
2. **The unused Inter preload is gone from content pages.** The Blueprint pages
   set `--sc-sans` to IBM Plex Sans; no element on an inlined page resolves to
   Inter (checked across office, report, help, about, contact, legal, daily and
   today pages). The preload was fetching 47.1 KiB that nothing rendered, on
   top of the three faces the cover does use. Preloads are now Chakra Petch 600,
   IBM Plex Mono 400 and IBM Plex Sans (60.1 KiB, down from 115.6 KiB).
3. **The fonts are subset to the characters the site prints.**
   `tools/build/subset-fonts.mjs` (`npm run fonts:subset`) reads the repository text,
   keeps ASCII, Latin-1 and every character found in the HTML, data, scripts
   and styles, then rebuilds the six fonts with `pyftsubset`. Total face bytes
   for a content page fall from 134.9 KiB to 80.5 KiB. Latin-1 is always kept,
   so names and place names do not fall back. A test
   (`tests/font-subset.test.mjs`) fails if new copy uses a character the
   committed subset does not keep, which is the only way this can rot.
4. **Images decode off the main thread.** `addAsyncImageDecoding()` adds
   `decoding="async"` to the 170 pages that carry an image. Every in-page image
   is an SVG icon (width and height were already set), so WebP/AVIF and
   `srcset` do not apply; the generated Open Graph cards stay PNG because social
   consumers do not reliably accept WebP and no page loads them.
5. **The service worker still stores nothing, and that is verified.**
   `tools/qa/smoke-deploy.mjs` now proves both halves of the design: `/about`
   references the versioned shared bundle, the bundle serves, and its response
   carries `max-age=31536000, immutable`. The existing check that `sw.js` has no
   fetch handler and no Cache Storage stays. Caching assets in the worker would
   re-introduce the stale-deploy problem the current design avoids.

### What was deliberately not done

- **Cloudflare Insights stays in the CSP.** The beacon is not unused: Cloudflare
  Pages injects `static.cloudflareinsights.com/beacon.min.js` and the page POSTs
  to `cloudflareinsights.com/cdn-cgi/rum` (verified in the browser on the live
  origin). That RUM feed is the source for `tools/ops/cloudflare-analytics.mjs` and
  the `perf-field` gate. Removing the two CSP entries would block it and leave
  the weekly field check with no data, which is what the 3 December fix
  (`#48`, `#49`) restored.
- **The export libraries were already lazy.** `xlsx`, `jspdf` and
  `jspdf-autotable` are not in `index-bundle.js`; `LazyLoader` fetches them from
  the CDN only when the reader clicks Excel or PDF export. Likewise
  `index-tabs.js` (97 KiB) is requested by `index.js` on the first tab that
  needs it, not on first load. The homepage bundle therefore contains only the
  app code it must.
- **Brotli was already on.** Re-checked against the deployed origin: HTML, CSS
  and JS answer with `Content-Encoding: br`.

### Verification

- `npm run build` emits the bundle and the three-font preload set; 169 pages
  reference `site-bundle.js`, none reference the four individual scripts.
- 292/292 Node tests pass (`node --test tests/*.test.mjs`), including the new
  font-subset test.
- `node tools/qa/check-chrome-layout.mjs --base http://127.0.0.1:4174` passes
  59 pages x 7 widths; `npm run lint:css` and `check-js-syntax.mjs` pass.
- Browser checks on the built tree: theme bootstrap, the cover wrapper, the
  freshness line and time formatting all still run from the bundle; no console
  errors other than the API 404s the static preview server does not serve.

## The History tab's 2.4 MB payload (4 December 2026)

History and Saved are the only views that need the full New Delhi record, and
they fetched it as `data/visa_decisions.json`: 2.4 MB of
`[date, application number, decision]` rows, 198 KB compressed on the live
origin. On the throttled mobile profile (1.6 Mbps, 150 ms RTT, 4x CPU) the
request did not start until 1.4 s — the tab cannot mount before the bundle has
executed — and the table's first rows appeared at 4.4 s.

`data/visa_compact.json` carries the same rows columnar: one date list, and per
date a string of application numbers delta encoded against the previous number
(the file is ascending within every day, so the deltas are small) each suffixed
`A` or `R`, with notice rows kept verbatim. `scripts/visa-compact.js` decodes it
back into the identical row array, so no render path changed, and starts the
request itself when the URL already names History or Saved. The published
dataset keeps its documented shape for the open-data page, the JSON-LD dataset
entries and the Functions that read it server-side.

Measured on the built tree, same profile, same machine, compact file hidden for
the before run:

| View | First rows, before | First rows, after | Transfer |
|---|---|---|---|
| History, Daily summary | 3,167 ms | 2,098 ms | 175 KB → 67 KB |
| History, All decisions | 2,993 ms | 2,332 ms | 175 KB → 67 KB |

Against the deployed origin on the same profile: production before this change
put the first rows at 4,068 ms (Daily summary) and 3,975 ms (All decisions) with
198 KB transferred, and the PR preview served 73 KB and put them at 2,310 ms and
2,200 ms.

The payload is 238 KB raw (67 KB gzipped) against 2.4 MB (160 KB gzipped), so
the `JSON.parse` of 2.4 MB became a `JSON.parse` of 238 KB plus a decode loop.
`/visa-processing-times` counted the same file only to sum it per day and now
reads the compact build too, replacing its 2.4 MB download with the same 238 KB.
A failure to load or validate the compact payload falls back to the full file,
so the tab cannot end up with less data than before.

What is left in that tab is no longer the file: the remaining ~0.7 s after the
rows arrive is classify and model building for 45,000 rows, and ~0.5 s before
that is main-thread bundle execution. A counts-only first paint would remove
the former; the render paths (drill-down, Saved, All decisions) all read row
objects, so that is a larger change than this one and was not attempted.

## The inlined stylesheet blocked the document (4 December 2026)

`index.html` and `visa.html` inlined the tracker's complete stylesheet: 222 KiB
raw, which is 42.8 KB of the gzipped document. Most of those rules style
surfaces no static shell renders - results tables, history rows, saved
applications, alerts, the tools tab - and they still had to arrive before
anything painted.

`tools/build/css-split.mjs` splits the sheet at build time. A rule stays inline when
it matches an element of the served shell, including a state variant of one the
scripts later mark (`.navpill.active` on a `.navpill` that is already in the
shell), plus every `:root`, `@font-face` and `@keyframes` block. The rest is
written to `/styles/index-extras-<hash>.css`, named from `data-late-css` on
`<html>` and requested by `scripts/index-loader.js` after the load event, so it
never blocks the first paint. A rule that is dropped or duplicated fails the
build: the split reparses both parts and compares the rule set.

| Profile: 412x900, 1.6 Mbps, 150 ms RTT, 4x CPU | Before | After |
|---|---|---|
| `/` first contentful paint | 1,060 ms | 952 ms |
| `/` largest contentful paint | 1,060 ms | 952 ms |
| `/visa` first contentful paint | 828 ms | 708 ms |
| `/visa` largest contentful paint | 944 ms | 840 ms |
| Document transfer, gzipped `/` | 42.8 KB | 24.3 KB |
| Document transfer, gzipped `/visa` | 41.0 KB | 22.5 KB |

The static shell does not change. With JavaScript disabled the built `/visa`
renders a byte-identical screenshot to the previous build, and the
script-rendered selected tab computes the same weight, colour and background
before the deferred sheet arrives - which is why state variants of served
elements stay inline instead of joining the deferred half.

## The 5 December gate failure is a retired build (5 December 2026)

The weekly field gate run 47547199013 (5 December, 17:19 UTC) failed, and the
token and dataset behind it are healthy: `CLOUDFLARE_API_TOKEN` is set on the
repository and in the working copy's `.dev.vars`, and the same run reads
4,197 pageviews for the week. The failing pair is real data, not an
authorisation problem.

| Window | Samples | LCP p75 / p95 | INP p75 / p95 | CLS p75 / p95 | Gate |
|---|---|---|---|---|---|
| 7 days (28 Nov-5 Dec), mobile | 2,480 | 828 / 1,888 ms | 96 / 192 ms | 0 / 0.043 | good |
| 7 days, desktop | 488 | 568 / 1,456 ms | 56 / 120 ms | 0.001 / 0.089 | good |
| 7 days, `/` desktop | 320 | 580 / 1,456 ms | 56 / 136 ms | 0 / **0.151** | **fail** |
| Since 3 Dec, mobile | 683 | 628 / 1,710 ms | 96 / 184 ms | 0 / 0.009 | good |
| Since 3 Dec, desktop | 70 | 380 / 1,328 ms | 48 / 136 ms | 0 / 0.002 | good |

Splitting the same query at the 3 December deploy turns the gate green: every
device and path with at least 50 sessions is Good at p75 and p95, and `/`
desktop CLS p95 is 0.002. The red 7-day row is the 28 November-2 December
landing samples, where the old `latest-official` and `office-directory`
sections collapsed into the tracker shell.

The new `--by=cls` table names the element behind a CLS tail; without it the
number says a page moved but not what moved. For the 7-day window:

| Element | Device | Samples | CLS p75 | p95 | p99 |
|---|---|---|---|---|---|
| `#tab-body` | mobile | 53 | 0.216 | 0.229 | 0.506 |
| `section.latest-official` | desktop | 13 | 0.205 | 0.716 | 0.716 |
| `section.office-directory` | desktop | 5 | 0.742 | 0.747 | 0.747 |
| `#tab-body` | desktop | 17 | 0.053 | 0.103 | 0.103 |

Since 3 December `latest-official` and `office-directory` no longer appear at
all, which is the same conclusion the per-deploy split gives: the shift those
elements produced is gone. `#tab-body` keeps a 7-sample mobile tail (p99
0.506 there; 0.043 p75).

**Lab check of the current build.** Built from `main` (`a58024a3`), served
with `wrangler pages dev`, Chromium at 390x844, 6x CPU throttling, and a
`layout-shift` observer validated with a forced 180 px insertion at the top of
`<body>` (measured 0.2133, attributed to `main#visa-dash`, so the observer
does report shifts of this shape):

- zero shifts on a direct `/visa` load, on `History -> Tools -> Search ->
  Saved -> Alerts` tab switches, on a search submit, on `/`, and on
  `/ -> /visa`;
- zero shifts with `data/data_manifest.json`, `data/freshness.json` or
  `data/search_preview.json` each delayed by 3 s (the late-resolution path the
  banner reservations exist for), and at 1440x900 with the manifest delayed.

Largest contentful paint at 390x844 with the same 6x CPU (no network throttle):
`/` 1,236 ms (`p.static-summary`), `/visa` 676 ms
(`p#home-lookup-copy`), `/data` 1,684 ms (`p.page-freshness`), `/help`
1,092 ms, `/how-to-read-irish-visa-decision-list` 1,196 ms.

No site code changed for this entry: nothing reproducible remained in the
current build, so there is no measured improvement to claim. Three field
outliers were checked and are not page cost:

- `/help` mobile LCP 31,648 ms (n=21) and `/refusal-reasons/ankara` desktop
  28,640 ms (n=3) report the identical value at p75, p95 and p99, the shape of
  one suspended or restored tab; the same `/help` page paints its LCP at
  1,092 ms in the lab.
- `/data-study` mobile LCP 3,392 ms (n=16) was sampled while the URL was a 301
  to `/data#study`, so its LCP included the redirect hop. It now serves its own
  200 page, so that sample predates the change: the next gate has to re-measure
  the page rather than compare it with this number. `/data` itself is 1,684 ms
  at 6x CPU.

The Monday 8 December gate reads 1-6 December and may still see the 1-2
December samples; the 15 December window is the first one entirely inside the
current build.

## 11. The field gate judges the live build (6 December)

The trailing-week gate mixed the live build with the build before it. A replaced
build's desktop INP p95 of 1,384 ms stayed in the window for a week, so the run
was red while the current build measured 56 / 104 ms: the failing number
described code that was no longer serving anyone.

`perf-field.yml` now gates the window the live build owns:

```sh
node tools/ops/cloudflare-analytics.mjs --deploy-window --gate --by=all --write-field
```

- The window starts at the deployed `/build-info.json` `built_at` and stops at
  today - 2 days, the Web Analytics final-data lag.
- An unreadable marker or a missing `built_at` is **unknown** and fails the run:
  an unjudged build cannot read as a pass.
- A build younger than the lag, or one with fewer than 50 sessions in the
  window, is **unmeasured** and skips with the date its window becomes
  judgeable. That is the sample floor the report already applies, not a new
  exemption.
- Once measurable, p75 and p95 must both be Good for every device aggregate and
  every path x device row, exactly as before; a missing quantile still fails.
- The trailing week and the 28-day trend are printed in the run summary and
  never gate.
- `workflow_dispatch` with `since` still gates an explicit window for backfills.

`--deploy-window` without `--gate` keeps the report-only attribution line, so a
manual check still names whether the live build or an earlier one owns a red
trailing week.

## 12. The beacon is a field-gate dependency (8 December)

Every field number above depends on the Cloudflare Web Analytics beacon that
Pages injects. On 4 December 2026 the last beaconed pageview arrived at
16:55 UTC; 5, 6 and 7 December recorded none, against 28-day totals of 5,440
pageviews and 2,360 visits. The field gate did not fail, because an empty
window reads as unmeasured rather than bad.

The RUM site still exists (`site_tag` `02b43b03c45f4ceab8c50b2cd3779ff5`,
created 17 October) and its only rule is the host
`(irishvisaupdatetracker.pages.dev)$`; the CSP still lists
`static.cloudflareinsights.com` and `cloudflareinsights.com`; the live HTML
contains no beacon tag. The RUM record is **not** the cause: on 8 December it
was identical in every configuration field to three other Pages sites in the
same account (anchored host regex, `auto_install: false`) that all served the
beacon. That rules out the site record, `auto_install` and the host rule, and
points at the Pages project's own toggle.

The Pages project cannot be read with the analytics token:
`/accounts/.../pages/projects/irishvisaupdatetracker` returns `403` without
`Pages: Read`. A `PATCH` on `/rum/site_info/<site_tag>` returns `405 Method not
allowed for this authentication scheme`, which is the wrong method rather than
proof of a read-only token, so the RUM write path was not exercised. The
dashboard is the reliable place to check the Pages toggle:
Workers & Pages -> `irishvisaupdatetracker` -> Metrics -> Web Analytics — note
whether it says **Enable** or **Disable**, and whether the RUM site is linked
to this project at all. Then redeploy so Pages injects the tag into the new
HTML; the edge can keep the old HTML for 60 seconds, so purge `/` if it
persists. Do not paste the manual snippet while the Pages project is injecting
it: that double-counts pageviews. After the redeploy, `--check` must print
`Beacon: present` and a browser must POST to `/cdn-cgi/rum`.

`--check` still prints `auto_install` for diagnostics, but the field is off on
every Pages site in this account, so it is not the switch to chase.

**21 December: the manual beacon used the wrong token.** The 20 December build
added a manual beacon with the site's `site_tag` (`02b43b03c45f4ceab8c50b2cd3779ff5`)
as the `data-cf-beacon` token. The RUM endpoint expects the site's beacon token
(`site_token`, `297d16a6e8a54b658049275a62044ce7`, the value in the Web Analytics
dashboard snippet), and answers the site_tag with `404` and no
`Access-Control-Allow-Origin` header. Every browser logged a CORS error at
`https://cloudflareinsights.com/cdn-cgi/rum` and no pageview was recorded. The
build now injects the snippet with the site token and `type="module"`; the CSP
entries for `static.cloudflareinsights.com` and `cloudflareinsights.com` are
unchanged.

Two guards keep this from passing silently again:

- `--check` prints `Beacon: present`, `Beacon: MISSING` or `Beacon: UNREADABLE`
  and exits non-zero unless the beacon is present. `perf-field.yml` runs it
  before the gate, so the next schedule names a starved gate instead of
  reporting an unmeasured build.
- `tools/qa/smoke-deploy.mjs` checks the homepage, `/visa` and a content page
  (`/about`, which uses the other shell). It warns when the beacon is missing:
  a dashboard switch is not a bad upload, and the deploy is what carries the
  fix. A second tag still fails the deploy, because Pages already injects one
  and a manual snippet would double-count every visitor.

`tools/qa/verify-deploy.mjs` deliberately strips the Pages-injected snippet when it
compares local and live output, so that comparison cannot catch this. The smoke
warning and `--check` are the only checks that can.
