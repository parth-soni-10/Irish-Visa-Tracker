#!/usr/bin/env node
/**
 * Reproducibility check for the generated data files.
 *
 * Run each deterministic generator twice and compare the bytes. A generator
 * that inserts the current clock on every run, iterates a Set in insertion
 * order or reads a directory in platform order will change on the second run;
 * that is a diff no data change explains. The check is intentionally limited to
 * files whose timestamp is allowed to stay stable when the contents match.
 *
 *   node tools/qa/build-repro.mjs
 */

import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const GENERATORS = [
  { tool: 'search/build-search-index.mjs', outputs: ['data/search_index.json', 'data/search_index/manifest.json'] },
  { tool: 'data/cohort-analysis.mjs', outputs: ['data/cohort-analysis.json'] },
  { tool: 'build/country-pages.mjs', outputs: ['data/country-pages.json'] },
  { tool: 'data/verified-summaries.mjs', outputs: ['data/verified-summaries.json'] },
];

function hash(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function run(tool) {
  execFileSync(process.execPath, [path.join(ROOT, 'tools', tool), '--write'], {
    cwd: ROOT,
    stdio: 'ignore',
  });
}

export function checkReproducibility({ generators = GENERATORS, root = ROOT } = {}) {
  const results = [];
  for (const generator of generators) {
    const files = generator.outputs.map((relative) => path.join(root, relative));
    run(generator.tool);
    const first = files.map((file) => (fs.existsSync(file) ? hash(file) : 'missing'));
    run(generator.tool);
    const second = files.map((file) => (fs.existsSync(file) ? hash(file) : 'missing'));
    results.push({
      tool: generator.tool,
      ok: first.every((value, index) => value === second[index]),
      files: generator.outputs,
    });
  }
  return { ok: results.every((result) => result.ok), results };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const report = checkReproducibility();
  for (const result of report.results) {
    console.log(`${result.ok ? 'ok  ' : 'FAIL'} ${result.tool} (${result.files.join(', ')})`);
  }
  if (!report.ok) process.exit(1);
}
