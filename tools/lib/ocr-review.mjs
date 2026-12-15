#!/usr/bin/env node
/**
 * Review queue for quarantined Ankara OCR captures.
 *
 * Quarantine protects correctness, but without a recovery loop a low-confidence
 * capture can freeze the office forever. This tool surfaces the exact artifact,
 * confidence and suspicious words; --accept writes a reviewer-attributed
 * override tied to the artifact SHA-256, which the next ingest applies to those
 * exact bytes only. --reject keeps the quarantine and records why.
 *
 *   node tools/lib/ocr-review.mjs --refresh
 *   node tools/lib/ocr-review.mjs
 *   node tools/lib/ocr-review.mjs --accept --id <queue-id> --reviewer "name" --reason "checked against the PDF"
 *   node tools/lib/ocr-review.mjs --reject --id <queue-id> --reviewer "name" --reason "page is illegible"
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { replayArtifact } from '../qa/replay-source.mjs';
import { readArtifactIndex } from '../qa/source-artifacts.mjs';
import { writeJSONIfChanged } from '../build/write-json.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
const QUEUE = path.join(DATA, 'ocr-review.json');
const OVERRIDES = path.join(DATA, 'ocr-overrides.json');
const AUDIT = path.join(DATA, 'ocr-review-audit.json');

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function arg(name, fallback = '') {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

function entryKey(office, sha, reportDate) {
  return `${office}:${sha || 'no-sha'}:${reportDate || 'no-date'}`;
}

export function buildQueue({ dataDir = DATA } = {}) {
  const manifest = readJson(path.join(dataDir, 'data_manifest.json'), { offices: [] });
  const index = readArtifactIndex(dataDir);
  const bySha = new Map((index.artifacts || []).map((entry) => [entry.sha256, entry]));
  const previous = readJson(path.join(dataDir, 'ocr-review.json'), { queue: [] });
  const existing = new Map((previous.queue || []).map((entry) => [entry.id, entry]));
  const queue = [];
  for (const office of manifest.offices || []) {
    const metrics = office.ocr_metrics || {};
    if (office.status !== 'ocr_required' && !metrics.low_confidence) continue;
    const sha = office.source_sha256 || '';
    const reportDate = office.report_date || null;
    const id = entryKey(office.slug, sha, reportDate);
    const prior = existing.get(id);
    if (prior && prior.status !== 'pending') {
      queue.push(prior);
      continue;
    }
    const artifact = sha ? bySha.get(sha) : null;
    queue.push({
      id,
      office: office.slug,
      report_date: reportDate,
      status: prior ? prior.status : 'pending',
      source_file: office.source_file || null,
      artifact_sha256: sha || null,
      artifact_file: artifact ? artifact.file : null,
      source_artifact: artifact ? artifact.file : null,
      confidence: metrics.mean_confidence ?? null,
      decision_confidence: metrics.decision_confidence ?? null,
      low_confidence_words: metrics.low_confidence_words || [],
      note: office.note || null,
      first_seen_at: prior ? prior.first_seen_at : new Date().toISOString(),
      last_seen_at: new Date().toISOString(),
    });
  }
  const result = {
    generated_at: new Date().toISOString(),
    queue,
    counts: {
      pending: queue.filter((entry) => entry.status === 'pending').length,
      accepted: queue.filter((entry) => entry.status === 'accepted').length,
      rejected: queue.filter((entry) => entry.status === 'rejected').length,
    },
  };
  writeJSONIfChanged(path.join(dataDir, 'ocr-review.json'), result);
  return result;
}

function appendAudit(record) {
  const audit = readJson(AUDIT, { generated_at: null, reviews: [] });
  audit.generated_at = new Date().toISOString();
  audit.reviews = [...(audit.reviews || []), record].slice(-500);
  writeJSONIfChanged(AUDIT, audit);
}

async function decide({ accept, dataDir, id, reviewer, reason, log = console.log }) {
  if (!reviewer || !reason) throw new Error('--reviewer and --reason are required for an audited decision');
  const queueFile = path.join(dataDir, 'ocr-review.json');
  const queue = readJson(queueFile, { queue: [] });
  const entry = (queue.queue || []).find((candidate) => candidate.id === id);
  if (!entry) throw new Error(`No OCR queue entry ${id}; run --refresh first`);
  if (entry.status !== 'pending' && entry.status !== 'accepted' && entry.status !== 'rejected') {
    throw new Error(`OCR queue entry ${id} has unsupported status ${entry.status}`);
  }
  if (!entry.artifact_sha256) throw new Error(`OCR entry ${id} has no artifact SHA; cannot tie a review to bytes`);

  let override = null;
  if (accept) {
    const replay = await replayArtifact(dataDir, {
      office: entry.office,
      sha256: entry.artifact_sha256,
      ocr: true,
      allowLowConfidence: true,
    });
    if (!replay.replayed.length) throw new Error(`Replay of ${entry.artifact_sha256} produced no decisions`);
    override = {
      office: entry.office,
      sha256: entry.artifact_sha256,
      report_date: replay.reportDate || entry.report_date,
      status: 'accepted',
      reviewer,
      note: reason,
      reviewed_at: new Date().toISOString(),
      decisions: replay.replayed.map((row) => ({ number: row.number, decision: row.decision })),
      ocr_metrics: {
        mean_confidence: entry.confidence,
        decision_confidence: entry.decision_confidence,
        low_confidence_words: entry.low_confidence_words,
      },
    };
    const overrides = readJson(OVERRIDES, { generated_at: null, overrides: [] });
    overrides.generated_at = new Date().toISOString();
    overrides.overrides = (overrides.overrides || [])
      .filter((candidate) => !(candidate.office === entry.office && candidate.sha256 === entry.artifact_sha256))
      .concat(override)
      .slice(-100);
    writeJSONIfChanged(OVERRIDES, overrides);
  }

  entry.status = accept ? 'accepted' : 'rejected';
  entry.reviewed_by = reviewer;
  entry.review_reason = reason;
  entry.reviewed_at = new Date().toISOString();
  writeJSONIfChanged(queueFile, queue);
  appendAudit({
    id: crypto.randomUUID(),
    queue_id: entry.id,
    office: entry.office,
    artifact_sha256: entry.artifact_sha256,
    decision: accept ? 'accepted' : 'rejected',
    reviewer,
    reason,
    reviewed_at: entry.reviewed_at,
    decisions: override ? override.decisions.length : 0,
  });
  log(`OCR ${accept ? 'accepted' : 'rejected'}: ${entry.office} ${entry.artifact_sha256.slice(0, 12)} by ${reviewer}`);
  return entry;
}

async function main() {
  if (process.argv.includes('--refresh')) {
    const result = buildQueue();
    console.log(`OCR queue: ${result.counts.pending} pending, ${result.counts.accepted} accepted, ${result.counts.rejected} rejected.`);
    return;
  }
  const id = arg('--id');
  if (process.argv.includes('--accept') || process.argv.includes('--reject')) {
    if (!id) throw new Error('--id is required');
    await decide({
      accept: process.argv.includes('--accept'),
      id,
      reviewer: arg('--reviewer') || process.env.OCR_REVIEWER || '',
      reason: arg('--reason') || process.env.OCR_REVIEW_REASON || '',
    });
    return;
  }
  const queue = readJson(QUEUE, { queue: [] });
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(queue, null, 2));
    return;
  }
  for (const entry of queue.queue || []) {
    if (entry.status !== 'pending') continue;
    console.log(`${entry.id} | ${entry.office} ${entry.report_date || ''} | mean ${entry.confidence ?? '?'} / decision ${entry.decision_confidence ?? '?'}`);
    if (entry.low_confidence_words && entry.low_confidence_words.length) {
      console.log(`  suspicious words: ${entry.low_confidence_words.join(', ')}`);
    }
    console.log(`  artifact: ${entry.source_artifact || entry.artifact_sha256 || '(missing)'}`);
  }
  if (!(queue.queue || []).some((entry) => entry.status === 'pending')) console.log('OCR queue is empty.');
}

if (path.resolve(process.argv[1] || '') === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`OCR review failed: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
