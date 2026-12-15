import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// `xlsx` carries a high advisory with no fixed release. It is accepted only
// because it stays on the ingestion side (official files, Actions runners) and
// never reaches a production request or the browser. This test is the boundary:
// importing it from a runtime directory fails the suite.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RUNTIME_DIRS = ['functions', 'scripts', 'shared'];
const IMPORT = /(?:from\s+['"]xlsx['"]|require\(\s*['"]xlsx['"]\s*\)|import\(\s*['"]xlsx['"]\s*\))/;

function filesIn(dir) {
  const out = [];
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...filesIn(rel));
    else if (/\.(js|mjs|cjs)$/.test(entry.name)) out.push(rel);
  }
  return out;
}

test('xlsx stays out of the production runtime', () => {
  const offenders = [];
  for (const dir of RUNTIME_DIRS) {
    for (const file of filesIn(dir)) {
      if (IMPORT.test(fs.readFileSync(path.join(root, file), 'utf8'))) offenders.push(file);
    }
  }
  assert.deepEqual(offenders, [], 'xlsx is only allowed under tools/ (see docs/dependency-risk.md)');
});

test('xlsx parses only inside the isolated worker', () => {
  // The scraper and the contract probe hand the buffer to a subprocess instead
  // of importing the parser, so a hostile workbook cannot take the run down.
  const tools = filesIn('tools');
  const importers = tools.filter((file) =>
    IMPORT.test(fs.readFileSync(path.join(root, file), 'utf8')))
    .map((file) => file.split(path.sep).join('/'));
  assert.deepEqual(importers, ['tools/data/xlsx-parse-worker.mjs'],
    'xlsx must only be imported by the isolated worker');
  for (const file of ['tools/data/scrape-embassies.mjs', 'tools/qa/source-contract-probe.mjs']) {
    assert.match(fs.readFileSync(path.join(root, file), 'utf8'), /xlsx-isolate\.mjs/,
      `${file} must use the subprocess wrapper`);
  }
});
