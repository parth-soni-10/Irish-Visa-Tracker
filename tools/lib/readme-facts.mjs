#!/usr/bin/env node
/**
 * Generate the data facts in README.md from the manifest.
 *
 * The README used to carry hand-maintained counts that drifted three times in
 * one week. The block between the markers is now generated; a test fails when
 * the committed text and data/data_manifest.json disagree.
 *
 *   node tools/lib/readme-facts.mjs --write
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeFileIfChanged } from '../build/write-json.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const START = '<!-- data-facts:start -->';
const END = '<!-- data-facts:end -->';

function readJson(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function formatNumber(value) {
  return String(Number(value) || 0).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function readmeDataFacts(root = ROOT) {
  const manifest = readJson(path.join(root, 'data', 'data_manifest.json'), {}) || {};
  const offices = Array.isArray(manifest.offices) ? manifest.offices : [];
  const tracker = readJson(path.join(root, 'data', 'visa_decisions.json'), []);
  const trackerRows = Array.isArray(tracker) ? tracker : [];
  const placeholders = trackerRows.filter((row) => String(Array.isArray(row) ? row[1] : row && row.number || '').startsWith('NO_FILE_')).length;
  const archiveReports = {};
  for (const office of offices) {
    archiveReports[office.slug] = Array.isArray(office.archive_reports) ? office.archive_reports.length : 0;
  }
  return {
    offices: offices.length,
    latestRows: offices.reduce((sum, office) => sum + (Number(office.decisions) || 0), 0),
    archiveRows: offices.reduce((sum, office) => sum + (Number(office.archive_decisions) || 0), 0),
    trackerRows: trackerRows.length,
    trackerDecisions: trackerRows.length - placeholders,
    trackerPlaceholders: placeholders,
    archiveReports,
  };
}

export function renderReadmeFacts(facts) {
  const reports = facts.archiveReports || {};
  return [
    START,
    `- **${formatNumber(facts.latestRows)} latest-report rows** across the six offices; the dated archives contain **${formatNumber(facts.archiveRows)} rows**.`,
    `- New Delhi’s daily tracker contains **${formatNumber(facts.trackerDecisions)} decisions plus ${formatNumber(facts.trackerPlaceholders)} dated placeholders** (${formatNumber(facts.trackerRows)} tracker rows).`,
    `- Weekly PDF offices keep their historical report dates: Abu Dhabi has ${facts.archiveReports?.['abu-dhabi'] || 0} dated reports, Abuja ${reports.abuja || 0} and Ankara ${reports.ankara || 0}.`,
    END,
  ].join('\n');
}

export function syncReadme({ root = ROOT, write = false } = {}) {
  const file = path.join(root, 'README.md');
  const source = fs.readFileSync(file, 'utf8');
  const pattern = new RegExp(`${START}[\\s\\S]*?${END}`, 'm');
  if (!pattern.test(source)) {
    throw new Error('README.md is missing the data-facts markers');
  }
  // Write the block with the file's own line endings: a CRLF checkout (Windows)
  // must not read as stale, and a rewrite must not leave mixed endings.
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const block = renderReadmeFacts(readmeDataFacts(root)).replace(/\n/g, eol);
  const next = source.replace(pattern, () => block);
  const changed = next !== source;
  if (write && changed) writeFileIfChanged(file, next);
  return { changed, block };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = syncReadme({ write: process.argv.includes('--write') });
  console.log(result.changed
    ? (process.argv.includes('--write') ? 'README data facts written.' : 'README data facts are stale; run with --write.')
    : 'README data facts are current.');
  if (result.changed && !process.argv.includes('--write')) process.exitCode = 1;
}
