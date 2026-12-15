#!/usr/bin/env node
/**
 * Release checklist.
 *
 * The workflow runs the build and the Node suite first; this script checks the
 * parts a green test run does not prove: the required workflows still exist,
 * the data manifest is present, and the deploy markers are in place. It prints
 * one line per check and exits 1 if any are missing.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const requiredFiles = [
  '.github/workflows/test.yml',
  '.github/workflows/scrape.yml',
  '.github/workflows/monitor.yml',
  '.github/workflows/alerts.yml',
  '.github/workflows/announcements.yml',
  'data/data_manifest.json',
  'data/reports/index.json',
  'data/freshness.json',
  'functions/[[path]].js',
  'wrangler.toml',
];

const checks = [];
for (const file of requiredFiles) {
  const exists = fs.existsSync(path.join(ROOT, file));
  checks.push({ label: file, ok: exists });
}

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
checks.push({ label: `package version ${pkg.version || 'unversioned'}`, ok: Boolean(pkg.version) });
checks.push({ label: 'build script runs the manual-corrections gate', ok: /verify-manual-corrections/.test(pkg.scripts?.build || '') });

const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'data_manifest.json'), 'utf8'));
checks.push({ label: 'manifest carries six offices', ok: Array.isArray(manifest.offices) && manifest.offices.length === 6 });

let failed = 0;
for (const check of checks) {
  console.log(`${check.ok ? 'ok  ' : 'FAIL'} ${check.label}`);
  if (!check.ok) failed += 1;
}
console.log(`\n${checks.length - failed}/${checks.length} release checks passed.`);
if (failed) process.exit(1);
