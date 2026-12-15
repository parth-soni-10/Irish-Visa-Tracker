#!/usr/bin/env node
/**
 * Restore a dated decision backup and verify every byte against its manifest.
 *
 *   node tools/data/restore-decisions.mjs --from docs/backups/decisions/2026-12-12 --to .
 *
 * The target is required so a restore never overwrites the working tree by
 * accident. Use a scratch folder first when you want to inspect the files.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { hashFile } from './decision-backup.mjs';

function safeDataPath(file) {
  const normalized = path.posix.normalize(String(file || ''));
  if (!normalized.startsWith('data/') || normalized.includes('..') || path.posix.isAbsolute(normalized)) {
    throw new Error(`unsafe path in backup manifest: ${file}`);
  }
  return normalized;
}

/**
 * Verify the backup against the manifest, copy each file to `to`, then verify
 * the target. Returns one result per file; throws on the first mismatch.
 */
export function restoreBackup({ from, to }) {
  const sourceRoot = path.resolve(from);
  const targetRoot = path.resolve(to);
  const manifestPath = path.join(sourceRoot, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (!Array.isArray(manifest.files) || !manifest.files.length) {
    throw new Error(`backup manifest has no files: ${manifestPath}`);
  }

  const results = [];
  for (const record of manifest.files) {
    const file = safeDataPath(record.path);
    const source = path.join(sourceRoot, ...file.split('/'));
    if (!fs.existsSync(source)) throw new Error(`backup file is missing: ${file}`);
    const sourceHash = hashFile(source);
    if (sourceHash.size !== Number(record.size) || sourceHash.sha256 !== record.sha256) {
      throw new Error(`backup file does not match the manifest: ${file}`);
    }

    const target = path.join(targetRoot, ...file.split('/'));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(source, target);
    const targetHash = hashFile(target);
    if (targetHash.size !== Number(record.size) || targetHash.sha256 !== record.sha256) {
      throw new Error(`restored file does not match the manifest: ${file}`);
    }
    results.push({ path: file, size: targetHash.size, sha256: targetHash.sha256 });
  }
  return { date: manifest.date, files: results };
}

function argValue(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : '';
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try {
    const from = argValue('--from');
    const to = argValue('--to');
    if (!from || !to) {
      console.error('usage: node tools/data/restore-decisions.mjs --from <backup-folder> --to <target-folder>');
      process.exit(2);
    }
    const result = restoreBackup({ from, to });
    console.log(`Restored ${result.files.length} file(s) from ${from} into ${to}.`);
    for (const file of result.files) {
      console.log(`  ${file.path} ${file.size} bytes sha256:${file.sha256} (matches manifest)`);
    }
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
