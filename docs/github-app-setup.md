# Data Workflow Publishing Setup

This document explains how the scheduled data workflows publish changes to the protected `main` branch.

The selected policy is PR-based publishing, not a GitHub App bypass or a broad PAT. The branch model, preview workflow and emergency procedure are documented in [branching-and-previews.md](branching-and-previews.md).

## Problem

The repository has branch protection on `main` requiring two status checks (`test` and `chrome`) to pass. Scheduled workflows (`scrape.yml`, `track_1g.yml`, `track_permits.yml`, `timelines.yml`) need to commit data updates, but direct pushes to `main` are blocked by branch protection.

## Solution: PR-Based Publishing

Data workflows now use a PR-based approach via `tools/publish-data-pr.sh`:

1. Commit data changes to a temporary branch (`data/ci-<run-id>`)
2. Open a PR against `main`
3. The PR triggers the fast Tests workflow (`test` and `chrome`)
4. The script approves the token-created Tests run and waits for the required checks
5. Squash-merges the PR when the required checks pass
6. Queues a new Tests run on `main` to deploy the merged data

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

### `tools/publish-data-pr.sh`

This script is the single writer allowed to update `main`:

1. **Commits changes** with the provided message and paths
2. **Pushes a data branch** (`data/ci-<GITHUB_RUN_ID>`)
3. **Opens a PR** against `main` with the commit message as title
4. **Approves the Tests run** created by the token (bypasses `action_required` pause)
5. **Waits for the Tests run to finish**; on a PR that means `test` and `chrome` pass while the deep suites are skipped (retries if `main` advances during checks)
6. **Squash-merges** the PR
7. **Queues a Tests run** on `main` to deploy the merged data

### Fallback Behavior

If `DATA_WRITER_TOKEN` is not set, the script uses `GITHUB_TOKEN`:
- Works for PR creation and merge
- The token-created PR can pause at `action_required` (script handles this)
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
    bash tools/publish-data-pr.sh
    "data: record $(date -u +%F) official decisions"
```

## Testing

1. Trigger a workflow manually (e.g., `scrape.yml` with `confirm: run`)
2. Watch for the data PR to be created
3. Verify the `test` and `chrome` checks run on the PR
4. Verify squash-merge and deploy queue

## Security Notes

- No GitHub App required (simpler setup)
- `DATA_WRITER_TOKEN` is a classic PAT with `repo` scope only
- `GITHUB_TOKEN` fallback works for automated workflows
- Data branches are auto-deleted after merge
- Failed publishes leave PR open for inspection