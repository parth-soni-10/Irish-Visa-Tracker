# Branching, pull requests and previews

This is the working policy for code, data and pull requests. It replaces the
2 December brainstorm in the tracker's `To Read` collection. The repository is
trunk-based: `main` is the only deployable branch, and every same-repository PR
has an automatic preview.

## The loop

```text
short-lived branch
  -> pull request
  -> two required checks (test, chrome)
  -> public read-only preview
  -> review
  -> squash merge
  -> production deploy from main
```

Branch names are descriptive and short-lived:

- `feat/<slug>`
- `fix/<slug>`
- `chore/<slug>`
- `docs/<slug>`

Create the branch from `main`, open one PR back to `main`, squash merge it and
delete the branch. There is no `develop`, staging branch or second deployable
code line. A hotfix uses the same PR path; an administrator bypass is only a
documented break-glass action.

The preview is the integration environment. It is not a test gate and it must
not be added to the required-check list.

## Required checks

`main` requires these two GitHub Actions jobs. Keep their job names stable:
renaming one changes the required-check name and blocks every PR until branch
protection is updated.

| Check | Required | Purpose |
| --- | --- | --- |
| `test` | Yes | Python and Node suites, build, HTML/CSS/JS checks |
| `chrome` | Yes | Internal links and header/layout invariants |

The deeper `accessibility`, `qa-sweep`, `e2e`, `webkit` and `lighthouse`
suites are not PR checks. They run nightly and on manual branch dispatches, so
they still cover the full product without adding browser and Lighthouse setup
to every pull request. Their job conditions exclude `pull_request`, and they
are not in the required-check list, so a skipped job cannot count as a pass.

Rules that keep the gate meaningful:

- Run both required jobs on every PR. Do not path-filter or conditionally skip
  a job that provides a required check.
- If a check leaves the PR path, remove it from the required-check list in the
  same administrative change. A required check that no longer runs is not a
  gate: if GitHub reports it as skipped it can pass falsely, and if it waits
  for a run that will never arrive it blocks the merge.
- Keep branch protection strict so checks run against the latest `main`.
- Keep administrator enforcement on. Do not weaken the gate to let automation
  or an admin push around it.
- `Deploy same-repo PR preview` is advisory and lives in `.github/workflows/preview.yml`.
- `Deploy production (main only)` runs after merge and is not a PR check.
- Re-audit the two-check set if cycle time or flake data changes. The nightly
  run is the safety net for the deep suites; it is not a substitute for a
  failing required check.

Branch-protection settings live in GitHub, not in this repository. Changing
them is an administrative action, not a code change.

## Pull request previews

`.github/workflows/preview.yml` runs on `pull_request` for opened, synchronised
and reopened same-repository PRs.

- A `build` job checks out the PR head commit (not a synthetic merge commit),
  builds with `npm ci --ignore-scripts` and `npm run build`, aligns the CSP
  style hashes, compiles the Pages Functions into `pages-dist/_worker.js`,
  moves the output to a visible `pages-dist` directory, and uploads it as a
  short-lived artifact. It has no Cloudflare secret. It does not depend on an
  artifact from the Tests workflow.
- A separate `deploy` job has no checkout and runs no PR code. It downloads
  only the built artifact, installs pinned `wrangler@4.170.0` outside the
  workspace, writes a fixed compatibility config (the same
  `compatibility_date`, `nodejs_compat` flag and D1 binding as
  `wrangler.toml`), and deploys to the branch alias `pr-<number>` in the
  existing Cloudflare Pages project. This is the credential boundary: a PR
  build cannot replace the binary or the config that receives the Cloudflare
  token, and the deploy job needs neither `functions/` nor `node_modules`.
- The Functions are uploaded as a prebuilt `_worker.js` because the deploy job
  has no checkout. Building them in the credential job would require checking
  out and executing PR code there; uploading only the compiled worker keeps
  the API available on the preview without crossing that boundary.
- The stable URL is
  `https://pr-<number>.irishvisaupdatetracker.pages.dev`.
- It waits for `/api/health`, then creates or updates one sticky PR comment
  marked `<!-- cloudflare-pages-preview -->`.
- `concurrency: preview-pr-<number>` cancels an older upload when a newer commit
  arrives.
- The workflow has `contents: read` and `pull-requests: write` only.
- Fork PRs are skipped. They cannot read repository secrets; do not introduce
  `pull_request_target` to work around that boundary.
- The preview URL is public. It is not an authenticated review environment.
- No preview-cleanup job is needed while Cloudflare retains recent deployments;
  the branch alias always points at the latest upload.

## Preview data safety

The preview uses the same Cloudflare Pages project and therefore the same D1
binding as production. Writes are blocked centrally, not endpoint by endpoint:

1. `functions/_middleware.js` rejects unsafe preview requests before routing:
   only `GET`, `HEAD`, `OPTIONS` and the read-only POST APIs `/api/search`,
   `/api/predict` and `/api/checklist` are allowed. Admin paths are blocked
   outright. This prevents a
   preview from reaching Telegram, alert, digest, scraper or retention
   handlers even when the D1 binding is read-only.
