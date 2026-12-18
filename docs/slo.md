# Service level objectives

These are the numbers the tracker is run against. They are deliberately modest:
the site is a static Pages deployment with a small D1 database and a public,
unofficial dataset.

## Availability

| Surface | Target | Measurement |
| --- | --- | --- |
| Public HTML | 99.5% monthly | `/api/health` every six hours + Cloudflare RUM |
| Search API | 99.0% monthly | `tools/search/search-probe.mjs` every six hours |
| Official-file feeds | 99.0% monthly | monitor `/feed.xml` and `/official-file-feed.json` |

A 99.5% monthly target leaves about **3h 36m** of error budget in a 30-day month.

## Freshness

- A daily office is stale when its last successful read is older than
  **cadence + 1 day**; a weekly office uses its own cadence, not the daily one.
- Target: **95% of office-weeks** have a publication observed within one day of
  its cadence window. A missed official publication is a data gap, not an error.
- Source-contract outcome: **success** on the daily probe, with blocked sources
  listed separately and reviewed weekly.

## Search latency

- `/api/search` p95 **under 1 s** and p99 **under 3 s** on the deploy window.
- A number-only lookup is edge-cached for 60 seconds; a cold isolate is allowed
  to miss that budget once per deploy.
- A percentile over fewer than 50 samples is reported as `insufficient data`,
  not as a pass.

## Alerts

- First delivery attempt within **24 hours** of the file that contains the
  decision, with three retries; the hourly runner is the safety net.
- A subscription records the decision date it last sent, so a re-run does not
  duplicate an alert.

## How the objectives are checked

- `node tools/ops/monitor.mjs` and `node tools/search/search-probe.mjs` in the consolidated
  monitor.
- `tools/qa/latency-probe.mjs` for the deploy-window latency gate.
- `tools/qa/source-contract-digest.mjs` for the weekly contract review.
- `.github/workflows/perf-field.yml` for the field Core Web Vitals gate. It also
  reports the window since the deployed build, read from `/build-info.json`,
  without gating it, so a red week names the build the failing rows belong to.
