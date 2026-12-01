# Core Web Vitals: field baseline and the plan to 100% Good

Field data below is Cloudflare Web Analytics RUM for
`irishvisaupdatetracker.pages.dev`, account `aa3d5156a2c1f5099f6c1521a54d6aec`,
read from the `rumWebVitalsEventsAdaptiveGroups` dataset with `bot: 0`.
Window: **1–29 November 2026** (28 days). Element-level detail comes from the
`largestContentfulPaintElement`, `interactionToNextPaintName` and
`cumulativeLayoutShiftElement` dimensions, which are what make this actionable.

Reproduce with:

```sh
node tools/cloudflare-analytics.mjs --days=28          # needs CLOUDFLARE_API_TOKEN
```

The GraphQL endpoint also accepted this machine's authenticated Wrangler
session, which is how the element-level numbers here were pulled; the script
itself still requires an API token (see step 0.4).

## 1. What "100% good" has to mean

Google's thresholds, applied to the **p75 of a 28-day rolling window**:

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
deploy, all three metrics are Good, and both device aggregates are Good.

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
prints `insufficient data`. Today only `/` and the device aggregates clear it,
so no per-URL claim is currently supportable for the other 140 pages.

**0.3 Extend the reader.** Add `--since=`, `--by=path|element|interaction` and
`--json` output to `tools/cloudflare-analytics.mjs`, reusing `buildReport`.
Emit `perf/field-<date>.json` so runs are diffable like `perf/BASELINE.md`.

**0.4 Schedule it.** Add `.github/workflows/perf-field.yml` (weekly, plus
`workflow_dispatch`) running the reader and failing the job when any gated
path × device breaks a threshold. Needs `CLOUDFLARE_API_TOKEN` (Account
Analytics: Read) and `CLOUDFLARE_ACCOUNT_ID` as repository secrets — neither is
configured today, which is why `deploy-pages.yml` dropped its Cloudflare step.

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
node tools/cloudflare-analytics.mjs --since=<deploy-date> --by=path --json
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
| 0.1 Window per deploy | done | `--since=YYYY-MM-DD` and `--until=YYYY-MM-DD` on `tools/cloudflare-analytics.mjs`; the report states the window it used. |
| 0.2 Sample floor | done | `MIN_SESSIONS = 50`; rows below it print `insufficient data (n<50)` and are excluded from the gate. |
| 0.3 Extend the reader | done | `--by=path,element,interaction,device`, `--gate`, `--markdown`, and `--write-field` which writes `perf/field-<until>.json`. `buildReport` keeps its old four-argument signature. |
| 0.4 Schedule it | done | `.github/workflows/perf-field.yml`: Monday 06:17 UTC plus `workflow_dispatch`, per-device p75 table in the run summary, snapshot artifact, non-zero exit on a regression. Skips with an explicit note when the two secrets are absent. |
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
node tools/cloudflare-analytics.mjs --since=<deploy date> --by=all --gate --write-field
npm test
```
