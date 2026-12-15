#!/usr/bin/env node
/**
 * Audited reconciliation for a source file that the strict monotonic guards
 * rejected.
 *
 * The tool never publishes rows by itself. It replays the retained artifact,
 * shows the exact diff, and only with --accept and a named approver updates the
 * ingest baseline so the explicit correction can land on the next run. The
 * previous baseline and the replay evidence are written to
 * data/reconciliations/ before the baseline changes.
 *
 *   node tools/qa/reconcile-source.mjs --office abuja --sha <sha> --reason "official correction" --approver "name"
 *   node tools/qa/reconcile-source.mjs --office abuja --sha <sha> --reason "..." --approver "name" --accept
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { writeJSONIfChanged } from '../build/write-json.mjs';
import { arg, printDiff, replayArtifact } from './replay-source.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
const BASELINE = path.join(DATA, 'ingest-baseline.json');
const AUDIT = path.join(DATA, 'reconciliations.json');
const ARCHIVE = path.join(DATA, 'reconciliations');

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function main() {
  const office = arg('--office');
  const sha256 = arg('--sha');
  const reason = String(arg('--reason') || '').trim();
  const approver = String(arg('--approver') || '').trim();
  const accept = process.argv.includes('--accept');
  if (!office || !sha256) {
    console.error('Usage: node tools/qa/reconcile-source.mjs --office <slug> --sha <sha256> --reason <text> --approver <name> [--accept]');
    process.exitCode = 2;
    return;
  }

  let replay;
  try {
    replay = replayArtifact(DATA, { office, sha256, ocr: office === 'ankara' });
  } catch (error) {
    console.error(`Reconciliation replay failed: ${error.message}`);
    process.exitCode = 1;
    return;
  }

  console.log(`Office: ${office}`);
  console.log(`Artifact: ${sha256} (${replay.entry.file})`);
  console.log(`Report date: ${replay.reportDate || '(unknown)'}`);
  console.log(`Published rows: ${replay.published.length}; replayed rows: ${replay.replayed.length}`);
  console.log(`Diff: ${replay.result.missing.length} missing, ${replay.result.extra.length} extra, ${replay.result.changed.length} changed`);
  printDiff(replay.result, console.log);

  if (!accept) {
    console.log('\nDry run only. Add --accept with a reason and approver to update the baseline.');
    return;
  }
  if (!reason || !approver) {
    console.error('--accept requires both --reason and --approver so the exception is attributable.');
    process.exitCode = 2;
    return;
  }

  const baseline = readJson(BASELINE, { generated_at: null, offices: {} });
  const previous = baseline.offices && baseline.offices[office];
  if (!previous) {
    console.error(`No baseline entry for ${office}; run the normal ingest and baseline first.`);
    process.exitCode = 1;
    return;
  }
  const previousTotal = Number(previous.total) || 0;
  const proposedTotal = Number(arg('--total')) || Math.max(0,
    previousTotal + replay.result.extra.length - replay.result.missing.length);
  const nextEntry = {
    total: proposedTotal,
    report_date: replay.reportDate || previous.report_date,
    // The baseline checksum covers the whole office archive, not one report;
    // keep the existing value and let the invariant gate recompute it after
    // the corrected artifact is ingested.
    checksum: previous.checksum,
    reconciled_at: new Date().toISOString(),
    reconciliation_reason: reason,
    reconciliation_approver: approver,
  };
  const audit = {
    id: crypto.randomUUID(),
    office,
    artifact_sha256: sha256,
    artifact_file: replay.entry.file,
    report_date: replay.reportDate,
    previous_baseline: previous,
    next_baseline: nextEntry,
    diff: {
      missing: replay.result.missing.length,
      extra: replay.result.extra.length,
      changed: replay.result.changed.length,
      sample_missing: replay.result.missing.slice(0, 20),
      sample_extra: replay.result.extra.slice(0, 20),
      sample_changed: replay.result.changed.slice(0, 20),
    },
    reason,
    approver,
    accepted_at: new Date().toISOString(),
  };

  const auditFile = path.join(ARCHIVE, `${stamp()}-${office}.json`);
  fs.mkdirSync(ARCHIVE, { recursive: true });
  writeJSONIfChanged(auditFile, audit);
  const history = readJson(AUDIT, { generated_at: null, reconciliations: [] });
  history.generated_at = new Date().toISOString();
  history.reconciliations = [...(history.reconciliations || []), audit].slice(-200);
  writeJSONIfChanged(AUDIT, history);

  baseline.generated_at = new Date().toISOString();
  baseline.offices = { ...(baseline.offices || {}), [office]: nextEntry };
  writeJSONIfChanged(BASELINE, baseline);

  const indexFile = path.join(DATA, 'source-artifacts', 'index.json');
  const index = readJson(indexFile, { artifacts: [] });
  const artifact = (index.artifacts || []).find(
    (candidate) => candidate.office === office && candidate.sha256 === sha256
  );
  if (artifact) {
    artifact.reconciled_at = audit.accepted_at;
    artifact.reconciliation_id = audit.id;
    artifact.reconciliation_reason = reason;
    writeJSONIfChanged(indexFile, index);
  }

  console.log(`\nBaseline updated for ${office}: total ${previousTotal} -> ${proposedTotal}, report ${nextEntry.report_date}.`);
  console.log(`Audit: ${path.relative(ROOT, auditFile)}`);
  console.log('The next ingest run may now write the corrected artifact; run npm run rebuild:pages and the invariant gate afterward.');
}

if (path.resolve(process.argv[1] || '') === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`Reconciliation failed: ${error.stack || error.message}`);
    process.exitCode = 1;
  }
}
