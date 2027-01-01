/**
 * Data publication contract.
 *
 * Every workflow that changes data/ must go through the protected-main PR
 * publisher. Direct pushes fail branch protection because the required PR
 * checks are missing, which loses observations. Pin the publisher and the
 * approval/merge/deploy steps here; each workflow serializes only its own runs
 * so GitHub cannot replace a pending run from another schedule.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const workflows = new URL('.github/workflows/', root);
const script = fs.readFileSync(new URL('tools/ops/publish-data-pr.sh', root), 'utf8');

const DATA_WORKFLOWS = [
  'scrape.yml',
  'track_1g.yml',
  'track_permits.yml',
  'source-health.yml',
  'monitor.yml',
];

test('every data writer publishes through the checked PR helper', () => {
  for (const name of DATA_WORKFLOWS) {
    const body = fs.readFileSync(new URL(name, workflows), 'utf8');
    assert.match(body, /tools\/ops\/publish-data-pr\.sh/, `${name} must use the protected publisher`);
    assert.doesNotMatch(body, /git push|git commit/, `${name} must not bypass branch protection`);
    assert.match(body, /group:\s*data-writer-/, `${name} must serialize its own data writes`);
    assert.doesNotMatch(body, /group:\s*main-data-writer/, `${name} must not share a cross-workflow lock`);
    assert.match(body, /pull-requests:\s*write/, `${name} needs pull-requests: write`);
    assert.match(body, /actions:\s*write/, `${name} needs actions: write`);
  }
});

test('every reliability writer regenerates derived files before publishing', () => {
  // The build regenerates stream-freshness.json and run-slo.json from the
  // attempt ledger. A workflow that publishes only its raw data leaves the
  // build-clean gate with a diff it can never clear, which blocked the 1G and
  // permit observations on 6 December 2026.
  for (const name of ['track_1g.yml', 'track_permits.yml', 'source-health.yml']) {
    const body = fs.readFileSync(new URL(name, workflows), 'utf8');
    // Each workflow must run rebuild:pages and build before publishing,
    // so the data PR includes the regenerated derived files.
    assert.match(body, /npm run rebuild:pages/, `${name} must regenerate derived pages`);
    assert.match(body, /npm run build/, `${name} must build static assets`);
    assert.match(body, /publish-data-pr\.sh/, `${name} must publish through the protected gate`);
  }

  const sourceHealth = fs.readFileSync(new URL('source-health.yml', workflows), 'utf8');
  assert.match(
    sourceHealth,
    /Refresh reliability state[\s\S]*?node tools\/data\/reliability\.mjs --write/,
    'source-health must rebuild reliability state after the probe',
  );
  assert.match(sourceHealth, /workflow_dispatch:[\s\S]*?job:/, 'source-health must let a dispatch select one job');
  assert.match(sourceHealth, /inputs\.job == 'probe'/, 'the probe must still run on dispatch');

  const track1g = fs.readFileSync(new URL('track_1g.yml', workflows), 'utf8');
  assert.match(track1g, /--manual-run-date/, 'manual 1G observations must be able to target a reviewed day');
  assert.match(track1g, /id: manual/, 'the manual step must expose its outcome');
  assert.match(
    track1g,
    /Publish updated history[\s\S]*?steps\.skip\.outputs\.present == 'true'/,
    'a recorded skipped attempt must be published even without a data diff',
  );
});

test('the publisher refreshes before the first push and syncs again after the PR', () => {
  assert.match(script, /git merge --no-commit --no-ff origin\/main/);
  assert.match(script, /node tools\/build\/generated-in-step\.mjs --write/);
  assert.match(script, /git checkout --theirs/);
  assert.match(script, /tools\/build\/generated-paths\.mjs/);
  assert.match(script, /--unshallow/);
  assert.match(script, /stage_generated/);
  assert.match(script, /git add -- "\$@"[\s\S]*stage_generated/);
  assert.match(script, /git diff --quiet origin\/main -- "\$@"/);
  assert.match(script, /git commit -m "\$message"[\s\S]*data_refreshed=false[\s\S]*refresh_generated[\s\S]*git commit --amend --no-edit/);
  assert.match(script, /if ! sync_main_and_refresh "" "\$data_refreshed"; then[\s\S]*publish_branch/);
  assert.match(script, /publish_branch\(\) \{[\s\S]*git push origin[\s\S]*gh pr create/);
  assert.match(script, /sync_main_and_refresh "" "\$data_refreshed"/);
  assert.match(script, /No data changes remain after syncing main/);
  assert.match(script, /gh pr close/);
  assert.match(script, /main advanced; merging it/);
  assert.match(script, /sync_main_and_refresh force/);
  assert.match(script, /branch_touches_data/);
  assert.match(script, /needs_refresh/);
  assert.match(script, /git merge-base --is-ancestor origin\/main HEAD[\s\S]*needs_refresh[\s\S]*refresh_generated/);
  assert.match(script, /Refresh generated files before the data PR checks/);
  assert.match(script, /MERGE_HEAD/);
  assert.doesNotMatch(script, /gh pr update-branch/);
});

test('a README refresh failure stops the publisher with its output visible', () => {
  assert.match(script, /^node tools\/lib\/readme-facts\.mjs --write$/m);
  assert.doesNotMatch(script, /readme-facts\.mjs --write[^\n]*(?:\|\||>\s*\/dev\/null|2>&1)/,
    'the README refresh must not hide its output or ignore a failure');
  assert.doesNotMatch(script, /git add README\.md \|\| true/);
});

test('the publisher serializes staging listings and disables optional index locks', () => {
  assert.match(script, /^export GIT_OPTIONAL_LOCKS=0$/m,
    'read-only git helpers must not take an optional index lock');
  const stage = script.slice(script.indexOf('stage_generated() {'), script.indexOf('# The ingest ledger'));
  assert.match(stage, /tracked="\$\(git diff --name-only\)" \|\| return 1/);
  assert.match(stage, /untracked="\$\(git ls-files --others --exclude-standard\)" \|\| return 1/);
  assert.doesNotMatch(stage, /< <\(/, 'stage_generated must not run git add beside a process-substitution git list');
  assert.match(stage, /done <<< "\$\{tracked\}"/);
  const conflicts = script.slice(
    script.indexOf('resolve_generated_conflicts() {'),
    script.indexOf('# Rebuild every committed artifact'),
  );
  assert.doesNotMatch(conflicts, /< <\(/, 'conflict resolution must collect unmerged paths before staging them');
  assert.match(conflicts, /unmerged="\$\(git diff --name-only --diff-filter=U\)"/);
});

test('stage_generated waits for git diff to release its index lock before staging', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'publish-lock-'));
  try {
    const addLog = path.join(dir, 'add.log');
    fs.mkdirSync(path.join(dir, '.git'));
    fs.mkdirSync(path.join(dir, 'tools', 'build'), { recursive: true });
    fs.copyFileSync(
      fileURLToPath(new URL('../tools/build/generated-paths.mjs', import.meta.url)),
      path.join(dir, 'tools', 'build/generated-paths.mjs'),
    );
    const definition = script.match(/stage_generated\(\) \{[\s\S]*?\n\}/)[0];
    // Simulate git diff holding .git/index.lock after emitting its first line:
    // the old process substitution started git add while that lock was live.
    const driver = `set -euo pipefail
git() {
  case "$1" in
    diff)
      printf 'status.html\\n'
      : > .git/index.lock
      sleep 0.5
      rm -f .git/index.lock
      return 0
      ;;
    ls-files)
      return 0
      ;;
    add)
      if [[ -e .git/index.lock ]]; then
        echo "fatal: Unable to create '.git/index.lock': File exists." >&2
        return 128
      fi
      printf '%s\\n' "$*" >> "$FAKE_GIT_ADD_LOG"
      return 0
      ;;
  esac
  return 0
}
${definition}
stage_generated
`;
    execFileSync('bash', ['-c', driver], {
      cwd: dir,
      env: { ...process.env, FAKE_GIT_ADD_LOG: addLog },
      encoding: 'utf8',
      stdio: 'pipe',
    });
    assert.match(fs.readFileSync(addLog, 'utf8'), /add -- status\.html/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('generated refresh never stages an untracked raw artifact', () => {
  const refresh = script.slice(script.indexOf('refresh_generated()'), script.indexOf('# actions/checkout'));
  assert.doesNotMatch(refresh, /git add -A/, 'the refresh must leave raw untracked files unstaged');
  assert.match(script, /node tools\/build\/generated-paths\.mjs "\$file"/);
});

test('stage_generated stages rebuilt output and leaves an untracked source artifact', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'publish-stage-'));
  try {
    fs.mkdirSync(path.join(dir, 'tools', 'build'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'data', 'source-artifacts', 'new-delhi'), { recursive: true });
    fs.copyFileSync(
      fileURLToPath(new URL('../tools/build/generated-paths.mjs', import.meta.url)),
      path.join(dir, 'tools', 'build/generated-paths.mjs'),
    );
    const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
    git('init', '-q');
    git('config', 'user.email', 'test@example.com');
    git('config', 'user.name', 'Test');
    fs.writeFileSync(path.join(dir, 'status.html'), 'old status');
    fs.writeFileSync(path.join(dir, 'data', 'stamp_1g.json'), '[]\n');
    git('add', '.');
    git('commit', '-qm', 'base');

    fs.writeFileSync(path.join(dir, 'status.html'), 'rebuilt status');
    fs.writeFileSync(path.join(dir, 'data', 'stamp_1g.json'), '[{"date":"2026-12-07"}]\n');
    fs.writeFileSync(path.join(dir, 'data', 'source-artifacts', 'new-delhi', 'report.xlsx'), 'raw evidence');
    git('add', 'data/stamp_1g.json');

    const definition = script.match(/stage_generated\(\) \{[\s\S]*?\n\}/)[0];
    execFileSync('bash', ['-c', `${definition}\nstage_generated`], { cwd: dir, stdio: 'pipe' });

    const staged = git('diff', '--cached', '--name-only');
    assert.match(staged, /status\.html/, 'the regenerated page must be staged');
    assert.match(staged, /data\/stamp_1g\.json/, 'the named raw observation stays staged');
    assert.doesNotMatch(staged, /source-artifacts/, 'an untracked source artifact must stay out of the PR');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the scrape reuses an open data PR branch and closes older duplicates', () => {
  assert.match(script, /find_open_publish_pr\(\) \{[\s\S]*gh pr list[\s\S]*--state open[\s\S]*data\/ci-\*/);
  assert.match(script, /reuse_open_publish_pr\(\) \{[\s\S]*git fetch origin[\s\S]*git merge --no-commit --no-ff -s ours[\s\S]*git push origin "HEAD:refs\/heads\/\$\{branch\}"/);
  assert.match(script, /close_other_publish_prs\(\) \{[\s\S]*gh pr close/);
  assert.match(script, /publish_branch\(\) \{[\s\S]*find_open_publish_pr[\s\S]*reuse_open_publish_pr[\s\S]*gh pr create/);
  assert.match(script, /could not reuse open data PR[\s\S]*gh pr close "\$existing_number"[\s\S]*branch="data\/ci-\$\{GITHUB_RUN_ID\}"/);
  assert.match(script, /gh pr merge[\s\S]*--squash/);
  assert.match(script, /gh workflow run Tests[\s\S]*--ref main[\s\S]*-f deploy_only=true/);
});

test('the publisher reuses the open data PR branch instead of opening another PR', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'publish-reuse-'));
  try {
    const bin = path.join(dir, 'bin');
    const remote = path.join(dir, 'remote.git');
    const work = path.join(dir, 'work');
    fs.mkdirSync(bin);
    fs.mkdirSync(work);
    const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });
    git(dir, 'init', '--bare', '-q', remote);
    git(work, 'init', '-q', '-b', 'main');
    git(work, 'config', 'user.email', 'test@example.com');
    git(work, 'config', 'user.name', 'Test');
    fs.writeFileSync(path.join(work, 'data.txt'), 'base\n');
    git(work, 'add', '.');
    git(work, 'commit', '-qm', 'base');
    git(work, 'remote', 'add', 'origin', remote);
    git(work, 'push', '-q', 'origin', 'main');

    git(work, 'checkout', '-q', '-b', 'data/ci-old');
    fs.writeFileSync(path.join(work, 'data.txt'), 'old data\n');
    git(work, 'add', '.');
    git(work, 'commit', '-qm', 'old data');
    git(work, 'push', '-q', 'origin', 'data/ci-old');

    git(work, 'checkout', '-q', 'main');
    fs.writeFileSync(path.join(work, 'data.txt'), 'new data\n');
    git(work, 'add', '.');
    git(work, 'commit', '-qm', 'new data');

    const ghLog = path.join(dir, 'gh.log');
    fs.writeFileSync(path.join(bin, 'gh'), `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "${ghLog}"
if [[ "$1 $2" == "pr list" ]]; then
  printf '77\\tdata/ci-old\\tmain\\tdata: record 2026-12-16 official decisions\\t2026-12-16T08:00:00Z\\n'
  printf '78\\tdata/ci-older\\tmain\\tdata: record 2026-12-15 official decisions\\t2026-12-15T08:00:00Z\\n'
  printf '79\\tdata/ci-other\\tmain\\t1G: record 2026-12-16 processing date\\t2026-12-16T09:00:00Z\\n'
  printf '80\\tfeature/x\\tmain\\tdata: record 2026-12-16 official decisions\\t2026-12-16T10:00:00Z\\n'
  printf '81\\tdata/ci-pr\\tother\\tdata: record 2026-12-16 official decisions\\t2026-12-16T11:00:00Z\\n'
  exit 0
fi
if [[ "$1 $2" == "pr create" ]]; then echo "https://github.com/example/repo/pull/99"; exit 0; fi
exit 0
`, { mode: 0o755 });

    const functions = ['pr_body', 'find_open_publish_pr', 'close_other_publish_prs', 'reuse_open_publish_pr']
      .map((name) => {
        const match = script.match(new RegExp(`${name}\\(\\) \\{[\\s\\S]*?\\n\\}\\n`));
        assert.ok(match, `${name} must be defined in the publisher`);
        return match[0];
      })
      .join('\n');
    const driver = `set -euo pipefail
message="data: record 2026-12-16 official decisions"
GITHUB_REPOSITORY="parth-soni-10/Irish-Visa-Tracker"
GITHUB_RUN_ID="999"
GITHUB_WORKFLOW="Scrape Visa Decisions"
GITHUB_SERVER_URL="https://github.com"
branch=""
pr_number=""
pushed_head=""
${functions}
family="\${message%%:*}"
existing="$(find_open_publish_pr "$family")"
IFS=$'\\t' read -r existing_number existing_head <<< "$existing"
reuse_open_publish_pr "$existing_number" "$existing_head"
close_other_publish_prs "$family" "$pr_number"
printf '%s\\n%s\\n' "$branch" "$pr_number"
`;
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
    const out = execFileSync('bash', ['-c', driver], { cwd: work, encoding: 'utf8', env });
    assert.deepEqual(out.trim().split('\n'), ['data/ci-old', '77']);

    const remoteHead = git(dir, '--git-dir', remote, 'rev-parse', 'refs/heads/data/ci-old').trim();
    const localHead = git(work, 'rev-parse', 'HEAD').trim();
    assert.equal(remoteHead, localHead, 'the new commit must be pushed onto the open PR branch');
    assert.equal(git(dir, '--git-dir', remote, 'show', 'data/ci-old:data.txt'), 'new data\n');
    const parents = git(work, 'rev-list', '--parents', '-n', '1', 'HEAD').trim().split(' ');
    assert.equal(parents.length, 3, 'the reused head must merge the old PR head with the new commit');

    const log = fs.readFileSync(ghLog, 'utf8');
    assert.match(log, /pr edit 77 .*--title data: record 2026-12-16 official decisions/);
    assert.match(log, /pr close 78 .*--delete-branch/);
    assert.doesNotMatch(log, /pr close 79/, 'another workflow family must stay open');
    assert.doesNotMatch(log, /pr create/, 'reusing the open PR must not open another one');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the publisher approves, checks, merges and deploys', () => {
  assert.match(script, /gh pr create/);
  assert.match(script, /actions\/runs\/\$run_id\/approve/);
  assert.match(script, /queued\//);
  assert.match(script, /gh run watch[\s\S]*--exit-status/);
  assert.match(script, /gh pr merge[\s\S]*--squash/);
  assert.match(script, /gh workflow run Tests[\s\S]*--ref main[\s\S]*-f deploy_only=true/);
  assert.match(script, /gh run list[\s\S]*--event pull_request[\s\S]*--commit/);
  assert.doesNotMatch(script, /dispatch_tests|data_pr/);
  assert.match(script, /main advanced/);
  assert.match(script, /gh pr comment "\$pr_number"/);
});

