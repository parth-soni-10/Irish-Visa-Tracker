#!/usr/bin/env bash
# Publish a data change through the protected branch gate.
#
# Branch protection requires the two Tests checks (test and chrome) on main,
# so a data job cannot push there directly. This helper stages the selected
# files plus the artifacts the workflow regenerated, refreshes generated output
# for data branches, syncs current main before the first push, opens a PR,
# waits for the eligible pull_request Tests run, squash-merges, and queues the
# production deploy. The Tests workflow recognizes a data-only change and
# skips the test suites; its light data build and load check still gates the
# merge (skipped required checks count as success for branch protection).
#
# Main can advance before the PR opens or while the required checks are running.
# The helper merges current main, resets conflicted generated files to main,
# reruns generated-in-step from the merged data, pushes, and retries. Raw
# observations are never auto-resolved; the append-only ingest ledger is the one
# exception and is merged row by row, because both sides' attempts really
# happened. Current main is
# synced before the first push; if the refresh or sync fails, the pre-merge
# branch and PR are still published for review. A second sync after the PR
# exists catches a main advance during creation. GITHUB_TOKEN-created PR updates produce
# approval-required pull_request runs; the helper approves them. workflow_dispatch
# is never used because its checks cannot satisfy branch protection.
#
#   bash tools/ops/publish-data-pr.sh "data: record 2026-12-02" [paths...]
#
# With no paths, every staged change is committed (the scrape job's generated
# tree). GITHUB_TOKEN needs contents, pull-requests and actions write access.
set -euo pipefail

message="${1:-}"
if [[ -z "$message" ]]; then
  echo "Usage: $0 \"commit/PR title\" [paths...]" >&2
  exit 2
fi
shift

: "${GITHUB_REPOSITORY:?GITHUB_REPOSITORY is required}"
: "${GITHUB_RUN_ID:?GITHUB_RUN_ID is required}"
: "${GH_TOKEN:?GH_TOKEN is required}"

git config user.name "github-actions[bot]"
git config user.email "github-actions[bot]@users.noreply.github.com"

