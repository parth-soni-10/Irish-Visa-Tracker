# Why GitHub Actions fails, and what was fixed

Most failures were not the site breaking. They were CI contracts that were too
strict about generated files, optional credentials or moving action versions.

## Recent failures

| Failure | Root cause | Fix |
| --- | --- | --- |
| Dependabot `Tests` | `preview-workflow.test.mjs` hard-coded `# v5` / `# v4` on action pins; Dependabot bumped the SHA and the comment. | The test now requires a 40-character SHA pin and accepts any major-version comment. Pinning is still enforced. |
| Dependabot `PR preview` | Dependabot PRs do not receive repository secrets, so `CLOUDFLARE_API_TOKEN` was empty and the deploy step exited 1. | The preview warns and skips the upload when the token is absent; the wait and comment steps are gated on the deploy output. |
| Scrape `Run the full Node suite` | The scrape job runs `npm run rebuild:pages`, which regenerated the refusal content from `growth-pages.mjs` and dropped the Ombudsman links that had been added only to the generated HTML. That content now lives in the `content/merged` fragment, not a standalone `after-refusal.html` route. | The links were added to the generator, and the test now checks the generator as well as the output. The PR gate also runs `rebuild:pages` before `npm run build` and the tests. |
| Field Core Web Vitals | The Cloudflare token was present but not authorized for the account (`not authorized for that account`). | A **present** token that cannot read the dataset now fails `--gate` with a message naming the missing scope, so a revoked or under-scoped secret cannot look like a healthy deploy. Only a completely absent token is reported as unmeasured, and that case is caught by the workflow's credentials step, which never runs the gate. |
| Field gate credential | `perf-field.yml` read `CLOUDFLARE_API_TOKEN`, which is the Pages/D1 **deploy** token, so a run with a present secret still failed the analytics read with `9106 Authentication failed`. | The gate now reads `CLOUDFLARE_ANALYTICS_TOKEN` first and falls back to the deploy token only when that name is unset. `docs/services.md` records the split credential and the reason the deploy token must not be overwritten. |
| `Dependabot auto-merge` startup | Every `pull_request_target` run failed at startup in this repository; only the `push` refresh job ran. | The `pull_request_target` trigger and arm job were removed. Branch refresh is now separate; `dependabot-patch-merge.yml` arms squash auto-merge only for the npm `patch` group after a metadata check, with the required checks still gating it. |
| `Dependabot patch auto-merge` on a data PR | A PR created by `GITHUB_TOKEN` starts its `pull_request` runs in `action_required`; the publisher approves only the `Tests` run, so the auto-merge run never gets jobs and later reports failure. | Expected noise, not a gate: the publisher merges on `test`/`chrome`, and this run is not required. Do not approve arbitrary runs; a data PR is not a Dependabot PR. |
| Preview deploy on an external error | A Cloudflare error or a missing secret turned an optional preview red. | A missing secret skips; a failed upload now warns and leaves `deployed=false`, so the preview job does not red the PR. The build still fails on a real build error. |
| Dependabot branch refresh | A GitHub API rate limit could red a data merge on `main`. | The refresh job is `continue-on-error`; the next push retries. |
| Transient search probe | A single network error or 5xx from `/api/search` failed the monitor. | The probe retries three times and reports the successful attempt's latency; a consistent failure still fails. |
| Workflow config drift | A bad trigger or unpinned action only appeared as a startup failure after merge. | `tests/workflow-syntax.test.mjs` parses every workflow, requires a SHA pin for every action, and rejects `pull_request_target`. |
| Field gate empty window | The workflow used the commit date (same day) as `--since`; Web Analytics reports final data 2-3 days late, so the window had zero rows and the gate treated `unknown` as a failure. | The default is now the trailing week ending two days ago; a window with no rows is reported as unmeasured and skipped. |
| Field gate window | The trailing-week gate mixed the live build with the build it replaced, so the replaced build's desktop INP p95 of 1,384 ms reddened every run while the live build measured 104 ms. | The gate now judges the window the live build owns, from the deployed /build-info.json; the trailing week and the 28-day trend are report-only. An unreadable marker is unknown and fails, a build younger than the RUM lag is unmeasured and skipped, and p75/p95 are still required per device and path. |
| Field p95 CLS/INP | The trailing week had real `needs-improvement` values: desktop CLS p95 0.103 and INP p95 1384 ms, all from the pre-2026-12-01 layout swap and interaction tail. | Fixed by the 2026-12-01 Core Web Vitals change. The 2026-12-01..12-05 window is Good on both devices (mobile INP p95 160 ms, desktop 104 ms; CLS p95 0.043 / 0.058). Do not weaken the p95 gate. A path with sessions but no interaction has no INP, so it is reported as `no interactions` and not gated. |
| Scrape `README data facts` | The workflow rebuilt data but refreshed the README only inside the publish script, after the test gate. | The README facts are refreshed before the test gate. |
| Data PR behind main / stale generated output | The 7 December 1G (#266, #263) and source-contract (#242) branches were cut from main at job start. `gh pr update-branch` merged main but did not rerun the generators; the data PRs also arrived with `status.html (status-sync)` and the anomaly stamp stale because a workflow can build before its probe writes the observation. Source-health named only raw data paths, so its rebuilt pages were never staged. | The publisher stages generated files with `generated-paths.mjs`, runs `generated-in-step --write` for every data branch before the first push even when main is current, merges current main (and regenerates again) when needed, resolves only generated conflicts to main, and approves the PR's `pull_request` Tests run when GitHub marks it `action_required`. It never uses `workflow_dispatch`, whose checks are ineligible for branch protection; raw and untracked observations stay review-only. |
| Data PR stranded by a CI API error | `gh run watch` polls the job list over the API, so a GitHub 502 exits non-zero with no test result. On 2026-12-08 that failed the source-health publish while its `chrome` job later passed, and PR #332 stayed open with the canary record unpublished. | The publisher re-reads the run's conclusion with a retry: a green run continues the publish, and an unreadable run hands the decision to branch protection instead of discarding the observation. |
| Data PR schema drift | The schema fixture was older than the current export. | Re-recorded the fixture in #163 and added the migration-7 declaration in #162. |
| Stale committed artifacts | The `test` job regenerated `rebuild:pages` before testing, so it only ever exercised fresh output. 56 committed pages still linked the retired `/all-pages` and `/press` routes, and `data/anomalies.json` kept a repeated-payload finding whose prior Dublin report #240 had pruned. | `tools/build/generated-in-step.mjs` regenerates the data pipeline and the build on a clean checkout, pinned to the committed today page's build moment so a day rollover is not reported, masks only `data/anomalies.json`'s `generated_at`, and fails on any other content difference before restoring the tree. It runs in the required `test` job, so a stale artifact blocks the merge. |

## Why it happens repeatedly

1. **Generated pages are committed and regenerated.** A hand edit to a generated
   page looks fine in a PR, then the scrape job's `rebuild:pages` overwrites it.
   The test read the committed copy, so the PR was green and the scheduled job
   was red.
2. **The PR gate did not run the same generation step as the scrape job.**
   Different pipelines tested different trees.
3. **Optional credentials were treated as requirements.** Dependabot and forks
   do not get repository secrets; a missing token should skip, not fail.
4. **Tests asserted exact versions or strings in moving config.** Dependabot
   bumps are routine, so the test fails on a healthy update.
5. **Scheduled workflows run later against a newer main.** Drift that a PR gate
   did not see surfaces on a schedule, which makes it look random.

## Rules going forward

- Edit the generator, not its output, for any page under `growth-pages`,
  `insight-pages`, `office-pages`, `monthly-pages` or `deploy-pages`.
- If a page is hand-written, keep it out of a generator's output list.
- Test the generator and its output where the page is generated.
- A missing optional credential is a skip with a warning, never a red build.
- A test may require a SHA pin, but not a specific major-version comment.
- The PR gate and the scrape job both run `npm run rebuild:pages` before the
  build and the suite.
- Committed pipeline and build output must pass `npm run check:generated`.
  Refresh a stale file with `node tools/build/generated-in-step.mjs --write` (the
  pipeline plus the build) and commit it; never edit a generated page by hand.
- `assets/social/*.png` are refreshed by the scrape job with
  `npm run social:cards`, in the same run that new data lands. Canvas output
  depends on the host's fonts, so the cards are not byte-gated; instead each
  card records the figures it was drawn from and
  `node tools/qa/verify-social-cards.mjs` fails the run when a card disagrees with
  `data/data_manifest.json`, naming the office and the figure.
- Only the npm `patch` group can be auto-merged. `dependabot-patch-merge.yml`
  verifies the group and update type with `dependabot/fetch-metadata`, never
  checks out PR code, and asks GitHub for squash auto-merge; the required
  `test` and `chrome` checks still gate the merge. Majors, minors, pip, Actions,
  security updates and the excluded native/OCR packages stay manual. If a
  Dependabot run receives a read-only token, the merge call fails and the PR
  stays manual; `pull_request_target` is not available here.
- Optional surfaces (the PR preview, the branch refresh) warn and pass when
  their external dependency fails; the production build and tests still fail.
- A transient network probe retries before it reports a failure; a consistent
  failure is still a failure. A CI API error is not a failed test: the publisher
  re-reads the run conclusion before it fails a data publish.
- `tests/workflow-syntax.test.mjs` is the guard against a startup failure: it
  parses every workflow, requires a SHA pin and rejects `pull_request_target`.

## What is generated, and what watches it

| Artifact | Generator | Kept in step by |
| --- | --- | --- |
| Six office pages (`*-visa-decisions.html`) | `tools/build/office-pages.mjs` | `npm run check:generated` |
| Insight pages (`reports/*.html`, `reports.html`, `data-study.html`, `data.html`, `embed.html`, `irish-visa-decisions-today.html`, `badges/*.svg`) | `tools/build/insight-pages.mjs` | `npm run check:generated` |
| Growth pages (`decisions/*.html`, the date pages, the eight guide pages) | `tools/build/growth-pages.mjs` | `npm run check:generated` |
| Monthly reports (`monthly-report*.html`) | `tools/build/monthly-pages.mjs` | `npm run check:generated` |
| `sitemap.xml` lastmod | `tools/build/sitemap-lastmod.mjs` | `npm run check:generated` |
| Derived data (`freshness.json`, `stream-freshness.json`, `run-slo.json`, `ingest-*.json`, `anomalies.json`, `search_index.json`, `cohort-analysis.json`, `country-pages.json`, `verified-summaries.json`, `design-tokens.json`, `data-science.json`) | `freshness`, `reliability`, `anomaly-check`, `build-search-index`, `cohort-analysis`, `country-pages`, `verified-summaries`, `design-tokens`, `data-science` | `npm run check:generated` |
| `README.md` data facts | `tools/lib/readme-facts.mjs` | `npm run check:generated` and the scrape job |
| `data/build-audit.json` | `tools/build/build-audit.mjs` | `npm run check:generated` |
| `data/wikidata-proposal.json` | `tools/data/wikidata-proposal.mjs` | `npm run check:generated` |
| `daily-summaries.html` | `tools/lib/daily-recent.mjs` | `npm run check:generated` |
| `data/search_index/*.json` and its manifest | `tools/search/build-search-index.mjs` | `npm run check:generated` |
| `data/source-contract-status.json` | `tools/data/reliability.mjs` | `npm run check:generated` |
| `status.html`, `functions/_lib/content/_content-dates.js`, `functions/_lib/http/_csp-inline-style.js` | `tools/build/deploy-pages.mjs`, `tools/ops/status-sync.mjs` | `npm run check:generated`, which runs the build |
| The shared header and footer in every page | `tools/build/site-chrome.mjs` | `site-chrome.mjs --check` in the build |
| `assets/social/*.png` | `tools/build/social-cards.mjs` | the scrape job runs `npm run social:cards`, then `tools/qa/verify-social-cards.mjs` compares each card's recorded figures with the manifest; the bytes depend on host fonts, so that check replaces a byte gate |
| `data/search-coverage.json`, `docs/scorecards`, `docs/community`, `docs/newsletter`, `docs/outreach` | `scorecard`, `community-update`, `newsletter`, `outreach-drafts` | their own cadence, not every data commit |
| `data/query-page-map.json` | `tools/search/query-page-map.mjs` | on demand (`npm run seo:query-map`) |
| `data/product-metrics.json` | `tools/data/product-metrics.mjs` | on demand |
| `data/reconciliations.json`, `data/ingest-baseline.json` | `tools/qa/reconcile-source.mjs` | on demand |
| `data/ocr-review-audit.json` | `tools/lib/ocr-review.mjs` | on demand |
| `data/office-transfers.json` | `tools/data/detect-transfers.mjs` | on demand |
| `fonts/subset-manifest.json` | `tools/build/subset-fonts.mjs` | on demand |

## Remaining external causes

- The Cloudflare token needs **Account Analytics: Read** before the field gate
  can measure anything. Until then it skips, and the weekly field number is
  unmeasured rather than failing.
- Schedulers can run late or be disabled by GitHub; the monitor is the check for
  that, not each data workflow.
- Source origins can return 403 (Stamp 1G, `irishimmigration.ie` archive); those
  are recorded as source gaps, not code failures.

## Data pipeline boundary (2026-12-08)

The required PR `test` job no longer runs data tests. Scraper, Stamp 1G, permit,
VFS ingestion and the Node publisher/source-contract/data-consistency tests
live in the scheduled/manual `Data tests` workflow. The PR job runs
`npm run test:site:coverage` over the site/CI suite; `Data tests` runs the
Python ingestion tests and the explicit `tests/data-suite.json` Node list,
including VFS and the publisher's `data-changed` behavior. The site-only
coverage floor is 60/65/63 (measured 61.2/66.2/64.2 on 2026-12-08); the Node
data suite has its own 66/58/65 floor (measured 67.6/59.5/67.0), and the
Python ingestion job keeps its 74% floor. The PR job still runs the site build
because the site tests and deployment need the built tree; a generator failure
there is a site-build failure, not a data test.

The 1G and permit workflows run `python -m pytest` for their tracker before
publishing (the canonical parser tests are in Data tests; the publisher runs
the same files as a pre-publish gate), and install Node dependencies exactly
once before the publisher refreshes generated files. The scrape and 1G/permit
no-op checks use `tools/data/data-changed.mjs`, which sees untracked source artifacts
as well as modified files; a poll that fetched only telemetry opens no data PR.

A real data change still publishes through a data PR because `main` requires
`test` and `chrome` even for admins (`enforce_admins: true`, strict up-to-date
branch); a direct push is rejected. The data PR now runs only the site gate,
not data tests, but it is still a PR; removing that last gate requires an owner
decision to change branch protection. The no-op telemetry case is fixed: the
8 December scrape opened such a PR and was correctly rejected; it cannot happen
again. The 2026-12-08 1G and permit observations are on main, and the data PR
queue is empty.

The generated-artifact stale check (`generated-in-step`) moved to Data tests;
the PR build still produces the site tree but no longer runs that data check.