test('a transient API error while watching the Tests gate does not strand the data', () => {
  // `gh run watch` polls the job list. A 502 exits non-zero with no test
  // result: on 2026-12-08 that failed the source-health publish while its
  // chrome job later passed, and PR #332 stayed open. The publisher must
  // re-read the conclusion and only a real failure may stop the publish.
  assert.match(script, /run_conclusion\(\) \{/);
  assert.match(
    script,
    /run_conclusion\(\)[\s\S]*gh run view "\$run_id"[\s\S]*--json status,conclusion[\s\S]*seq 1 6/,
    'the conclusion read must retry a transient API error',
  );
  const watch = script.slice(script.indexOf('if ! gh run watch'), script.indexOf('run_conclusion() {'));
  assert.match(watch, /run_conclusion "\$run_id"/, 'a watch failure must re-read the conclusion');
  assert.match(watch, /completed\/success\) return 0/, 'a green run must continue the publish');
  assert.match(
    watch,
    /could not read the conclusion[\s\S]*return 0/,
    'an unreadable run must hand the decision to branch protection, not drop the data',
  );
  assert.match(watch, /the Tests gate failed for run[\s\S]*exit 1/, 'a real failure still fails the publish');
});

test('the repository does not rely on an ineligible dispatch gate', () => {
  const body = fs.readFileSync(new URL('test.yml', workflows), 'utf8');
  assert.doesNotMatch(body, /data_pr/, 'workflow_dispatch checks never satisfy a PR required check');
  assert.doesNotMatch(body, /inputs\.data_pr/, 'workflow_dispatch checks never satisfy a PR required check');
});

