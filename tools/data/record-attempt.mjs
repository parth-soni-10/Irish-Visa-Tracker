#!/usr/bin/env node
/**
 * Record one ingestion attempt in the append-only reliability ledger.
 *
 * Workflows call this from an always() step, so a failed run leaves evidence
 * instead of only a red check. Scrape runs use --from-manifest to record every
 * office status separately.
 *
 *   node tools/data/record-attempt.mjs --stream stamp-1g --outcome success
 *   node tools/data/record-attempt.mjs --stream embassies --from-manifest
 *   node tools/data/record-attempt.mjs --stream dispatch --outcome dispatch_failed --reason "..."
 *
 * --data-dir points at a scratch copy for tests; production always writes data/.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { appendIngestAttempt, writeRunSlo, writeStreamFreshness } from './reliability.mjs';
import { parseOfficeStatus } from '../../shared/office-status.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');

function arg(name, fallback = '') {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function normalizeOutcome(value) {
  const text = String(value || '').trim().toLowerCase();
  if (text === 'success' || text === 'ok') return 'success';
  if (text === 'cancelled' || text === 'canceled') return 'failure';
  if (text === 'skipped') return 'skipped';
  if (text === 'failure' || text === 'failed' || text === 'error') return 'failure';
  return text || 'unknown';
}

function common(extra = {}) {
  return {
    actor: process.env.GITHUB_ACTOR || process.env.USER || 'local',
    run_url: process.env.GITHUB_RUN_URL || '',
    ...extra,
  };
}

function fromManifest(dataDir) {
  const manifest = readJson(path.join(dataDir, 'data_manifest.json'), { offices: [] });
  const offices = Array.isArray(manifest.offices) ? manifest.offices : [];
  const recorded = [];
  for (const office of offices) {
    if (!office || !office.slug) continue;
    const rawStatus = parseOfficeStatus(office.status, 'official');
    const outcome = rawStatus === 'error'
      ? 'source_unavailable'
      : rawStatus === 'ocr_required'
        ? 'ocr_quarantine'
        : 'success';
    recorded.push(appendIngestAttempt(common({
      stream: 'embassy-ingest',
      office: office.slug,
      outcome,
      reason: office.note || (rawStatus === 'error' ? 'office ingest failed; see workflow run' : ''),
      source_url: office.source_file || office.source_url || '',
      report_date: office.report_date || '',
      details: {
        manifest_status: rawStatus,
        decisions: Number(office.decisions) || 0,
        archive_decisions: Number(office.archive_decisions) || 0,
      },
    }), { dataDir }));
  }
  return recorded;
}

function main() {
  const dataDir = arg('--data-dir') || DATA;
  let recorded = [];
  if (process.argv.includes('--from-manifest')) {
    recorded = fromManifest(dataDir);
  } else {
    const stream = arg('--stream');
    if (!stream) {
      console.error('Usage: node tools/data/record-attempt.mjs --stream <id> [--office <slug>] --outcome <outcome>');
      process.exitCode = 2;
      return;
    }
    recorded = [appendIngestAttempt(common({
      stream,
      office: arg('--office') || null,
      outcome: normalizeOutcome(arg('--outcome', 'unknown')),
      reason: arg('--reason') || '',
      source_url: arg('--source-url') || '',
      artifact_sha256: arg('--artifact-sha') || '',
      parser_version: arg('--parser-version') || '',
      report_date: arg('--report-date') || '',
      attempted_at: arg('--attempted-at') || new Date().toISOString(),
      details: arg('--details') ? (() => {
        try { return JSON.parse(arg('--details')); } catch { return { raw: arg('--details') }; }
      })() : null,
    }), { dataDir })];
  }
  // Both files are derived from the ledger. The site build regenerates them,
  // so every workflow that publishes an attempt must write the same versions
  // before staging or the build-clean gate will reject the PR.
  writeStreamFreshness(dataDir);
  writeRunSlo(dataDir);
  for (const attempt of recorded) {
    console.log(`Recorded ${attempt.stream}${attempt.office ? `/${attempt.office}` : ''}: ${attempt.outcome}`);
  }
  if (!recorded.length) console.log('No attempts were recorded.');
}

try {
  main();
} catch (error) {
  console.error(`Could not record ingestion attempt: ${error.stack || error.message}`);
  process.exitCode = 1;
}
