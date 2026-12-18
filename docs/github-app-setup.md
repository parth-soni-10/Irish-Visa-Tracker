# Data Workflow Publishing Setup

This document explains how the scheduled data workflows publish changes to the protected `main` branch.

The selected policy is PR-based publishing, not a GitHub App bypass or a broad PAT. The branch model, preview workflow and emergency procedure are documented in [branching-and-previews.md](branching-and-previews.md).

## Problem

The repository has branch protection on `main` requiring two status checks (`test` and `chrome`) to pass. Scheduled workflows (`scrape.yml`, `track_1g.yml`, `track_permits.yml`) need to commit data updates, but direct pushes to `main` are blocked by branch protection.

## Solution: PR-Based Publishing

Data workflows now use a PR-based approach via `tools/ops/publish-data-pr.sh`:

1. Stage raw data changes and the regenerated derived files
2. Refresh generated output for data branches, then sync current `main`
3. Reuse the newest open same-family data PR branch and push the new commit onto it, closing older same-family open data PRs as superseded; if reuse fails, close the old PR and open a fresh `data/ci-<run-id>` branch. If the refresh or sync fails, the pre-merge PR is still published for review
4. The PR's `pull_request` Tests run (`test` and `chrome`) starts on the branch head. A PR created or updated by `GITHUB_TOKEN` starts it in `action_required`; the script approves it. `workflow_dispatch` is never used because its checks are not eligible for branch protection.
5. Squash-merge the PR when the required checks pass
6. Queue a new Tests run on `main` to deploy the merged data

## Setup Required

### 1. Repository Secrets

Go to **Repository Settings** → **Secrets and variables** → **Actions** → **New repository secret**:

| Secret Name | Required | Description |
|-------------|----------|-------------|
| `DATA_WRITER_TOKEN` | No | Classic PAT with `repo` scope. Used as the PR authoring token if set; otherwise falls back to `GITHUB_TOKEN`. |

### 2. Branch Protection Rules (Already Configured)

The `main` branch must have these status checks required:
- `test` (Node test suite)
- `chrome` (internal links + header layout)

The deeper `accessibility`, `qa-sweep`, `e2e`, `webkit` and `lighthouse` suites
run nightly and on manual branch dispatches; they are not PR checks and must
not remain in the required-check list.

## How It Works

### `tools/ops/publish-data-pr.sh`

This script is the single writer allowed to update `main`:

1. **Stages changes** with the provided message and paths
2. **Refreshes generated files** for a data branch, then commits raw and generated output together
3. **Syncs current `main`** and **reuses the newest open same-family data PR branch** when one exists, pushing the new commit onto that branch and closing older same-family open data PRs as superseded. If reuse fails, it closes the old PR and opens a fresh `data/ci-<GITHUB_RUN_ID>` branch and PR against `main` with the commit message as title
4. **Approves the Tests run** created by the token (bypasses the `action_required` pause). This is a `pull_request` run; `workflow_dispatch` is never used because its checks cannot satisfy branch protection.
5. **Waits for the Tests run to finish**; on a PR that means `test` and `chrome` pass while the deep suites are skipped. If `main` advances or the branch conflicts, it merges `main`, regenerates the derived tree for data branches, pushes, and retries. A second sync after the PR exists catches a main advance during creation; a raw conflict leaves the pre-merge PR for review.
6. **Squash-merges** the PR
7. **Queues a Tests run** on `main` to deploy the merged data

### Fallback Behavior

If `DATA_WRITER_TOKEN` is not set, the script uses `GITHUB_TOKEN`:
- Works for PR creation and merge
- The token-created PR can pause at `action_required` (the script approves it)
- Its `pull_request` checks are eligible for branch protection; a `workflow_dispatch` run would not be
- Branch protection still enforced (PR must pass the required checks)

## Workflow Integration

Each data workflow:
1. Runs its scraper/tracker/sync
2. Verifies invariants and builds the site
3. Calls `publish-data-pr.sh` with commit message and file paths
4. The script handles the rest (PR, checks, merge, deploy queue)

Example from `scrape.yml`:
```yaml
- name: Publish data through the protected gate
  id: commit
  if: always() && steps.invariants.outcome == 'success' && steps.build.outcome == 'success'
  env:
    GH_TOKEN: ${{ secrets.DATA_WRITER_TOKEN || github.token }}
  run: >-
    bash tools/ops/publish-data-pr.sh
    "data: record $(date -u +%F) official decisions"
```

## Testing

1. Trigger a workflow manually (e.g., `scrape.yml` with `confirm: run`)
2. Watch for the data PR to be created or reused
3. Verify the `test` and `chrome` checks run on the PR
4. Verify squash-merge and deploy queue

## Security Notes

- No GitHub App required (simpler setup)
- `DATA_WRITER_TOKEN` is a classic PAT with `repo` scope only
- `GITHUB_TOKEN` fallback works for automated workflows
- Data branches are auto-deleted after merge
- Failed publishes leave PR open for inspection