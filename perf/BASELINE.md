# Mobile Core Web Vitals baseline

Recorded by `record_web_vitals.py` against the live site. Lab columns come from one
Lighthouse run; field columns are CrUX p75 over the previous 28 days for real Chrome
users, so they move slowly and lag a deploy by up to a month.

| Recorded (UTC) | Label | Commit | Perf | Lab LCP | Lab CLS | Lab TBT | Lab FCP | Field LCP p75 | Field CLS p75 | Field INP p75 |
|---|---|---|---|---|---|---|---|---|---|---|
| 2026-11-07 21:31:42+00:00 | lab-baseline | 8a747a2 | 0.940 | 1261.7 ms | 0.023 | 283 ms | 1261.7 ms | - | - | - |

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
`tools/audit-discovery.mjs`.

## 2026-12-01 INP attribution

History tab at 4x CPU throttling, before and after the render changes:

- `detectVisaType` ran once per row even though no render path read its
  metadata: 57-62 ms removed.
- The row preload chunk dropped from 1,000 to 500 rows; `paintTabBody` fell from
  21-31 ms to 5-6 ms, and the daily-summary drill-down now builds its hidden
  application list only when a day is opened (the first day was 348 rows).
