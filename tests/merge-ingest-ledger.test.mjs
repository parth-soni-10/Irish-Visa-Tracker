/**
 * Two data workflows that publish at the same time must not lose an attempt.
 *
 * The scrape, the 1G tracker, the permit tracker and the source probe all append
 * a row to `data/ingest-ledger.json`. When main and a data branch both appended,
 * the publisher stopped for review and the observation was never published:
 * scrape run 49270455729 and 1G run 49270459539 failed that way on 2026-12-14,
 * and the permit publishes 48598700108 (10 December) and 48908652202
 * (12 December) before them.
 *
 * The ledger is append-only, so the resolution is the union of both sides, and
 * every other raw conflict must still stop the publish.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  latestAttempts,
  ledgerAttempts,
  mergeAttempts,
  mergeIngestLedger
} from '../tools/data/merge-ingest-ledger.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = fs.readFileSync(path.join(ROOT, 'tools', 'ops/publish-data-pr.sh'), 'utf8');

const ATTEMPT_A = {
  id: 'a0000000-0000-4000-8000-000000000001',
  stream: 'stamp-1g',
  office: null,
  attempted_at: '2026-12-14T08:00:00.000Z',
  outcome: 'success'
};
const ATTEMPT_B = {
  id: 'b0000000-0000-4000-8000-000000000002',
  stream: 'embassy-ingest',
  office: 'abuja',
  attempted_at: '2026-12-14T10:58:00.000Z',
  outcome: 'success'
};
const ATTEMPT_C = {
  id: 'c0000000-0000-4000-8000-000000000003',
  stream: 'embassy-ingest',
  office: 'ankara',
  attempted_at: '2026-12-14T10:59:00.000Z',
  outcome: 'success'
};

function ledger(attempts, generatedAt = '2026-12-14T11:00:00.000Z') {
  return { generated_at: generatedAt, attempts };
}

test('both sides of a ledgers conflict survive, once and in time order', () => {
  // Main and the data branch each appended one row after the shared history.
  const branch = ledger([ATTEMPT_A, ATTEMPT_B], '2026-12-14T11:00:00.000Z');
  const main = ledger([ATTEMPT_A, ATTEMPT_C], '2026-12-14T11:01:00.000Z');

  const merged = mergeAttempts(branch, main);
  assert.deepEqual(merged.map((row) => row.id), [ATTEMPT_A.id, ATTEMPT_B.id, ATTEMPT_C.id],
    'the shared row is kept once and both new rows are kept');
  assert.equal(mergeAttempts(main, branch).map((row) => row.id).join(','), merged.map((row) => row.id).join(','),
    'the merge is the same whichever side is read first');

  const result = mergeIngestLedger(branch, main);
  assert.equal(result.ledger.generated_at, '2026-12-14T11:01:00.000Z', 'the newer stamp is kept');
  assert.deepEqual(Object.keys(result.latest.offices).sort(),
    ['embassy-ingest:abuja', 'embassy-ingest:ankara'],
    'the latest-attempt index covers both new office rows');
});

test('the merged ledger stays inside the append cap', () => {
  const rows = Array.from({ length: 12 }, (_, index) => ({
    id: `row-${index}`,
    stream: 'stamp-1g',
    office: null,
    attempted_at: `2026-12-14T10:${String(index).padStart(2, '0')}:00.000Z`,
    outcome: 'success'
  }));
  const merged = mergeAttempts(ledger(rows.slice(0, 8)), ledger(rows.slice(4)), { limit: 5 });
  assert.equal(merged.length, 5, 'the cap is the same as an append');
  assert.equal(merged.at(-1).id, 'row-11', 'the newest rows are kept');
});

test('a row without an id is kept as its own row', () => {
  const handwritten = { stream: 'dispatch', office: null, attempted_at: '2026-12-14T09:00:00.000Z', outcome: 'failure' };
  const merged = mergeAttempts(ledger([handwritten]), ledger([{ ...handwritten }]));
  assert.equal(merged.length, 1, 'an identical row without an id is de-duplicated by its content');
  const other = { stream: 'dispatch', office: null, attempted_at: '2026-12-14T09:00:00.000Z', outcome: 'success' };
  assert.equal(mergeAttempts(ledger([handwritten]), ledger([other])).length, 2,
    'a different row at the same time is not dropped');
});

test('the latest attempt per stream follows the append rule', () => {
  const older = { id: 'x', stream: 'work-permits', office: null, attempted_at: '2026-12-14T08:00:00.000Z', outcome: 'failure' };
  const newer = { id: 'y', stream: 'work-permits', office: null, attempted_at: '2026-12-14T09:00:00.000Z', outcome: 'success' };
  const dispatch = { id: 'z', stream: 'dispatch', office: null, attempted_at: '2026-12-14T09:30:00.000Z', outcome: 'success' };
  const latest = latestAttempts([older, newer, dispatch]);
  assert.equal(latest.streams['work-permits'].id, 'y', 'a later attempt replaces an earlier one');
  assert.equal(latest.dispatch.id, 'z', 'the dispatcher row is indexed too');
  assert.deepEqual(ledgerAttempts({ attempts: 'not a list' }), [], 'a broken document reads as no rows');
});

test('the CLI writes the merged ledger and its latest-attempt index', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'merge-ledger-'));
  try {
    fs.mkdirSync(path.join(dir, 'data'));
    const branchFile = path.join(dir, 'ours.json');
    const mainFile = path.join(dir, 'theirs.json');
    fs.writeFileSync(branchFile, JSON.stringify(ledger([ATTEMPT_A, ATTEMPT_B])));
    fs.writeFileSync(mainFile, JSON.stringify(ledger([ATTEMPT_A, ATTEMPT_C])));

    const result = execFileSync(process.execPath, [
      path.join(ROOT, 'tools', 'data/merge-ingest-ledger.mjs'),
      `--branch=${branchFile}`, `--main=${mainFile}`, `--data-dir=${dir}`
    ], { encoding: 'utf8' });
    assert.match(result, /Merged the ingest ledger: 3 attempt/);

    const written = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'ingest-ledger.json'), 'utf8'));
    assert.deepEqual(written.attempts.map((row) => row.id), [ATTEMPT_A.id, ATTEMPT_B.id, ATTEMPT_C.id]);
    const latest = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'ingest-attempts.json'), 'utf8'));
    assert.equal(latest.offices['embassy-ingest:ankara'].id, ATTEMPT_C.id);
    assert.equal(latest.streams['stamp-1g'].id, ATTEMPT_A.id);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the publisher merges the ledger and its index, and no other raw file', () => {
  assert.match(SCRIPT, /LEDGER_FILE="data\/ingest-ledger\.json"/);
  assert.match(SCRIPT, /LEDGER_INDEX="data\/ingest-attempts\.json"/);
  assert.match(
    SCRIPT,
    /elif \[\[ "\$file" == "\$LEDGER_FILE" \|\| "\$file" == "\$LEDGER_INDEX" \]\]; then[\s\S]*?if merge_ingest_ledger_conflict; then/,
    'the resolver must merge the append-only ledger instead of failing on it'
  );
  assert.match(SCRIPT, /node tools\/data\/merge-ingest-ledger\.mjs/);
  assert.match(SCRIPT, /"::error::main and this data branch both changed \$\{file\}; only generated files can be auto-resolved\./,
    'every other raw conflict must still stop the publish');
});

test('an index-only conflict is rebuilt from the ledger on disk', () => {
  const { dir } = conflictedRepo({
    file: 'data/ingest-attempts.json',
    branchText: JSON.stringify(latestAttempts([ATTEMPT_A, ATTEMPT_B])),
    mainText: JSON.stringify(latestAttempts([ATTEMPT_A, ATTEMPT_C]))
  });
  try {
    execFileSync('bash', ['-c', resolverScript()], { cwd: dir, encoding: 'utf8' });

    const latest = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'ingest-attempts.json'), 'utf8'));
    assert.equal(latest.streams['stamp-1g'].id, ATTEMPT_A.id,
      'the index follows the ledger on disk, not either side of the conflict');
    const staged = execFileSync('git', ['diff', '--cached', '--name-only'], { cwd: dir, encoding: 'utf8' });
    assert.match(staged, /data\/ingest-attempts\.json/, 'the rebuilt index must be staged');
    const unresolved = execFileSync('git', ['diff', '--name-only', '--diff-filter=U'], { cwd: dir, encoding: 'utf8' });
    assert.equal(unresolved.trim(), '', 'no conflict is left behind');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the rebuild mode rewrites the latest-attempt index from the ledger', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'merge-rebuild-'));
  try {
    fs.mkdirSync(path.join(dir, 'data'));
    fs.writeFileSync(
      path.join(dir, 'data', 'ingest-ledger.json'),
      JSON.stringify(ledger([ATTEMPT_A, ATTEMPT_C]))
    );
    fs.writeFileSync(
      path.join(dir, 'data', 'ingest-attempts.json'),
      JSON.stringify(latestAttempts([ATTEMPT_A]))
    );

    const out = execFileSync(process.execPath, [
      path.join(ROOT, 'tools', 'data/merge-ingest-ledger.mjs'), '--rebuild', `--data-dir=${dir}`
    ], { encoding: 'utf8' });
    assert.match(out, /Rebuilt the latest-attempt index/);

    const latest = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'ingest-attempts.json'), 'utf8'));
    assert.equal(latest.streams['stamp-1g'].id, ATTEMPT_A.id);
    assert.equal(latest.offices['embassy-ingest:ankara'].id, ATTEMPT_C.id);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/**
 * A tiny git repo with a copy of the real `tools/`, so the shell functions run
 * the real resolver. A copy, not a symlink: generated-paths.mjs decides its own
 * exit code by comparing argv[1] with the resolved module path, and a symlinked
 * entry point would answer 0 for every path.
 */
