/**
 * Raw-data race contract.
 *
 * Two data runs can publish at once. When both change an office file or the
 * office manifest, the publisher must take the side with the newer report date
 * instead of failing or letting an older run overwrite a newer file. Equal or
 * missing report dates still stop for a person.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  chooseNewerReport,
  isRacePath,
  newestReportDate
} from '../tools/data/resolve-data-race.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = fs.readFileSync(path.join(ROOT, 'tools', 'ops/publish-data-pr.sh'), 'utf8');

const office = (reportDate) => JSON.stringify({
  office: 'new-delhi',
  report_date: reportDate,
  decisions: []
}, null, 2) + '\n';

const manifest = (reportDate) => JSON.stringify({
  generated_at: '2026-12-14T00:00:00.000Z',
  offices: [{ slug: 'new-delhi', report_date: reportDate }]
}, null, 2) + '\n';

test('only raw office files and the office manifest are eligible', () => {
  assert.equal(isRacePath('data/embassy-new-delhi.json'), true);
  assert.equal(isRacePath('data/data_manifest.json'), true);
  assert.equal(isRacePath('data/stamp_1g.json'), false);
  assert.equal(isRacePath('data/ingest-ledger.json'), false);
});

test('the newer report date wins and equal or missing dates refuse to choose', () => {
  assert.equal(newestReportDate(JSON.parse(office('2026-12-13'))), '2026-12-13');
  assert.equal(newestReportDate(JSON.parse(manifest('2026-12-14'))), '2026-12-14');
  assert.equal(chooseNewerReport(office('2026-12-13'), office('2026-12-14')), 'main');
  assert.equal(chooseNewerReport(office('2026-12-14'), office('2026-12-13')), 'branch');
  assert.equal(chooseNewerReport(office('2026-12-13'), office('2026-12-13')), null);
  assert.equal(chooseNewerReport(office('2026-12-13'), 'not json'), null);
  assert.equal(chooseNewerReport('{}', '{}'), null);
});

/**
 * A tiny git repo with a copy of the real tools, so the shell resolver runs the
 * real script and tool.
 */
function conflictedRepo({ file, branchText, mainText }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'publish-race-'));
  fs.mkdirSync(path.join(dir, 'data'));
  fs.cpSync(path.join(ROOT, 'tools'), path.join(dir, 'tools'), { recursive: true });
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'Test');
  fs.writeFileSync(path.join(dir, 'data', 'embassy-new-delhi.json'), office('2026-12-10'));
  fs.writeFileSync(path.join(dir, 'data', 'data_manifest.json'), manifest('2026-12-10'));
  fs.writeFileSync(path.join(dir, 'data', 'stamp_1g.json'), '[]\n');
  git('add', '.');
  git('commit', '-qm', 'base');

  git('checkout', '-q', '-b', 'data-branch');
  fs.writeFileSync(path.join(dir, file), branchText);
  git('add', '.');
  git('commit', '-qm', 'branch file');

  git('checkout', '-q', 'main');
  fs.writeFileSync(path.join(dir, file), mainText);
  git('add', '.');
  git('commit', '-qm', 'main file');

  git('checkout', '-q', 'data-branch');
  try {
    git('merge', '--no-commit', '--no-ff', 'main');
  } catch {
    // The conflict is the point of this fixture.
  }
  return { dir, git };
}

function resolverScript() {
  const constants = SCRIPT.match(
    /LEDGER_FILE="[^"]*"\nLEDGER_INDEX="[^"]*"\n(?:\/\/[^\n]*\n|#[^\n]*\n)*MERGE_MAX_ATTEMPTS=[^\n]*\nMERGE_RETRY_SECONDS=[^\n]*\n/,
  );
  const merger = SCRIPT.match(/merge_ingest_ledger_conflict\(\) \{[\s\S]*?\n\}\n/);
  const race = SCRIPT.match(/resolve_newer_report_conflict\(\) \{[\s\S]*?\n\}\n/);
  const resolver = SCRIPT.match(/resolve_generated_conflicts\(\) \{[\s\S]*?\n\}\n/);
  assert.ok(constants && merger && race && resolver, 'the publisher still defines the conflict resolvers');
  return `set -euo pipefail\n${constants[0]}${merger[0]}\n${race[0]}\n${resolver[0]}\nresolve_generated_conflicts\n`;
}

test('a raw office conflict takes main when main has the newer report date', () => {
  const { dir, git } = conflictedRepo({
    file: 'data/embassy-new-delhi.json',
    branchText: office('2026-12-13'),
    mainText: office('2026-12-14')
  });
  try {
    execFileSync('bash', ['-c', resolverScript()], { cwd: dir, encoding: 'utf8' });
    const chosen = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'embassy-new-delhi.json'), 'utf8'));
    assert.equal(chosen.report_date, '2026-12-14', 'the older branch file must not overwrite main');
    assert.equal(git('diff', '--name-only', '--diff-filter=U').trim(), '', 'no conflict is left behind');
    assert.match(git('diff', '--cached', '--name-only'), /data\/embassy-new-delhi\.json/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a raw office conflict keeps the branch when the branch has the newer report date', () => {
  const { dir, git } = conflictedRepo({
    file: 'data/embassy-new-delhi.json',
    branchText: office('2026-12-15'),
    mainText: office('2026-12-14')
  });
  try {
    execFileSync('bash', ['-c', resolverScript()], { cwd: dir, encoding: 'utf8' });
    const chosen = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'embassy-new-delhi.json'), 'utf8'));
    assert.equal(chosen.report_date, '2026-12-15', 'the branch newer file must be kept');
    assert.equal(git('diff', '--name-only', '--diff-filter=U').trim(), '', 'no conflict is left behind');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a manifest conflict takes the side with the newer office report date', () => {
  const { dir, git } = conflictedRepo({
    file: 'data/data_manifest.json',
    branchText: manifest('2026-12-13'),
    mainText: manifest('2026-12-14')
  });
  try {
    execFileSync('bash', ['-c', resolverScript()], { cwd: dir, encoding: 'utf8' });
    const chosen = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'data_manifest.json'), 'utf8'));
    assert.equal(chosen.offices[0].report_date, '2026-12-14');
    assert.equal(git('diff', '--name-only', '--diff-filter=U').trim(), '');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('an equal report date still stops for a person', () => {
  const { dir } = conflictedRepo({
    file: 'data/embassy-new-delhi.json',
    branchText: office('2026-12-14'),
    mainText: office('2026-12-14').replace('"office": "new-delhi"', '"office": "new-delhi-main"')
  });
  try {
    assert.throws(
      () => execFileSync('bash', ['-c', resolverScript()], { cwd: dir, stdio: 'pipe' }),
      (error) => error.status === 1
        && /both changed data\/embassy-new-delhi\.json with no newer report date/.test(String(error.stderr)),
      'equal dates must not auto-resolve'
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
