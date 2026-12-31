#!/usr/bin/env node
/**
 * Back up the stored decision history to a dated folder outside the site.
 *
 * The copy lives in docs/backups/decisions/<YYYY-MM-DD>/. That directory is
 * repository data, not part of .pages-dist, and .assetsignore excludes it from
 * the Pages asset root. Each day's folder carries a manifest with the size and
 * SHA-256 of every file. Copies older than 30 days are removed in the same run.
 *
 *   node tools/data/decision-backup.mjs --write
 *   node tools/data/decision-backup.mjs --write --date 2026-12-12
 *
 * The backup list is explicit on purpose. tests/decision-backup.test.mjs scans
 * data/ for stored decision files and fails when a new one is not listed here,
 * so adding an office file cannot silently leave it out of the daily copy.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { writeJSONIfChanged } from '../build/write-json.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const BACKUP_ROOT = 'docs/backups/decisions';
export const KEEP_DAYS = 30;

/** Every stored decision file, plus the state the build/report tools write. */
export const BACKUP_FILES = [
  'data/visa_decisions.json',
  'data/embassy-abu-dhabi.json',
  'data/embassy-abuja.json',
  'data/embassy-ankara.json',
  'data/embassy-beijing.json',
  'data/embassy-dublin.json',
  'data/embassy-new-delhi.json',
  'data/visa_meta.json',
  'data/data_manifest.json',
  'data/freshness.json',
  'data/last-updated.json',
  'data/office-figure-history.json',
  'data/stream-freshness.json',
  'data/run-slo.json',
  'data/reports/index.json',
  'data/source-artifacts/index.json',
];

/**
 * Names that mean "stored decision history". Keep this in step with the data
 * tree; the guard test reports any match that is missing from BACKUP_FILES.
 */
export const STORED_DECISION_PATTERNS = [
  /^data\/embassy-[^/]+\.json$/,
  /^data\/visa_decisions(?:[._-][^/]+)?\.json$/,
  /^data\/(?:visa_meta|data_manifest|freshness|last-updated|office-figure-history|stream-freshness|run-slo)\.json$/,
  /^data\/reports\/(?:[^/]+\/)?index\.json$/,
  /^data\/source-artifacts\/index\.json$/,
];

/**
 * Files whose change makes a same-day backup worth rewriting. The other
 * backed-up files carry run timestamps and cache-busting notes that move on a
 * repeat read of unchanged data; treating those stamps as a new snapshot made
 * every duplicate daily scrape publish a timestamp-only data PR.
 */