function conflictedRepo({ file, branchText, mainText }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'publish-ledger-'));
  fs.mkdirSync(path.join(dir, 'data'));
  fs.cpSync(path.join(ROOT, 'tools'), path.join(dir, 'tools'), { recursive: true });
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'Test');
  fs.writeFileSync(path.join(dir, 'data', 'ingest-ledger.json'), JSON.stringify(ledger([ATTEMPT_A])));
  fs.writeFileSync(path.join(dir, 'data', 'ingest-attempts.json'), JSON.stringify(latestAttempts([ATTEMPT_A])));
  fs.writeFileSync(path.join(dir, 'data', 'stamp_1g.json'), '[]\n');
  git('add', '.');
  git('commit', '-qm', 'base');

  git('checkout', '-q', '-b', 'data-branch');
  fs.writeFileSync(path.join(dir, file), branchText);
  git('add', '.');
  git('commit', '-qm', 'branch row');

  git('checkout', '-q', 'main');
  fs.writeFileSync(path.join(dir, file), mainText);
  git('add', '.');
  git('commit', '-qm', 'main row');

  git('checkout', '-q', 'data-branch');
  try {
    git('merge', '--no-commit', '--no-ff', 'main');
  } catch {
    // The conflict is the point of this fixture.
  }
  return { dir, git };
}