# A crashed or interrupted git command can leave .git/index.lock behind and
# block every later staging command. Source health's publish failed on
# 30-31 December 2026 with "Unable to create .../index.lock: File exists" even
# though no logged git command was running. Never race a live git process:
# wait while one is running in this checkout, and remove the lock only when
# none is.
has_repo_git_process() {
  local root pid comm cwd
  root="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
  if [[ -d /proc ]]; then
    for pid in /proc/[0-9]*; do
      [[ -r "$pid/comm" ]] || continue
      comm="$(cat "$pid/comm" 2>/dev/null || true)"
      [[ "$comm" == "git" ]] || continue
      cwd="$(readlink "$pid/cwd" 2>/dev/null || true)"
      case "$cwd" in
        "$root"|"$root"/*) return 0 ;;
      esac
    done
    return 1
  fi
  if command -v pgrep >/dev/null 2>&1; then
    pgrep -x git >/dev/null 2>&1
    return $?
  fi
  return 1
}

clear_stale_index_lock() {
  local lock_path
  lock_path="$(git rev-parse --git-path index.lock)" || return 1
  [[ -e "$lock_path" ]] || return 0
  local attempt
  for attempt in 1 2 3 4 5; do
    [[ -e "$lock_path" ]] || return 0
    if ! has_repo_git_process; then
      break
    fi
    sleep 1
  done
  [[ -e "$lock_path" ]] || return 0
  if has_repo_git_process; then
    echo "::error::${lock_path} is held by a running git process; refusing to remove it." >&2
    return 1
  fi
  echo "::warning::removing stale ${lock_path} left before publishing." >&2
  rm -f "$lock_path"
}

# Stage the derived artifacts a data workflow refreshed before calling us.
# Source-health names only raw data paths, so without this the status page,
# freshness row and other regenerated files stay unstaged and the PR's
# generated-artifact gate fails.
stage_generated() {
  local file
  local failed=0
  while IFS= read -r file; do
    [[ -z "$file" ]] && continue
    if node tools/build/generated-paths.mjs "$file"; then
      git add -- "$file" || failed=1
    fi
  done < <(
    git diff --name-only
    git ls-files --others --exclude-standard
  )
  return "$failed"
}

# The ingest ledger is append-only, so a conflict in it is not a choice between
# two versions: both sides appended real attempts, and the union is the truth.
# tools/data/merge-ingest-ledger.mjs keeps every row by its id, order by time and
# rebuilds the latest-attempt index. Without this, two workflows that publish at
# once (scrape 49270455729 and 1G 49270459539 on 2026-12-14) failed the publish
# and lost the observation.
#
# The latest-attempt index, data/ingest-attempts.json, is written from the same
# rows. When both sides changed it, a conflict there is settled by rebuilding it
# from the merged ledger, never by choosing one side.
LEDGER_FILE="data/ingest-ledger.json"
LEDGER_INDEX="data/ingest-attempts.json"
# Retry a blocked merge for much longer than a single status refresh: a merge
# can stay BLOCKED with no failed check while GitHub settles, and the 12-05
# PR #172 was lost after only three quick attempts.
MERGE_MAX_ATTEMPTS=8
MERGE_RETRY_SECONDS=30
merge_ingest_ledger_conflict() {
  local dir
  dir="$(mktemp -d)"
  if git show ":2:${LEDGER_FILE}" > "${dir}/ours.json" 2>/dev/null \
    && git show ":3:${LEDGER_FILE}" > "${dir}/theirs.json" 2>/dev/null; then
    if ! node tools/data/merge-ingest-ledger.mjs \
      --branch="${dir}/ours.json" --main="${dir}/theirs.json" --data-dir "$PWD"; then
      rm -rf "$dir"
      return 1
    fi
  elif ! node tools/data/merge-ingest-ledger.mjs --rebuild --data-dir "$PWD"; then
    # Only the index conflicted: the ledger on disk is already the whole truth,
    # so rebuild the index from it and keep every stream's latest attempt.
    rm -rf "$dir"
    return 1
  fi
  rm -rf "$dir"
  git add -- "$LEDGER_FILE" "$LEDGER_INDEX" || return 1
} 

# A raw office file or manifest conflict is settled by the newer report date.
# The branch's older file must not overwrite a newer publish on main, and a
# branch that is newer than main keeps its own version. Equal or missing dates
# still stop for a person.
resolve_newer_report_conflict() {
  local file="$1"
  local dir choice
  dir="$(mktemp -d)"
  if ! git show ":2:${file}" > "${dir}/branch.json" 2>/dev/null \
    || ! git show ":3:${file}" > "${dir}/main.json" 2>/dev/null; then
    rm -rf "$dir"
    return 1
  fi
  if ! choice="$(node tools/data/resolve-data-race.mjs \
    --branch="${dir}/branch.json" --main="${dir}/main.json" --file="$file")"; then
    rm -rf "$dir"
    return 1
  fi
  rm -rf "$dir"
  case "$choice" in
    branch)
      git checkout --ours -- "$file" 2>/dev/null || return 1
      git add -- "$file" || return 1
      echo "::notice::raw data race on ${file}: kept this branch's newer report date."
      ;;
    main)
      git checkout --theirs -- "$file" 2>/dev/null || return 1
      git add -- "$file" || return 1
      echo "::notice::raw data race on ${file}: took main's newer report date."
      ;;
    *)
      return 1
      ;;
  esac
}

# A generated-file conflict can be resolved to main because
# generated-in-step rebuilds it from the data. The append-only ingest ledger and
# its latest-attempt index are merged row by row. A raw office file or manifest
# conflict takes the side with the newer report date. A conflict in any other
# raw observation must stop for a human.
resolve_generated_conflicts() {
  local file
  local failed=0
  local ledger_merged=false
  while IFS= read -r file; do
    [[ -z "$file" ]] && continue
    if node tools/build/generated-paths.mjs "$file"; then
      if git checkout --theirs -- "$file" 2>/dev/null; then
        git add -- "$file" || failed=1
      else
        git rm -f -- "$file" 2>/dev/null || failed=1
      fi
    elif [[ "$file" == "$LEDGER_FILE" || "$file" == "$LEDGER_INDEX" ]]; then
      # Both paths settle with one merge: the ledger union also rebuilds the
      # index, so the second file is already resolved when the loop reaches it.
      if [[ "${ledger_merged:-false}" == "true" ]]; then
        continue
      fi
      if merge_ingest_ledger_conflict; then
        ledger_merged=true
        echo "::notice::merged both sides of the append-only ingest ledger ${file}."
      else
        echo "::error::could not merge ${file}; the two ledgers need review." >&2
        failed=1
      fi
    elif [[ "$file" == data/embassy-*.json || "$file" == "data/data_manifest.json" ]]; then
      if resolve_newer_report_conflict "$file"; then
        :
      else
        echo "::error::main and this data branch both changed ${file} with no newer report date; review is needed." >&2
        failed=1
      fi
    else
      echo "::error::main and this data branch both changed ${file}; only generated files can be auto-resolved." >&2
      failed=1
    fi
  done < <(git diff --name-only --diff-filter=U)
  return "$failed"
}

# Rebuild every committed artifact from the merged data. The caller stages the
# result with stage_generated so an untracked raw artifact (for example a
# source-health xlsx) cannot ride along in the data PR.
refresh_generated() {
  echo "::group::Refreshing generated files on current main"
  if ! node tools/build/generated-in-step.mjs --write; then
    echo "::endgroup::"
    return 1
  fi
  echo "::endgroup::"
}

# actions/checkout is shallow by default, so merge-base and merge need the
# history that a one-commit checkout does not have.
fetch_main() {
  if [[ "$(git rev-parse --is-shallow-repository)" == "true" ]]; then
    git fetch --unshallow origin main --quiet
  else
    git fetch origin main --quiet
  fi
}

# Only observations and reports live under data/. A docs-only PR can merge main
# without running the full build; a data branch still needs its derived pages,
# status, sitemap and freshness files rebuilt against the merged input.
branch_touches_data() {
  local file
  local base
  base="$(git merge-base origin/main HEAD)"
  while IFS= read -r file; do
    [[ "$file" == data/* ]] && return 0
  done < <(git diff --name-only "$base" HEAD)
  return 1
}

# Make the branch a current-main branch, then refresh only the derived files.
# A data branch is regenerated even when main has not advanced: the workflow
# may have built its pages before the probe wrote the observation, which is how
# status.html and the anomaly stamp arrived stale on the 7 December data PRs.
# Call with "force" when GitHub reports BEHIND/DIRTY: the data itself may be
# current while a cached page or timestamp still needs regenerating. A data
# conflict that only touches generated output is resolved by rebuilding from the
# merged data; a raw conflict stops and the caller publishes the pre-merge PR for
# review.
sync_main_and_refresh() {
  local force="${1:-}"
  local already_refreshed="${2:-}"
  local merge_status=0
  local needs_refresh=false
  fetch_main
  if branch_touches_data; then
    needs_refresh=true
  fi

  if git merge-base --is-ancestor origin/main HEAD; then
    if [[ "$needs_refresh" != "true" ]]; then
      return 0
    fi
    if [[ "$already_refreshed" == "true" ]]; then
      return 0
    fi
    if ! refresh_generated; then
      return 1
    fi
    stage_generated || return 1
    if git diff --cached --quiet; then
      return 0
    fi
    if [[ "$force" == "force" ]]; then
      git commit -m "Refresh generated files for the data PR" || return 1
    else
      git commit -m "Refresh generated files before the data PR checks" || return 1
    fi
    return 0
  fi

  echo "main advanced; merging it into the data branch and regenerating derived files."
  git merge --no-commit --no-ff origin/main || merge_status=$?
  if (( merge_status != 0 )); then
    if [[ ! -f "$(git rev-parse --git-path MERGE_HEAD)" ]]; then
      echo "::error::could not merge origin/main into the data branch." >&2
      return 1
    fi
    if ! resolve_generated_conflicts; then
      git merge --abort 2>/dev/null || true
      return 1
    fi
  fi

  if [[ "$needs_refresh" == "true" ]]; then
    if ! refresh_generated; then
      git merge --abort 2>/dev/null || true
      return 1
    fi
    stage_generated || { git merge --abort 2>/dev/null || true; return 1; }
  fi
  if git diff --cached --quiet; then
    if [[ -f "$(git rev-parse --git-path MERGE_HEAD)" ]]; then
      git commit --no-edit || return 1
    fi
    return 0
  fi
  git commit --no-edit || return 1
}

# A data PR changes the volume figures the README quotes. Refresh them before
# staging so the README drift test passes on the PR instead of blocking it.
clear_stale_index_lock
node tools/lib/readme-facts.mjs --write
git add README.md

# Named paths are the workflow's raw observations. Compare them with main
# before adding regenerated artifacts: a probe that found no new data must not
# open a timestamp-only PR because rebuild:pages rewrote freshness.json.
if (( $# > 0 )); then
  if git fetch origin main --quiet 2>/dev/null && git diff --quiet origin/main -- "$@"; then
    echo "No data changes relative to main; a newer publish already landed."
    echo "committed=false" >> "${GITHUB_OUTPUT:-/dev/null}"
    exit 0
  fi
  git add -- "$@"
  stage_generated
else
  # With no paths the workflow's own tree is the payload (scrape and 1G). This
  # is the only broad add; the refresh below adds classified generated paths
  # only, so it cannot widen this staging any further.
  git add -A
  # Compare the full staged tree with main. Without a raw-path allowlist this
  # is the only safe no-op check for the scrape and 1G jobs.
  if git fetch origin main --quiet 2>/dev/null && git diff --cached --quiet origin/main -- .; then
    echo "No data changes relative to main; a newer publish already landed."
    echo "committed=false" >> "${GITHUB_OUTPUT:-/dev/null}"
    exit 0
  fi
fi

if git diff --staged --quiet; then
  echo "No data changes to publish."
  echo "committed=false" >> "${GITHUB_OUTPUT:-/dev/null}"
  exit 0
fi

pr_number=""
publish_complete=false
cleanup() {
  local status=$?
  if (( status != 0 )) && [[ "$publish_complete" != "true" && -n "$pr_number" ]]; then
    gh pr comment "$pr_number" --repo "$GITHUB_REPOSITORY" \
      --body "The protected data publish gate failed for this branch. The branch and PR are retained for inspection. Run: ${GITHUB_SERVER_URL:-https://github.com}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}" \
      || true
  fi
}
trap cleanup EXIT

# Fetch before deciding whether this is a data branch: a shallow checkout can
# otherwise fail merge-base, and the successful case would be skipped silently.
fetch_main
git commit -m "$message"

# The publisher reuses an open data PR from the same workflow family instead
# of opening a second one. A stuck scrape PR used to stay open while every
# later scrape opened another branch, so three sat open at once. Reusing the
# branch pushes the new commit onto the same PR; any older open PRs in the
# same family are closed as superseded.
pr_body() {
  printf '%s\n\nGenerated by %s.\nRun: %s/%s/actions/runs/%s\nA data-only branch runs the light data build and load check; the full test suite runs only for code changes.' \
    "$message" "${GITHUB_WORKFLOW:-data workflow}" \
    "${GITHUB_SERVER_URL:-https://github.com}" "$GITHUB_REPOSITORY" "$GITHUB_RUN_ID"
}

find_open_publish_pr() {
  local family="$1"
  local number head base title created
  local best_number="" best_head="" best_created=""
  while IFS=$'\t' read -r number head base title created; do
    [[ -z "$number" ]] && continue
    [[ "$head" == data/ci-* ]] || continue
    [[ "$base" == "main" ]] || continue
    [[ "$title" == "$family:"* ]] || continue
    if [[ -z "$best_created" || "$created" > "$best_created" ]]; then
      best_number="$number"
      best_head="$head"
      best_created="$created"
    fi
  done < <(gh pr list --repo "$GITHUB_REPOSITORY" --state open --limit 100 \
    --json number,headRefName,baseRefName,title,createdAt \
    --jq '.[] | [.number, .headRefName, .baseRefName, .title, .createdAt] | @tsv' 2>/dev/null || true)
  if [[ -n "$best_number" ]]; then
    printf '%s\t%s\n' "$best_number" "$best_head"
  fi
}

close_other_publish_prs() {
  local family="$1"
  local keep="$2"
  local number head base title created
  while IFS=$'\t' read -r number head base title created; do
    [[ -z "$number" ]] && continue
    [[ "$number" == "$keep" ]] && continue
    [[ "$head" == data/ci-* ]] || continue
    [[ "$base" == "main" ]] || continue
    [[ "$title" == "$family:"* ]] || continue
    gh pr comment "$number" --repo "$GITHUB_REPOSITORY" \
      --body "Superseded by #${keep} (run ${GITHUB_SERVER_URL:-https://github.com}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID})." >/dev/null 2>&1 || true
    gh pr close "$number" --repo "$GITHUB_REPOSITORY" --delete-branch >/dev/null 2>&1 || true
  done < <(gh pr list --repo "$GITHUB_REPOSITORY" --state open --limit 100 \
    --json number,headRefName,baseRefName,title,createdAt \
    --jq '.[] | [.number, .headRefName, .baseRefName, .title, .createdAt] | @tsv' 2>/dev/null || true)
}

reuse_open_publish_pr() {
  local number="$1"
  local head="$2"
  local old_head
  git fetch origin "refs/heads/${head}:refs/remotes/origin/${head}" --quiet || return 1
  old_head="$(git rev-parse "refs/remotes/origin/${head}")" || return 1
  if ! git merge-base --is-ancestor "$old_head" HEAD; then
    # Keep the old PR head as a parent so the push is a fast-forward, but use
    # this run's tree: the new observation supersedes the older attempt.
    if ! git merge --no-commit --no-ff -s ours "refs/remotes/origin/${head}" >/dev/null 2>&1; then
      git merge --abort 2>/dev/null || true
      return 1
    fi
    git commit -m "$message" >/dev/null || return 1
  fi
  branch="$head"
  pr_number="$number"
  pushed_head="$(git rev-parse HEAD)"
  git push origin "HEAD:refs/heads/${branch}" || return 1
  gh pr edit "$pr_number" --repo "$GITHUB_REPOSITORY" --title "$message" --body "$(pr_body)" >/dev/null 2>&1 || true
  return 0
}

# Publish the branch and PR. The caller decides whether the refresh and sync
# succeeded; a failed refresh or raw conflict still publishes the pre-merge
# branch so the observation is not lost with the runner.
publish_branch() {
  local family existing existing_number existing_head
  family="${message%%:*}"
  existing="$(find_open_publish_pr "$family")"
  if [[ -n "$existing" ]]; then
    IFS=$'\t' read -r existing_number existing_head <<< "$existing"
    if reuse_open_publish_pr "$existing_number" "$existing_head"; then
      close_other_publish_prs "$family" "$pr_number"
      return 0
    fi
    echo "::warning::could not reuse open data PR #${existing_number}; opening a fresh branch and closing the old one." >&2
    gh pr close "$existing_number" --repo "$GITHUB_REPOSITORY" --delete-branch >/dev/null 2>&1 || true
  fi
  branch="data/ci-${GITHUB_RUN_ID}"
  pushed_head="$(git rev-parse HEAD)"
  git push origin "HEAD:refs/heads/${branch}"

  pr_number="$(gh pr list --repo "$GITHUB_REPOSITORY" --head "$branch" --state open \
    --json number --jq '.[0].number // empty')"
  if [[ -z "$pr_number" ]]; then
    body="$(pr_body)"
    pr_url="$(gh pr create --repo "$GITHUB_REPOSITORY" --base main --head "$branch" \
      --title "$message" --body "$body")"
    pr_number="${pr_url##*/}"
  fi
  close_other_publish_prs "$family" "$pr_number"
}

