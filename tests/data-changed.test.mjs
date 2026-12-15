import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { dataChanged } from '../tools/data/data-changed.mjs';

test('data change detection sees untracked source artifacts and modified data', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'data-changed-'));
  const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
  const paths = ['data/visa_decisions.json', 'data/source-artifacts'];

  try {
    git('init', '-q');
    git('config', 'user.email', 'test@example.com');
    git('config', 'user.name', 'Test');
    fs.mkdirSync(path.join(dir, 'data', 'source-artifacts'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'data', 'visa_decisions.json'), '{}\n');
    git('add', 'data');
    git('commit', '-qm', 'initial');

    assert.equal(dataChanged(paths, dir), false, 'a clean checkout must not publish');

    fs.writeFileSync(path.join(dir, 'data', 'source-artifacts', 'new-delhi.ods'), 'new');
    assert.equal(dataChanged(paths, dir), true, 'a newly archived source file is a real change');

    fs.rmSync(path.join(dir, 'data', 'source-artifacts', 'new-delhi.ods'));
    fs.writeFileSync(path.join(dir, 'data', 'visa_decisions.json'), '{"decisions":[]}\n');
    assert.equal(dataChanged(paths, dir), true, 'changed decision rows must publish');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
