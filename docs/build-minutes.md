# Build minutes, concurrency and cost

Reviewed 5 December 2026.

## What runs where

The project uses **Pages direct upload**, not the Git integration. The static
tree is built in GitHub Actions, uploaded with `wrangler pages deploy`, and then
verified and canaried. The Pages-side limits that still apply are deployments
per month and concurrent deployments, not a Pages build container.

| Limit | Budget | Current shape |
| --- | --- | --- |
| Pages deployments per month | 500 | one per push to `main` plus data PRs; far below the cap |
| Concurrent Pages deployments | 1 (free tier) | the workflow's `tests-${{ github.ref }}` concurrency group serialises a branch, and branch protection serialises the merge |
| GitHub job timeout | 20 minutes | the fast `test` and `deploy` jobs; the full suite is about 12 seconds locally |
| D1 rows read per day | 5,000,000 | `/api/search` reads the static index, not D1; D1 is used for alerts, feedback and rate limits |
| D1 rows written per day | 100,000 | rate-limit counters and alert state; one row per request, pruned by age |
| Workers requests per day | 100,000 | Pages Functions; the 60-second edge cache absorbs repeated exact-number lookups |

These are planning budgets, not a bill. `data/cost-budget.json` is the single
source; `node tools/ops/cost-guard.mjs --usage usage.json` fails when a metric is
over and warns at 80%. With no usage export it reports `insufficient` and exits
0, because an unmeasured month is not a cheap month.

## Build-step inventory

`npm run build` has 9 steps and `npm run rebuild:pages` has 15. The audit
classifies 17 as writes, 4 as gates and 3 as publish steps:

```bash
node tools/build/build-audit.mjs --write
```

The audit fails if a step points at a missing tool, repeats another step, or is
not a node tool. That is how a dead build step is caught: a step that no longer
writes a consumed output is removed rather than left to spend a minute per
build. The earlier `tools/parsers/` modules were removed for this reason; the
live scraper uses `tools/data/xlsx-parse-worker.mjs`.

## Concurrency

- A push and a manual dispatch on `main` share the deploy group; a newer run
  supersedes an older one, and the deploy job checks whether it was superseded
  before it announces.
- The nightly schedule never cancels a deploy, because a scheduled run does not
  deploy and cancelling would leave production on the previous commit.
- Data workflows publish through `tools/ops/publish-data-pr.sh`, which waits for the
  two required checks and updates a branch that fell behind.

## Review trigger

Re-run this review when the free-tier limits change, when a new scheduled
workflow is added, or when the build step count changes by more than two.
