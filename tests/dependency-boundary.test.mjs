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

test('the ingestion boundary is where the risk register says it is', () => {
  const tools = ['tools/parsers/ods-cumulative.js', 'tools/scrape-embassies.mjs', 'tools/source-contract-probe.mjs'];
  for (const file of tools) {
    assert.ok(fs.existsSync(path.join(root, file)), `${file} is missing`);
    assert.match(fs.readFileSync(path.join(root, file), 'utf8'), IMPORT, `${file} no longer imports xlsx`);
  }
});
