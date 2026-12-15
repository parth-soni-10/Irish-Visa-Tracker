#!/usr/bin/env node
/**
 * Replay an archived source file through the same parser and diff the result
 * against the published office snapshot.
 *
 * The replay function is exported so the reconciliation workflow and the
 * archive-wide CI replay use exactly the same parser and diff.
 *
 *   node tools/qa/replay-source.mjs --office abuja --sha <sha256>
 *   node tools/qa/replay-source.mjs --office ankara --sha <sha256> --ocr
 *
 * Exit code 1 means the archive and the published rows disagree. It never
 * writes data; it is the audit path for an OCR misread or parser regression.
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';

import { parseDublin, parseOds, parsePdfReport } from '../data/scrape-embassies.mjs';
import {
  findSourceArtifact,
  readArtifactIndex,
  sourceArtifactBytes,
} from './source-artifacts.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');

export function arg(name, fallback = null) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

export function normalized(rows) {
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

export function diff(expected, actual) {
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

export function printDiff(result, out = console.error) {
  if (result.missing.length) out(`missing from replay (${result.missing.length}): ${result.missing.slice(0, 10).join(', ')}`);
  if (result.extra.length) out(`extra in replay (${result.extra.length}): ${result.extra.slice(0, 10).join(', ')}`);
  for (const change of result.changed.slice(0, 10)) {
    out(`changed ${change.number}: published ${change.expected}, replay ${change.actual}`);
  }
  if (result.changed.length > 10) out(`... ${result.changed.length - 10} more changed rows`);
}

/**
 * Parse one archived artifact and compare it with the current published file.
 * Throws a useful error when the artifact or parser is missing.
 */
export async function replayArtifact(dataDir, { office, sha256, ocr = false, allowLowConfidence = false, log = () => {}, warn = () => {} } = {}) {
  if (!office || !sha256) throw new Error('office and sha256 are required');
  const entry = findSourceArtifact(dataDir, { office, sha256 });
  if (!entry) {
    const available = readArtifactIndex(dataDir).artifacts
      .filter((candidate) => candidate.office === office)
      .slice(-5)
      .map((candidate) => candidate.sha256);
    throw new Error(`No archived artifact ${sha256} for ${office}.` +
      (available.length ? ` Recent hashes: ${available.join(', ')}` : ''));
  }
  const buffer = sourceArtifactBytes(dataDir, entry);
  const officePath = path.join(dataDir, `embassy-${office}.json`);
  let officeFile = { decisions: [] };
  try {
    officeFile = JSON.parse(readFileSync(officePath, 'utf8'));
  } catch {
    // A first reconciliation can run before an office file exists; the replay
    // is still useful and the diff will show every row as extra.
  }
  const reportDate = entry.report_date || officeFile.report_date;
  const published = (officeFile.decisions || []).filter(
    (row) => !reportDate || row.date === reportDate
  );

  let replayed;
  if (/\.(?:ods|xlsx)$/i.test(entry.file)) {
    replayed = parseOds(buffer).map((row) => ({ ...row, date: reportDate }));
  } else if (/\.pdf$/i.test(entry.file)) {
    const parsed = await parsePdfReport(buffer, {
      ocr: ocr || office === 'ankara',
      allowLowConfidence,
      slug: office,
      log,
      warn,
    });
    replayed = parsed.decisions.map((row) => ({ ...row, date: reportDate }));
  } else if (/\.html?$/i.test(entry.file)) {
    replayed = parseDublin(buffer.toString('utf8')).decisions.map((row) => ({
      ...row,
      date: reportDate,
    }));
  } else {
    throw new Error(`No replay parser for ${entry.file}`);
  }

  const result = diff(normalized(published), normalized(replayed));
  return {
    entry,
    reportDate,
    currentReport: Boolean(officeFile.report_date && reportDate === officeFile.report_date),
    published,
    replayed,
    result,
    total: result.missing.length + result.extra.length + result.changed.length,
  };
}

async function main() {
  const dataDir = arg('--data-dir', DATA);
  const office = arg('--office');
  const sha256 = arg('--sha');
  if (!office || !sha256) {
    console.error('Usage: node tools/qa/replay-source.mjs --office <slug> --sha <sha256> [--ocr]');
    process.exitCode = 2;
    return;
  }
  try {
    const replay = await replayArtifact(dataDir, {
      office,
      sha256,
      ocr: process.argv.includes('--ocr'),
      log: console.log,
      warn: console.error,
    });
    if (replay.total) {
      console.error(
        `Replay mismatch for ${office} ${sha256} (${replay.reportDate}): ` +
          `${replay.published.length} published, ${replay.replayed.length} replayed.`
      );
      printDiff(replay.result);
      process.exitCode = 1;
      return;
    }
    console.log(`Replay matches ${office} ${replay.reportDate}: ${replay.published.length} decisions (${sha256}).`);
  } catch (error) {
    console.error(`Replay failed: ${error.message}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