test('a data PR closed by a person exits cleanly without raising an alert', () => {
  const closed = script.slice(
    script.indexOf('if [[ "$pr_state" == "CLOSED" ]]'),
    script.indexOf('if [[ "$pr_state" == "MERGED" ]]'),
  );
  assert.match(closed, /exit 0/, 'a deliberate human close must not fail the workflow or alert');
  assert.doesNotMatch(closed, /exit 1/, 'a human close must not raise a failure alert');
  assert.match(closed, /committed=false/, 'a closed PR did not publish');
  assert.doesNotMatch(closed, /publish_complete=true/, 'a rejected PR is not a completed publish');
  assert.doesNotMatch(closed, /break/, 'the loop must not continue as if the publish finished');
});

test('a blocked merge retries longer than a single quick check', () => {
  assert.match(script, /MERGE_MAX_ATTEMPTS=(\d+)/);
  assert.ok(Number(script.match(/MERGE_MAX_ATTEMPTS=(\d+)/)[1]) > 3, 'a blocked merge must retry more than three times');
  assert.match(script, /MERGE_RETRY_SECONDS=(\d+)/);
  assert.ok(Number(script.match(/MERGE_RETRY_SECONDS=(\d+)/)[1]) >= 30, 'the retry delay must be longer than ten seconds');
  assert.match(script, /if \(\( merge_attempts >= MERGE_MAX_ATTEMPTS \)\); then/);
  assert.match(script, /sleep "\$MERGE_RETRY_SECONDS"/);
});

