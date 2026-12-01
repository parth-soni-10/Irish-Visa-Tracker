#!/usr/bin/env node
/**
 * Replay an archived source file through the same parser and diff the result
 * against the published office snapshot.
 *
 *   node tools/replay-source.mjs --office abuja --sha <sha256>
 *   node tools/replay-source.mjs --office ankara --sha <sha256> --ocr
 *
 * Exit code 1 means the archive and the published rows disagree. It never
 * writes data; it is the audit path for an OCR misread or parser regression.
 */

import path from 'path';
import { fileURLToPath } from 'url';

import { parseDublin, parseOds, parsePdfReport } from './scrape-embassies.mjs';
import {
  findSourceArtifact,
  readArtifactIndex,
  sourceArtifactBytes,
} from './source-artifacts.mjs';
import { readFileSync } from 'fs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'data');

function arg(name, fallback = null) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

function normalized(rows) {
  const map = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const number = String(row && row.number != null ? row.number : '').replace(/\D/g, '');
    const raw = String(row && row.decision != null ? row.decision : '').trim().toLowerCase();
    const decision = raw === 'approved' || raw === 'granted'
      ? 'Approved'
      : raw === 'refused' || raw === 'rejected'
        ? 'Refused'
        : null;
    if (number && decision) map.set(number, decision);
  }
  return map;
}

function diff(expected, actual) {
  const missing = [];
  const extra = [];
  const changed = [];
  for (const [number, decision] of expected) {
    if (!actual.has(number)) missing.push(number);
    else if (actual.get(number) !== decision) {
      changed.push({ number, expected: decision, actual: actual.get(number) });
    }
  }
  for (const number of actual.keys()) {
    if (!expected.has(number)) extra.push(number);
  }
  return { missing, extra, changed };
}

function printDiff(result) {
  if (result.missing.length) console.error(`missing from replay (${result.missing.length}): ${result.missing.slice(0, 10).join(', ')}`);
  if (result.extra.length) console.error(`extra in replay (${result.extra.length}): ${result.extra.slice(0, 10).join(', ')}`);
  for (const change of result.changed.slice(0, 10)) {
    console.error(`changed ${change.number}: published ${change.expected}, replay ${change.actual}`);
  }
  if (result.changed.length > 10) console.error(`... ${result.changed.length - 10} more changed rows`);
}

async function main() {
  const dataDir = arg('--data-dir', DATA);
  const office = arg('--office');
  const sha256 = arg('--sha');
  if (!office || !sha256) {
    console.error('Usage: node tools/replay-source.mjs --office <slug> --sha <sha256> [--ocr]');
    process.exitCode = 2;
    return;
  }
  const entry = findSourceArtifact(dataDir, { office, sha256 });
  if (!entry) {
    // A clear inventory makes a typo or a pruned artifact diagnosable without
    // reaching for git history.
    const available = readArtifactIndex(dataDir).artifacts
      .filter((candidate) => candidate.office === office)
      .slice(-5)
      .map((candidate) => candidate.sha256);
    console.error(`No archived artifact ${sha256} for ${office}.`);
    if (available.length) console.error(`Recent ${office} hashes: ${available.join(', ')}`);
    process.exitCode = 1;
    return;
  }
  const buffer = sourceArtifactBytes(dataDir, entry);
  const officeFile = JSON.parse(readFileSync(path.join(dataDir, `embassy-${office}.json`), 'utf8'));
  const reportDate = entry.report_date || officeFile.report_date;
  const published = (officeFile.decisions || []).filter(
    (row) => !reportDate || row.date === reportDate
  );

  let replayed;
  if (/\.(?:ods|xlsx)$/i.test(entry.file)) {
    replayed = parseOds(buffer).map((row) => ({ ...row, date: reportDate }));
  } else if (/\.pdf$/i.test(entry.file)) {
    const parsed = await parsePdfReport(buffer, {
      ocr: process.argv.includes('--ocr') || office === 'ankara',
      slug: office,
      log: console.log,
      warn: console.error,
    });
    replayed = parsed.decisions.map((row) => ({ ...row, date: reportDate }));
  } else if (/\.html?$/i.test(entry.file)) {
    replayed = parseDublin(buffer.toString('utf8')).decisions.map((row) => ({
      ...row,
      date: reportDate,
    }));
  } else {
    console.error(`No replay parser for ${entry.file}`);
    process.exitCode = 2;
    return;
  }

  const result = diff(normalized(published), normalized(replayed));
  const total = result.missing.length + result.extra.length + result.changed.length;
  if (total) {
    console.error(
      `Replay mismatch for ${office} ${sha256} (${reportDate}): ` +
        `${published.length} published, ${replayed.length} replayed.`
    );
    printDiff(result);
    process.exitCode = 1;
    return;
  }
  console.log(`Replay matches ${office} ${reportDate}: ${published.length} decisions (${sha256}).`);
}

main().catch((error) => {
  console.error(`Replay failed: ${error.stack || error.message}`);
  process.exitCode = 1;
});
