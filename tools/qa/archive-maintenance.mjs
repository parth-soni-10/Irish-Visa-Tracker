#!/usr/bin/env node
/**
 * Audit, scrub and restore-test the raw source archive.
 *
 * The archive is committed to Git because it is the audit trail for every
 * parsed row. That only works while it stays small and readable. This tool
 * checks every indexed file against its SHA-256 and size, flags orphan files,
 * enforces the documented per-office retention, and proves a latest artifact
 * can still be read from a temporary restore directory.
 *
 *   node tools/qa/archive-maintenance.mjs
 *   node tools/qa/archive-maintenance.mjs --json
 *   node tools/qa/archive-maintenance.mjs --apply   # prune beyond retention
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { DEFAULT_RETENTION, readArtifactIndex } from './source-artifacts.mjs';
import { writeJSONIfChanged } from '../build/write-json.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
const MAX_TOTAL_BYTES = Number(process.env.ARCHIVE_MAX_TOTAL_BYTES) || 250 * 1024 * 1024;
const MAX_FILE_BYTES = 25 * 1024 * 1024;

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function walkFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

function officeCount(index) {
  const counts = {};
  for (const entry of index.artifacts) counts[entry.office] = (counts[entry.office] || 0) + 1;
  return counts;
}

export function auditArchive({ dataDir = DATA, apply = false } = {}) {
  const index = readArtifactIndex(dataDir);
  const findings = [];
  const referenced = new Set();
  let totalBytes = 0;

  for (const entry of index.artifacts) {
    const file = path.join(dataDir, ...String(entry.file || '').split('/'));
    if (!entry.file) {
      findings.push({ level: 'error', code: 'missing-file-field', office: entry.office, sha256: entry.sha256 });
      continue;
    }
    referenced.add(path.resolve(file));
    if (!fs.existsSync(file)) {
      findings.push({ level: 'error', code: 'missing-file', office: entry.office, sha256: entry.sha256, file: entry.file });
      continue;
    }
    const buffer = fs.readFileSync(file);
    totalBytes += buffer.length;
    if (buffer.length !== Number(entry.bytes)) {
      findings.push({ level: 'error', code: 'size-mismatch', office: entry.office, sha256: entry.sha256, file: entry.file, expected: entry.bytes, actual: buffer.length });
    }
    const digest = sha256(buffer);
    if (digest !== entry.sha256) {
      findings.push({ level: 'error', code: 'checksum-mismatch', office: entry.office, sha256: entry.sha256, file: entry.file, actual: digest });
    }
    if (buffer.length > MAX_FILE_BYTES) {
      findings.push({ level: 'error', code: 'file-too-large', office: entry.office, file: entry.file, bytes: buffer.length });
    }
  }

  const counts = officeCount(index);
  const overRetention = [];
  for (const [office, count] of Object.entries(counts)) {
    if (count > DEFAULT_RETENTION) overRetention.push({ office, count, retention: DEFAULT_RETENTION });
  }
  for (const item of overRetention) {
    findings.push({ level: 'warn', code: 'over-retention', ...item });
  }
  if (totalBytes > MAX_TOTAL_BYTES) {
    findings.push({ level: 'warn', code: 'archive-too-large', bytes: totalBytes, limit: MAX_TOTAL_BYTES });
  }

  const allFiles = walkFiles(path.join(dataDir, 'source-artifacts'))
    .filter((file) => path.basename(file) !== 'index.json');
  const orphans = allFiles.filter((file) => !referenced.has(path.resolve(file)));
  for (const file of orphans) {
    findings.push({ level: 'warn', code: 'orphan-file', file: path.relative(dataDir, file).replace(/\\/g, '/') });
  }

  let removed = 0;
  if (apply && overRetention.length) {
    for (const item of overRetention) {
      const entries = index.artifacts
        .filter((entry) => entry.office === item.office)
        .sort((a, b) => String(b.first_seen_at).localeCompare(String(a.first_seen_at)));
      const keep = new Set(entries.slice(0, DEFAULT_RETENTION).map((entry) => entry.sha256));
      for (const entry of entries) {
        if (keep.has(entry.sha256)) continue;
        try {
          fs.unlinkSync(path.join(dataDir, ...String(entry.file).split('/')));
          removed += 1;
        } catch {
          // The index is still compacted below; a missing file is an audit error.
        }
      }
      index.artifacts = index.artifacts.filter(
        (entry) => entry.office !== item.office || keep.has(entry.sha256)
      );
    }
    writeJSONIfChanged(path.join(dataDir, 'source-artifacts', 'index.json'), index);
  }

  return {
    generated_at: new Date().toISOString(),
    artifacts: index.artifacts.length,
    offices: counts,
    total_bytes: totalBytes,
    max_total_bytes: MAX_TOTAL_BYTES,
    retention_per_office: DEFAULT_RETENTION,
    findings,
    removed,
    ok: findings.every((finding) => finding.level !== 'error'),
  };
}

export function restoreTest({ dataDir = DATA } = {}) {
  const index = readArtifactIndex(dataDir);
  const latestByOffice = new Map();
  for (const entry of index.artifacts) {
    const current = latestByOffice.get(entry.office);
    if (!current || String(entry.first_seen_at) > String(current.first_seen_at)) {
      latestByOffice.set(entry.office, entry);
    }
  }
  if (!latestByOffice.size) return { ok: true, checked: 0, message: 'archive is empty; nothing to restore yet' };
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ivt-restore-'));
  const results = [];
  try {
    for (const entry of latestByOffice.values()) {
      const source = path.join(dataDir, ...String(entry.file).split('/'));
      const target = path.join(temp, path.basename(entry.file));
      try {
        fs.copyFileSync(source, target);
        const digest = sha256(fs.readFileSync(target));
        results.push({ office: entry.office, sha256: entry.sha256, ok: digest === entry.sha256 });
      } catch (error) {
        results.push({ office: entry.office, sha256: entry.sha256, ok: false, error: error.message });
      }
    }
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
  return { ok: results.every((result) => result.ok), checked: results.length, results };
}

function main() {
  const apply = process.argv.includes('--apply');
  const result = auditArchive({ dataDir: DATA, apply });
  const restore = process.argv.includes('--restore') ? restoreTest({ dataDir: DATA }) : null;
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ audit: result, restore }, null, 2));
  } else {
    for (const finding of result.findings) {
      console[`${finding.level}`](`${finding.level.toUpperCase()} ${finding.code}: ${finding.office || finding.file || ''}`);
    }
    console.log(`Archive: ${result.artifacts} artifacts, ${(result.total_bytes / 1024 / 1024).toFixed(1)} MiB, ${result.findings.length} finding(s).`);
    if (restore) console.log(`Restore test: ${restore.ok ? 'PASS' : 'FAIL'} (${restore.checked} artifact(s)).`);
    if (!result.ok || (restore && !restore.ok)) process.exitCode = 1;
  }
  if (!result.ok || (restore && !restore.ok)) process.exitCode = 1;
}

if (path.resolve(process.argv[1] || '') === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`Archive maintenance failed: ${error.stack || error.message}`);
    process.exitCode = 1;
  }
}
