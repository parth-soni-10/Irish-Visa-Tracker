#!/usr/bin/env node
/**
 * Replay every retained source artifact through the current parser.
 *
 * A parser change can pass unit tests while misreading a historical PDF. This
 * job proves that the exact bytes committed to GitHub are still interpretable,
 * records the parser version and replay checksum in the archive index, and
 * fails when a retained artifact no longer matches the published rows.
 *
 *   node tools/qa/replay-archive.mjs
 *   node tools/qa/replay-archive.mjs --write
 *   node tools/qa/replay-archive.mjs --office ankara --limit 10
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { decisionChecksum } from '../data/embassy-checksum.mjs';
import { replayArtifact } from './replay-source.mjs';
import { readArtifactIndex, artifactIndexPath } from './source-artifacts.mjs';
import { writeJSONIfChanged } from '../build/write-json.mjs';

export const REPLAY_PARSER_VERSION = 'replay-2026-12-01';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');

function arg(name, fallback = '') {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

/**
 * A current report is checked against the published rows. A historical report
 * cannot be: the office file retains only the latest report, so every older
 * artifact would look like thousands of extra rows. For those, the archived
 * checksum is the integrity contract: the exact retained bytes must still
 * parse to the same decisions they did at ingest.
 */
export function replayAccepted({ total, currentReport, sourceChecksum, replayChecksum }) {
  if (total === 0) return { passed: true, basis: 'published' };
  if (!currentReport && sourceChecksum && sourceChecksum === replayChecksum) {
    return { passed: true, basis: 'archived_checksum' };
  }
  return { passed: false, basis: currentReport ? 'published' : 'archived_checksum' };
}

function summaryFor(replay) {
  return {
    missing: replay.result.missing.length,
    extra: replay.result.extra.length,
    changed: replay.result.changed.length,
    sample_missing: replay.result.missing.slice(0, 20),
    sample_extra: replay.result.extra.slice(0, 20),
    sample_changed: replay.result.changed.slice(0, 20),
  };
}

export async function replayArchive({ dataDir = DATA, office = '', limit = 0, write = false, log = console.log } = {}) {
  const index = readArtifactIndex(dataDir);
  const artifacts = index.artifacts
    .filter((entry) => !office || entry.office === office)
    .slice(0, limit > 0 ? limit : undefined);
  const results = [];
  for (const entry of artifacts) {
    try {
      const replay = await replayArtifact(dataDir, {
        office: entry.office,
        sha256: entry.sha256,
        ocr: entry.office === 'ankara',
      });
      const replayChecksum = decisionChecksum(replay.replayed);
      const acceptance = replayAccepted({
        total: replay.total,
        currentReport: replay.currentReport,
        sourceChecksum: entry.source_checksum,
        replayChecksum,
      });
      const passed = acceptance.passed;
      entry.replayed_at = new Date().toISOString();
      entry.parser_version = REPLAY_PARSER_VERSION;
      entry.replay_checksum = replayChecksum;
      entry.replay_status = passed ? 'match' : 'mismatch';
      entry.replay_basis = acceptance.basis;
      entry.replay_diff = passed && acceptance.basis === 'archived_checksum'
        ? { missing: 0, extra: 0, changed: 0, note: 'historical artifact matches its archived checksum' }
        : summaryFor(replay);
      if (!passed) {
        log(`FAIL ${entry.office} ${entry.sha256.slice(0, 12)} ${entry.file}: ${replay.total} difference(s)`);
        results.push({ entry, replay, passed });
        continue;
      }
      log(`PASS ${entry.office} ${entry.sha256.slice(0, 12)} ${entry.file}: ${replay.replayed.length} rows (${acceptance.basis})`);
      results.push({ entry, replay, passed });
    } catch (error) {
      entry.replayed_at = new Date().toISOString();
      entry.parser_version = REPLAY_PARSER_VERSION;
      entry.replay_status = 'error';
      entry.replay_error = String(error.message || error).slice(0, 500);
      log(`ERROR ${entry.office} ${entry.sha256.slice(0, 12)} ${entry.file}: ${error.message}`);
      results.push({ entry, error, passed: false });
    }
  }
  if (results.length && write) writeJSONIfChanged(artifactIndexPath(dataDir), index);
  return {
    checked: results.length,
    passed: results.filter((result) => result.passed).length,
    failed: results.filter((result) => !result.passed).length,
    results,
  };
}

async function main() {
  const result = await replayArchive({
    office: arg('--office'),
    limit: Number(arg('--limit')) || 0,
    write: process.argv.includes('--write'),
  });
  console.log(`Archive replay: ${result.passed}/${result.checked} passed, ${result.failed} failed.`);
  if (result.failed) process.exitCode = 1;
}

if (path.resolve(process.argv[1] || '') === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`Archive replay failed: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