export function isDecisionContentPath(file) {
  const normalized = String(file || '').replace(/\\/g, '/');
  return normalized === 'data/visa_decisions.json'
    || /^data\/embassy-[a-z0-9-]+\.json$/.test(normalized)
    || normalized === 'data/office-figure-history.json'
    || normalized === 'data/reports/index.json'
    || normalized === 'data/source-artifacts/index.json';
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

/** Files under data/ whose names match a stored decision-history pattern. */
export function listStoredDecisionFiles(root = ROOT) {
  return walkFiles(path.join(root, 'data'))
    .map((file) => path.relative(root, file).replace(/\\/g, '/'))
    .filter((file) => STORED_DECISION_PATTERNS.some((pattern) => pattern.test(file)))
    .sort();
}

/** Stored decision files that BACKUP_FILES would miss. */
export function missingBackupFiles(root = ROOT) {
  return listStoredDecisionFiles(root).filter((file) => !BACKUP_FILES.includes(file));
}

export function hashFile(file) {
  const buffer = fs.readFileSync(file);
  return {
    size: buffer.length,
    sha256: crypto.createHash('sha256').update(buffer).digest('hex'),
  };
}

export function todayUtc(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

/**
 * Delete dated backup folders older than the retention window. Only entries
 * whose names are ISO dates are touched; the manifest and any other file stay.
 */
export function pruneBackups({ root = ROOT, today, backupRoot = BACKUP_ROOT, keepDays = KEEP_DAYS } = {}) {
  if (!DATE_RE.test(String(today || ''))) throw new Error(`invalid backup date: ${today}`);
  const base = path.join(root, ...backupRoot.split('/'));
  if (!fs.existsSync(base)) return [];
  const cutoff = new Date(`${today}T00:00:00.000Z`);
  cutoff.setUTCDate(cutoff.getUTCDate() - (keepDays - 1));
  const removed = [];
  for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
    if (!entry.isDirectory() || !DATE_RE.test(entry.name)) continue;
    const day = new Date(`${entry.name}T00:00:00.000Z`);
    if (Number.isNaN(day.getTime()) || day >= cutoff) continue;
    fs.rmSync(path.join(base, entry.name), { recursive: true, force: true });
    removed.push(entry.name);
  }
  return removed.sort();
}

/**
 * True when an existing same-day backup already holds the current decision
 * content. Copies must still match the manifest so a missing or corrupt file
 * forces a fresh backup rather than preserving a broken folder.
 */
function sameDecisionContent({ previous, folder, files }) {
  if (!previous || !Array.isArray(previous.files)) return false;
  const previousByPath = new Map(previous.files.map((file) => [file && file.path, file]));
  for (const file of files) {
    if (!isDecisionContentPath(file.path)) continue;
    const old = previousByPath.get(file.path);
    if (!old || old.size !== file.size || old.sha256 !== file.sha256) return false;
    const target = path.join(folder, ...file.path.split('/'));
    if (!fs.existsSync(target)) return false;
    const copied = hashFile(target);
    if (copied.size !== old.size || copied.sha256 !== old.sha256) return false;
  }
  return true;
}

/**
 * Copy every file in BACKUP_FILES into the dated folder and write the manifest.
 * A same-day run that finds identical decision content keeps the existing
 * backup and manifest, even when generated timestamps in the other backed-up
 * files moved. The copy is verified in place before it is reported as complete.
 */
export function writeBackup({ root = ROOT, date = todayUtc(), backupRoot = BACKUP_ROOT, keepDays = KEEP_DAYS, now = new Date() } = {}) {
  if (!DATE_RE.test(date)) throw new Error(`invalid backup date: ${date}`);
  const folder = path.join(root, ...backupRoot.split('/'), date);
  const files = [];

  for (const file of BACKUP_FILES) {
    const source = path.join(root, ...file.split('/'));
    if (!fs.existsSync(source)) throw new Error(`missing stored decision file: ${file}`);
    const hash = hashFile(source);
    files.push({ path: file, size: hash.size, sha256: hash.sha256 });
  }

  const manifestPath = path.join(folder, 'manifest.json');
  let previous = null;
  try {
    previous = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch {
    // No usable previous manifest: this run creates one.
  }

  if (previous && previous.date === date && sameDecisionContent({ previous, folder, files })) {
    const removed = pruneBackups({ root, today: date, backupRoot, keepDays });
    const keptFiles = previous.files;
    return {
      date,
      folder: path.join(backupRoot, date).replace(/\\/g, '/'),
      files: keptFiles,
      bytes: keptFiles.reduce((sum, file) => sum + Number(file.size || 0), 0),
      manifest: path.join(backupRoot, date, 'manifest.json').replace(/\\/g, '/'),
      removed,
      unchanged: true,
    };
  }

  const sameFiles = previous
    && JSON.stringify(previous.files) === JSON.stringify(files);
  const createdAt = sameFiles && Date.parse(previous.created_at)
    ? previous.created_at
    : now.toISOString();

  for (const file of files) {
    const source = path.join(root, ...file.path.split('/'));
    const target = path.join(folder, ...file.path.split('/'));
    if (!fs.existsSync(target) || hashFile(target).sha256 !== file.sha256) {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(source, target);
    }
    const copied = hashFile(target);
    if (copied.size !== file.size || copied.sha256 !== file.sha256) {
      throw new Error(`backup verification failed for ${file.path}`);
    }
  }

  const manifest = {
    date,
    created_at: createdAt,
    files,
  };
  writeJSONIfChanged(manifestPath, manifest);

  const removed = pruneBackups({ root, today: date, backupRoot, keepDays });
  return {
    date,
    folder: path.join(backupRoot, date).replace(/\\/g, '/'),
    files,
    bytes: files.reduce((sum, file) => sum + file.size, 0),
    manifest: path.join(backupRoot, date, 'manifest.json').replace(/\\/g, '/'),
    removed,
    unchanged: false,
  };
}

function argValue(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : '';
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try {
    if (!process.argv.includes('--write')) {
      console.error('usage: node tools/data/decision-backup.mjs --write [--date YYYY-MM-DD]');
      process.exit(2);
    }
    const result = writeBackup({ date: argValue('--date') || todayUtc() });
    console.log(`Backed up ${result.files.length} stored decision file(s) to ${result.folder}/ (${(result.bytes / 1024 / 1024).toFixed(1)} MiB)${result.unchanged ? '; decision content unchanged, kept the existing backup' : ''}.`);
    for (const file of result.files) {
      console.log(`  ${file.path} ${file.size} bytes sha256:${file.sha256}`);
    }
    console.log(`Manifest: ${result.manifest}`);
    if (result.removed.length) console.log(`Removed backup(s) older than ${KEEP_DAYS} days: ${result.removed.join(', ')}`);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