test('a same-day code merge is synced and regenerated before the data branch merges', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'publish-same-day-'));
  try {
    const remote = path.join(dir, 'remote.git');
    const work = path.join(dir, 'work');
    fs.mkdirSync(work);
    const git = (...args) => execFileSync('git', args, { cwd: work, encoding: 'utf8' });
    git('init', '--bare', '-q', remote);
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 'test@example.com');
    git('config', 'user.name', 'Test');
    fs.mkdirSync(path.join(work, 'data'));
    fs.mkdirSync(path.join(work, 'tools', 'build'), { recursive: true });
    fs.copyFileSync(
      fileURLToPath(new URL('../tools/build/generated-paths.mjs', import.meta.url)),
      path.join(work, 'tools', 'build', 'generated-paths.mjs'),
    )
    fs.writeFileSync(path.join(work, 'data', 'embassy-abu-dhabi.json'), JSON.stringify({ report_date: '2026-12-30' }));
    fs.writeFileSync(path.join(work, 'when-will-i-hear-abu-dhabi.html'), '<p>base</p>\n');
    fs.writeFileSync(path.join(work, 'code-marker.txt'), 'v1\n');
    fs.writeFileSync(path.join(work, 'gen.mjs'), `import fs from 'node:fs';
const data = JSON.parse(fs.readFileSync('data/embassy-abu-dhabi.json', 'utf8'));
const code = fs.readFileSync('code-marker.txt', 'utf8').trim();
fs.writeFileSync('when-will-i-hear-abu-dhabi.html', '<p>' + code + ':' + data.report_date + '</p>\\n');
`);
    git('add', '.');
    git('commit', '-qm', 'base');
    git('remote', 'add', 'origin', remote);
    git('push', '-q', 'origin', 'main');

    git('checkout', '-q', '-b', 'data/ci-1');
    fs.writeFileSync(path.join(work, 'data', 'embassy-abu-dhabi.json'), JSON.stringify({ report_date: '2026-12-31' }));
    fs.writeFileSync(path.join(work, 'when-will-i-hear-abu-dhabi.html'), '<p>v1:2026-12-31</p>\n');
    git('add', '.');
    git('commit', '-qm', 'data: record 2026-12-31 official decisions');

    // Same-day code merge on main changes both the generator input and the
    // generated HTML this data branch also rewrites.
    git('checkout', '-q', 'main');
    fs.writeFileSync(path.join(work, 'code-marker.txt'), 'v2\n');
    fs.writeFileSync(path.join(work, 'when-will-i-hear-abu-dhabi.html'), '<p>v2:2026-12-30</p>\n');
    git('add', '.');
    git('commit', '-qm', 'code: change Abu Dhabi wording');
    git('push', '-q', 'origin', 'main');

    git('checkout', '-q', 'data/ci-1');
    const start = script.indexOf('git config user.name');
    const end = script.indexOf('# A data PR changes the volume figures');
    const definitions = script.slice(start, end);
    const driver = `set -euo pipefail
${definitions}
fetch_main() { git fetch origin main --quiet; }
refresh_generated() { node gen.mjs; }
main_advanced
sync_main_and_refresh force
`;
    const env = {
      ...process.env,
      GITHUB_REPOSITORY: 'example/repo',
      GITHUB_RUN_ID: '999',
    };
    execFileSync('bash', ['-c', driver], { cwd: work, encoding: 'utf8', env });

    assert.equal(git('diff', '--name-only', '--diff-filter=U').trim(), '', 'no conflict is left behind');
    assert.match(git('log', '-1', '--pretty=%s'), /Merge|data: record/);
    assert.equal(
      fs.readFileSync(path.join(work, 'when-will-i-hear-abu-dhabi.html'), 'utf8'),
      '<p>v2:2026-12-31</p>\n',
      'the rebuilt HTML must contain the same-day code change and the new data',
    );
    assert.equal(JSON.parse(fs.readFileSync(path.join(work, 'data', 'embassy-abu-dhabi.json'), 'utf8')).report_date, '2026-12-31');
    assert.equal(fs.existsSync(path.join(work, '.git', 'MERGE_HEAD')), false, 'the merge must be committed');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the merge loop re-checks main even when GitHub reports a clean merge state', () => {
  assert.match(script, /main_advanced\(\) \{[\s\S]*?git merge-base --is-ancestor origin\/main HEAD/);
  const loop = script.slice(script.indexOf('while true; do'), script.indexOf('# A push made with GITHUB_TOKEN'));
  assert.match(loop, /elif main_advanced; then[\s\S]*?need_sync=true/, 'a same-day advance must force a sync before merging');
  assert.match(loop, /need_sync\" == \"true\"[\s\S]*?sync_main_and_refresh force/);
});

test('retired direct-push examples are gone', () => {
  assert.doesNotMatch(script, /git push origin main/);
  assert.doesNotMatch(script, /git push\s*$/m);
});
