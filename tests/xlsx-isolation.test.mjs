/**
 * SheetJS stays off the request path.
 *
 * The npm `xlsx` package carries a high-severity advisory with no fix
 * (docs/security/xlsx-risk.md). That is survivable only while the parser is
 * confined to the scheduled scrape toolchain, never imported by a Worker
 * module, and while the browser build that writes exports stays pinned.
 */
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const IMPORT_XLSX = /(?:from\s+['"]xlsx['"]|require\(\s*['"]xlsx['"]\s*\))/;

async function sourceFiles(dir) {
  const entries = await readdir(path.join(ROOT, dir), { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const relative = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...await sourceFiles(relative));
    else if (/\.(?:mjs|js)$/.test(entry.name)) files.push(relative);
  }
  return files;
}

test('no Worker module imports the SheetJS parser', async () => {
  const offenders = [];
  for (const file of await sourceFiles('functions')) {
    const source = await readFile(path.join(ROOT, file), 'utf8');
    if (IMPORT_XLSX.test(source)) offenders.push(file);
  }
  assert.deepEqual(offenders, [], 'xlsx must not be reachable from a request handler');
});

test('the browser loads SheetJS only from the pinned CDN build', async () => {
  const source = await readFile(path.join(ROOT, 'scripts/index.js'), 'utf8');
  assert.doesNotMatch(source, IMPORT_XLSX, 'the browser script never imports the npm package');
  assert.match(
    source,
    /cdn\.jsdelivr\.net\/npm\/xlsx@\d+\.\d+\.\d+\/dist\/xlsx\.full\.min\.js/,
    'the export helper pins an exact SheetJS version'
  );
});

test('the advisory and its accepted scope are recorded', async () => {
  const decision = await readFile(path.join(ROOT, 'docs/security/xlsx-risk.md'), 'utf8');
  for (const id of ['GHSA-4r6h-8v6p-xvw6', 'GHSA-5pgg-2g8v-p4x9']) {
    assert.match(decision, new RegExp(id));
  }
  assert.match(decision, /Review by/i);
  assert.match(decision, /fixAvailable: false/);
});