# Regenerate before the first push, not only on a main advance. A workflow can
# build its pages before the probe writes the new observation; the 7 December
# `status.html (status-sync)` failure was exactly that. Amend the local commit
# so the first PR head already contains the fresh generated tree, rather than
# publishing a stale head and repairing it with a second commit.
data_refreshed=false
if branch_touches_data; then
  if ! refresh_generated; then
    echo "::error::could not refresh generated files before pushing; publishing the committed raw branch for review." >&2
    publish_branch
    exit 1
  fi
  data_refreshed=true
  if ! stage_generated; then
    echo "::error::could not stage refreshed generated files; publishing the committed raw branch for review." >&2
    publish_branch
    exit 1
  fi
  if ! git diff --cached --quiet; then
    git commit --amend --no-edit || exit 1
  fi
fi

# Merge current main before the first push. If a raw file conflicts, publish the
# pre-merge branch anyway and let the cleanup comment retain the observation.
if ! sync_main_and_refresh "" "$data_refreshed"; then
  echo "::error::could not sync current main; publishing the raw branch for review." >&2
  publish_branch
  exit 1
fi
if (( $# > 0 )) && git diff --quiet origin/main -- "$@"; then
  echo "No data changes remain after syncing main; a newer publish superseded this one."
  echo "committed=false" >> "${GITHUB_OUTPUT:-/dev/null}"
  exit 0
fi
publish_branch

# Main can still advance between that check and the PR checks: sync once more
# after the PR exists, then push only if the sync added a commit.
sync_main_and_refresh "" "$data_refreshed"
if (( $# > 0 )) && git diff --quiet origin/main -- "$@"; then
  echo "No data changes remain after syncing main; a newer publish superseded this one."
  gh pr close "$pr_number" --repo "$GITHUB_REPOSITORY" --delete-branch || true
  publish_complete=true
  echo "committed=false" >> "${GITHUB_OUTPUT:-/dev/null}"
  exit 0
fi
if [[ "$(git rev-parse HEAD)" != "$pushed_head" ]]; then
  git push origin "HEAD:refs/heads/${branch}"
fi

# A token-created PR can pause at action_required. Approve only the Tests run
# for this generated data branch, then wait for the terminal state to clear
# before asking gh to watch it. GITHUB_TOKEN-created PR updates create these
# pull_request runs in the approval-required state; a workflow_dispatch run is
# not eligible for branch protection and is deliberately never used.
# A GITHUB_TOKEN-created pull request starts every pull_request workflow in
# the approval-required state. Only the Tests run was approved here, so the
# other workflows (Security scanning, PR preview, the Dependabot armer) waited
# until GitHub expired them at merge and recorded a zero-job failure for a
# check the data branch never needed. Approve every run for this head; the
# data-only skips in those workflows then conclude green with no jobs spent.
approve_pending_runs() {
  local head="$1"
  local id
  local ids
  ids="$(gh run list --repo "$GITHUB_REPOSITORY" --commit "$head" \
    --event pull_request --limit 30 --json databaseId --jq '.[].databaseId' 2>/dev/null || true)"
  if [[ -z "$ids" ]]; then
    return 0
  fi
  while IFS= read -r id; do
    [[ -z "$id" ]] && continue
    gh api -X POST "repos/$GITHUB_REPOSITORY/actions/runs/$id/approve" >/dev/null 2>&1 || true
  done <<< "$ids"
}

find_tests_run() {
  local branch_name="$1"
  local previous_run="${2:-}"
  local head
  head="$(git rev-parse HEAD)"
  local candidate=""
  for _ in $(seq 1 90); do
    candidate="$(gh run list --repo "$GITHUB_REPOSITORY" --workflow Tests \
      --event pull_request --branch "$branch_name" --commit "$head" --limit 1 \
      --json databaseId --jq '.[0].databaseId // empty')"
    if [[ -n "$candidate" && "$candidate" != "$previous_run" ]]; then
      printf '%s\n' "$candidate"
      return 0
    fi
    sleep 5
  done
  return 1
}

approve_and_watch() {
  local run_id="$1"
  local run_state
  approve_pending_runs "$(git rev-parse HEAD)"
  local watched_state
  run_state="$(gh run view "$run_id" --repo "$GITHUB_REPOSITORY" \
    --json status,conclusion --jq '.status + "/" + (.conclusion // "")')"
  # A token-created PR run usually appears as completed/action_required, but a
  # queued/waiting approval state is also possible. Approve then wait for the
  # run to leave the approval states; the API call is harmlessly ignored when
  # the run was already approved or is a normal queued run.
  if [[ "$run_state" == "completed/action_required" || "$run_state" == "queued/" || "$run_state" == "waiting/" ]]; then
    gh api -X POST "repos/$GITHUB_REPOSITORY/actions/runs/$run_id/approve" || true
    for _ in $(seq 1 20); do
      run_state="$(gh run view "$run_id" --repo "$GITHUB_REPOSITORY" \
        --json status,conclusion --jq '.status + "/" + (.conclusion // "")')"
      if [[ "$run_state" != "completed/action_required" && "$run_state" != "queued/" && "$run_state" != "waiting/" ]]; then
        break
      fi
      sleep 5
    done
  fi
  if ! gh run watch "$run_id" --repo "$GITHUB_REPOSITORY" --exit-status; then
    # `gh run watch` polls the job list over the API. A 502 or a dropped
    # connection exits non-zero with no test result: on 2026-12-08 that failed
    # this publish while the chrome job went on to pass, and PR #332 was left
    # open with the observation unpublished. Read the conclusion again, and
    # let only a real failed conclusion throw the observation away.
    if ! watched_state="$(run_conclusion "$run_id")"; then
      echo "::warning::could not read the conclusion of run ${run_id}; asking GitHub to merge and letting branch protection decide." >&2
      return 0
    fi
    case "$watched_state" in
      completed/success) return 0 ;;
    esac
    echo "::error::the Tests gate failed for run ${run_id} (${watched_state}); the observation was not published" >&2
    explain_blocked_merge "${pr_number:-}" "$run_id" "$watched_state"
    exit 1
  fi
}

# Read a run's status and conclusion with a retry, so a transient API error is
# never mistaken for a failed test. Returns non-zero only when the API stays
# unreadable after six attempts.
run_conclusion() {
  local run_id="$1"
  local attempt state
  for attempt in $(seq 1 6); do
    if state="$(gh run view "$run_id" --repo "$GITHUB_REPOSITORY" \
      --json status,conclusion --jq '.status + "/" + (.conclusion // "")' 2>/dev/null)"; then
      if [[ -n "$state" ]]; then
        printf '%s\n' "$state"
        return 0
      fi
    fi
    sleep 10
  done
  return 1
}

# Say which check failed and on which step, in one log line. On 2026-12-14 the
# 08:45 data PR (#475) failed five tests pinned to the old New Delhi file and
# the log said only "could not merge": the stall then sat open with no clue in
# it. This only reads GitHub and never fails the caller, so a missing answer
# still leaves one line and the merge decision unchanged.
explain_blocked_merge() {
  local pr="${1:-}"
  local run_hint="${2:-}"
  local merge_state="${3:-}"
  local check=""
  local details=""
  local line=""
  local run_id=""
  local job=""
  local step=""
  local where=""

  if [[ -n "$pr" && -n "${GITHUB_REPOSITORY:-}" ]]; then
    line="$(gh pr view "$pr" --repo "$GITHUB_REPOSITORY" --json statusCheckRollup \
      --jq '(.statusCheckRollup // [])
        | map(select((.conclusion // .state // "") | test("^(FAILURE|failure|CANCELLED|cancelled|TIMED_OUT|STARTUP_FAILURE|ACTION_REQUIRED|ERROR)$")))
        | .[0]
        | [(.name // .context // "unnamed check"), (.detailsUrl // .targetUrl // "")] | @tsv' \
      2>/dev/null || true)"
    IFS=$'\t' read -r check details <<< "$line"
  fi
  if [[ -n "$details" && "$details" =~ /runs/([0-9]+) ]]; then
    run_id="${BASH_REMATCH[1]}"
  fi
  if [[ -z "$run_id" ]]; then
    run_id="$run_hint"
  fi
  if [[ -n "$run_id" && -n "${GITHUB_REPOSITORY:-}" ]]; then
    line="$(gh run view "$run_id" --repo "$GITHUB_REPOSITORY" --json jobs \
      --jq '(.jobs // []) | map(select((.conclusion // "") == "failure")) | .[0]
        | [(.name // ""), ([(.steps // [])[] | select((.conclusion // "") == "failure") | .name] | .[0] // "")] | @tsv' \
      2>/dev/null || true)"
    IFS=$'\t' read -r job step <<< "$line"
  fi
  if [[ -n "$job" ]]; then
    where="job \"$job\""
  fi
  if [[ -n "$step" ]]; then
    where="${where:+$where, }step \"$step\""
  fi
  if [[ -z "$where" && -n "$run_id" ]]; then
    where="run $run_id"
  fi
  if [[ -n "$check" ]]; then
    echo "::error::merge blocked for PR #${pr:-?}: check \"$check\" failed${where:+ in $where}." >&2
  elif [[ -n "$where" ]]; then
    echo "::error::merge blocked for PR #${pr:-?}: no failed check was reported, but $where failed." >&2
  else
    echo "::error::merge blocked for PR #${pr:-?}: GitHub reports merge state \"${merge_state:-unknown}\" and no failed check." >&2
  fi
}

run_id="$(find_tests_run "$branch")" || {
  echo "::error::could not find the pull_request Tests run for $branch" >&2
  exit 1
}
approve_and_watch "$run_id"

behind_retries=0
merge_attempts=0
while true; do
  pr_state="$(gh pr view "$pr_number" --repo "$GITHUB_REPOSITORY" \
    --json state --jq '.state // ""')"
  if [[ "$pr_state" == "CLOSED" ]]; then
    # The publisher closes its own PR only when a newer publish made it a no-op,
    # and that path exits before this loop. Any CLOSED here means a person
    # rejected the PR. That is a deliberate human decision, not a run failure:
    # say the observation was not published and exit cleanly so no alert fires.
    echo "::notice::PR #$pr_number was closed before merge; the observation was not published."
    echo "committed=false" >> "${GITHUB_OUTPUT:-/dev/null}"
    exit 0
  fi
  if [[ "$pr_state" == "MERGED" ]]; then
    publish_complete=true
    break
  fi
  merge_state="$(gh pr view "$pr_number" --repo "$GITHUB_REPOSITORY" \
    --json mergeStateStatus --jq '.mergeStateStatus // ""')"
  if [[ "$merge_state" == "BEHIND" || "$merge_state" == "DIRTY" ]]; then
    if (( behind_retries >= 2 )); then
      echo "::error::main kept advancing or the branch kept conflicting; giving up after two automatic refreshes" >&2
      exit 1
    fi
    behind_retries=$((behind_retries + 1))
    echo "::warning::main advanced or the branch conflicted; merging main, regenerating generated files, and retrying ${branch}."
    before_head="$(git rev-parse HEAD)"
    if ! sync_main_and_refresh force; then
      echo "::error::could not refresh ${branch} automatically; a raw data or code conflict needs review." >&2
      exit 1
    fi
    if [[ "$(git rev-parse HEAD)" == "$before_head" ]]; then
      echo "::error::refreshing ${branch} produced no commit; GitHub still reports ${merge_state}." >&2
      exit 1
    fi
    git push origin "HEAD:refs/heads/${branch}"
    new_run_id="$(find_tests_run "$branch" "$run_id")" || {
      echo "::error::could not find the pull_request Tests run after refreshing $branch" >&2
      exit 1
    }
    run_id="$new_run_id"
    approve_and_watch "$run_id"
    continue
  fi

  # Prefer the merge queue/auto-merge when the repository allows it; fall back
  # to the direct merge so a data publish never depends on that setting.
  merge_ok=false
  if gh pr merge "$pr_number" --repo "$GITHUB_REPOSITORY" --squash --delete-branch --auto; then
    for _ in $(seq 1 60); do
      state="$(gh pr view "$pr_number" --repo "$GITHUB_REPOSITORY" --json state --jq '.state // ""')"
      if [[ "$state" == "MERGED" ]]; then
        merge_ok=true
        break
      fi
      sleep 10
    done
  fi
  if [[ "$merge_ok" != "true" ]] && gh pr merge "$pr_number" --repo "$GITHUB_REPOSITORY" --squash --delete-branch; then
    merge_ok=true
  fi
  if [[ "$merge_ok" == "true" ]]; then
    break
  fi
  merge_attempts=$((merge_attempts + 1))
  explain_blocked_merge "$pr_number" "" "$merge_state"
  if (( merge_attempts >= MERGE_MAX_ATTEMPTS )); then
    echo "::error::could not merge PR #$pr_number after ${MERGE_MAX_ATTEMPTS} attempts" >&2
    exit 1
  fi
  echo "::warning::merge attempt $merge_attempts failed for PR #$pr_number; retrying."
  sleep "$MERGE_RETRY_SECONDS"
done

# A push made with GITHUB_TOKEN does not start a workflow. Queue the main
# deploy for the new commit so the merged data is actually deployed. The PR
# already passed its data-only build and load gate on this exact tree, so
# this dispatch is deploy_only: it skips the duplicate main test, builds the
# artifact in the deploy job, and still runs the artifact compare, smoke and
# canary guards. A normal push or PR keeps the full test path.
gh workflow run Tests --repo "$GITHUB_REPOSITORY" --ref main -f deploy_only=true
publish_complete=true

echo "committed=true" >> "${GITHUB_OUTPUT:-/dev/null}"