2. `functions/_lib/data/db-guard.js` treats any `CF_PAGES_BRANCH` other than `main` as a
   preview and exposes only read SQL (`SELECT`, read-only CTEs and safe
   `PRAGMA` forms). A Pages deployment with no branch fails closed; a bare local
   unit-test environment with no `CF_PAGES` marker stays writable for mocks.
3. `prepare`, `exec`, `batch` and `withSession` cannot be used to mutate data
   from a preview branch. `ensureSchema` skips bootstrap instead of turning the
   read-only binding into a 500.
4. `tests/db-guard.test.mjs` verifies the request boundary, the D1 guard, the
   middleware replacement, the missing-branch fail-closed behavior and the
   preview write rejection.

This is the chosen isolation model: a central read-only guard rather than a
second preview D1 database. It prevents writes, but it does **not** prevent a
preview from reading production D1 tables, including submission, feedback and
subscription data. Only same-repository, trusted PRs are previewed for that
reason. If collaborators outside that trust boundary are added, provision a
separate preview D1 binding before opening previews to them.

Cloudflare Pages scopes environment variables per environment. Keep
production-only secrets in the Production environment so preview deployments
do not receive them; a variable needed by both must be set for both.

## Data publishing

The chosen data-writer policy is **data pull requests**, not a GitHub App bypass
or a broad PAT.

All scheduled data workflows call `tools/ops/publish-data-pr.sh`:

- The workflow stages its raw data changes and the generated pages and derived
  JSON it rebuilt. Naming raw paths does not drop the generated tree: the
  publisher stages generated files separately.
- The helper refreshes generated output for any branch that changes `data/`
  before the first push, so a page built before the probe wrote the new
  observation cannot reach the PR. It syncs current `main`, then reuses the
  newest open same-family data PR branch and pushes the new commit onto it.
  Older same-family open data PRs are closed as superseded; if reuse fails, the
  helper closes the old PR and opens a fresh `data/ci-<run-id>` branch. It
  approves the token-created `pull_request` Tests run if GitHub pauses it at
  `action_required`, waits for the run to finish (`test` and `chrome` on a PR;
  deep suites skipped), and squash-merges.
- If `main` advances, or GitHub reports `BEHIND` or `DIRTY`, the helper merges
  current `main`, resets conflicted generated files to main, runs
  `node tools/build/generated-in-step.mjs --write`, pushes, and retries. Raw
  observations and append-only ledgers are never auto-resolved. The first
  refresh and sync run before the first push; if either fails, the pre-merge
  branch and PR are still published for review. A second sync after the PR
  exists catches a main advance during creation. Docs-only publishers merge main
  without the rebuild.
- The gate is the PR's `pull_request` run on the branch head. The helper never
  uses `workflow_dispatch`: GitHub does not count its checks toward a PR's
  required status checks.
- After merge, the helper queues the Tests run that deploys the new `main`
  commit.
- A direct `git push` to `main` is not a supported data path. The regression
  test in `tests/preview-workflow.test.mjs` rejects one in any workflow.

`GITHUB_TOKEN` remains the default authoring token. `DATA_WRITER_TOKEN` is only
the optional fallback described in
[github-app-setup.md](github-app-setup.md). Do not weaken branch protection or
hand out an administrator PAT to make a data job work.

The GitHub App bypass described in the December brainstorm was not selected. It
is a reasonable future option if data-PR volume becomes a bottleneck, but it
requires a repository ruleset and a protected app key. It is not needed for the
current cadence.

## Production deployment

Production is a direct Cloudflare Pages upload from `main` by the `Tests`
workflow's `Deploy production (main only)` job. It runs after the fast `test`
job passes, for a push to `main` or the dispatch queued by
`publish-data-pr.sh`. The merged PR already ran the two required checks
(`test` and `chrome`). A main push re-runs `test` before deploy; `chrome` is not
repeated. The deeper accessibility, QA, E2E, WebKit and Lighthouse suites run
nightly and on manual branch dispatches, not on PRs or main pushes.

- Do not connect Cloudflare's Git integration to this project.
- Do not add a second deployable branch.
- Keep generated pages and data on `main`, because production serves them.
- Manual recovery from `main`:

```bash
npm run build
npx wrangler pages deploy .pages-dist --project-name=irishvisaupdatetracker --branch=main
node tools/qa/smoke-deploy.mjs
```

## Break-glass procedure

An administrator bypass is allowed only when production is broken and no green
PR can be produced in time.

1. Record the reason and the affected commit in the incident or issue.
2. Make the smallest possible change on a branch.
3. Use the documented branch-protection bypass only for that merge.
4. Restore the normal gate immediately and verify a post-merge production run.
5. Add a follow-up if the emergency path exposed a missing test.

Normal data refreshes, routine fixes and previews never use break-glass.

## Verification

Run the focused workflow and data-guard tests:

```bash
node --test tests/preview-workflow.test.mjs tests/db-guard.test.mjs
```

For a live workflow check, open a same-repository PR and confirm:

- The `PR preview` workflow deploys `pr-<number>`.
- The sticky comment is updated on a synchronise event, not duplicated.
- `/api/health` answers on the preview URL.
- A write attempt against the preview is rejected by the guard.
- The two Tests checks (`test` and `chrome`) remain the only required merge checks.