function resolverScript() {
  const constants = SCRIPT.match(/LEDGER_FILE="[^"]*"\nLEDGER_INDEX="[^"]*"\n/);
  const merger = SCRIPT.match(/merge_ingest_ledger_conflict\(\) \{[\s\S]*?\n\}\n/);
  const resolver = SCRIPT.match(/resolve_generated_conflicts\(\) \{[\s\S]*?\n\}\n/);
  assert.ok(constants && merger && resolver, 'the publisher still defines both resolver functions');
  return `set -euo pipefail\n${constants[0]}${merger[0]}\n${resolver[0]}\nresolve_generated_conflicts\n`;
}

test('a real conflicted ledger is resolved with both rows staged', () => {
  const { dir, git } = conflictedRepo({
    file: 'data/ingest-ledger.json',
    branchText: JSON.stringify(ledger([ATTEMPT_A, ATTEMPT_B])),
    mainText: JSON.stringify(ledger([ATTEMPT_A, ATTEMPT_C]))
  });
  try {
    assert.match(git('diff', '--name-only', '--diff-filter=U'), /data\/ingest-ledger\.json/,
      'the fixture must start conflicted');
    execFileSync('bash', ['-c', resolverScript()], { cwd: dir, encoding: 'utf8' });

    const merged = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'ingest-ledger.json'), 'utf8'));
    assert.deepEqual(merged.attempts.map((row) => row.id), [ATTEMPT_A.id, ATTEMPT_B.id, ATTEMPT_C.id],
      'the branch row and the main row are both published');
    assert.equal(git('diff', '--name-only', '--diff-filter=U').trim(), '', 'no conflict is left behind');
    assert.match(git('diff', '--cached', '--name-only'), /data\/ingest-ledger\.json/,
      'the merged ledger must be staged for the merge commit');
    const latest = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'ingest-attempts.json'), 'utf8'));
    assert.equal(latest.offices['embassy-ingest:ankara'].id, ATTEMPT_C.id,
      'the latest-attempt index is rebuilt from the merged rows');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('any other raw conflict still stops the publish', () => {
  const { dir } = conflictedRepo({
    file: 'data/stamp_1g.json',
    branchText: '[{"date":"2026-12-13"}]\n',
    mainText: '[{"date":"2026-12-14"}]\n'
  });
  try {
    assert.throws(
      () => execFileSync('bash', ['-c', resolverScript()], { cwd: dir, stdio: 'pipe' }),
      (error) => error.status === 1
        && /both changed data\/stamp_1g\.json; only generated files can be auto-resolved/.test(String(error.stderr)),
      'a raw observation must still need a person'
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
