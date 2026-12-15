#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const mode = process.argv[2];
if (mode !== 'site' && mode !== 'data') {
  console.error('usage: node tools/qa/test-suite.mjs <site|data> [node --test flags]');
  process.exit(2);
}

const suite = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'data-suite.json'), 'utf8'));
const all = fs.readdirSync(path.join(ROOT, 'tests'))
  .filter((file) => file.endsWith('.test.mjs'))
  .sort();
const data = suite.files;
for (const file of data) {
  if (!all.includes(file)) {
    console.error(`tests/data-suite.json names a missing test: ${file}`);
    process.exit(2);
  }
}

const selected = mode === 'data' ? data : all.filter((file) => !data.includes(file));
const result = spawnSync(
  process.execPath,
  ['--test', ...process.argv.slice(3), ...selected.map((file) => path.join('tests', file))],
  { cwd: ROOT, stdio: 'inherit' },
);
process.exit(result.status ?? 1);
