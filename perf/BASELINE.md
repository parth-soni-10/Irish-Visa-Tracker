# Mobile Core Web Vitals baseline

Recorded by `record_web_vitals.py` against the live site. Lab columns come from one
Lighthouse run; field columns are CrUX p75 over the previous 28 days for real Chrome
users, so they move slowly and lag a deploy by up to a month.

| Recorded (UTC) | Label | Commit | Perf | Lab LCP | Lab CLS | Lab TBT | Lab FCP | Field LCP p75 | Field LCP p95 | Field CLS p75 | Field CLS p95 | Field INP p75 | Field INP p95 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 2026-11-07 21:31:42+00:00 | lab-baseline | 8a747a2 | 0.940 | 1261.7 ms | 0.023 | 283 ms | 1261.7 ms | - | - | - | - | - | - |

## 2026-12-01 homepage font-preload A/B

Same `.pages-dist` build, five Lighthouse runs per arm. The only difference was
`<link rel="preload" ... inter-latin.woff2>` in `index.html`.

| Form factor | LCP without | LCP with | LCP change | TBT without | TBT with |
|---|---:|---:|---:|---:|---:|
| Mobile | 842.9 ms | 851.3 ms | +1.0% | 211.4 ms | 274.0 ms |
| Desktop | 849.7 ms | 863.7 ms | +1.6% | 283.5 ms | 256.0 ms |

The homepage LCP is a text heading, so the preload did not shorten LCP; it
competed with the stylesheet instead. The preload was removed and the existing
"no homepage preload" guard stays in `tests/font-loading.test.mjs` and
`tools/qa/audit-discovery.mjs`.

## 2026-12-01 INP attribution

History tab at 4x CPU throttling, before and after the render changes:

- `detectVisaType` ran once per row even though no render path read its
  metadata: 57-62 ms removed.
- The row preload chunk dropped from 1,000 to 500 rows; `paintTabBody` fell from
  21-31 ms to 5-6 ms, and the daily-summary drill-down now builds its hidden
  application list only when a day is opened (the first day was 348 rows).

## 2026-12-01 field p95 / p99 snapshot

Window: 29 November 2026 00:00 UTC to 1 December 2026 00:00 UTC, human traffic.
These are the tail numbers the p75-only table hid; they are the baseline the
next deploy is judged against over a clean 7-day window.

| Device | Samples | LCP p75 / p95 / p99 | INP p75 / p95 / p99 | CLS p75 / p95 / p99 |
|---|---:|---|---|---|
| Mobile | 506 | 944 / 1,952 / 4,343 ms | 80 / 304 / 1,256 ms | 0.000 / 0.131 / 0.229 |
| Desktop | 200 | 700 / 1,456 / 3,196 ms | 56 / 200 / 1,624 ms | 0.004 / 0.192 / 0.747 |

The field gate now requires p75 and p95 to be Good per device and per path.

## 2026-12-01 homepage CSS A/B

Same built `.pages-dist/index.html`, five mobile Lighthouse runs per arm. The
baseline served the build as-is (216.2 KiB inline `<style>`); the variant moved
the exact same bytes to one render-blocking `/inline-bundle.css` and removed the
inline block. Both arms used the same local server, Chrome build and simulated
throttling.

| Arm | LCP median | FCP median | TBT median | CLS median | Perf score |
|---|---:|---:|---:|---:|---:|
| Inline (shipped) | 2,086.7 ms | 2,086.7 ms | 74.0 ms | 0.0047 | 0.97 |
| External bundle | 1,951.8 ms | 1,951.8 ms | 215.6 ms | 0.0047 | 0.94 |

The external arm is 6.5% faster on LCP but 191.6 ms worse on TBT and 0.03
worse on the performance score. That is a mixed result, not a win: the INP tail
is the active problem, so this change was **not** shipped. The inline CSS stays.
