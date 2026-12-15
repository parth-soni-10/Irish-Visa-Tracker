#!/usr/bin/env node
/**
 * Stage a Zenodo deposit bundle.
 *
 * The tracker cannot mint a DOI, but it can make the upload boring. This copies
 * the newest snapshot, the office files and the study tables into one directory,
 * verifies the required deposit metadata exists, writes a checksum manifest and
 * a short DEPOSIT.md, and optionally packs a .tar.gz.
 *
 *   node tools/data/zenodo-bundle.mjs --write
 *   node tools/data/zenodo-bundle.mjs --write --tar
 */

import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT_ROOT = path.join(ROOT, '.cache', 'zenodo');

const readJson = (file, fallback) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
};

function latestSnapshot(root) {
  const dir = path.join(root, 'data', 'snapshots');
  if (!fs.existsSync(dir)) return null;
  return fs.readdirSync(dir)
    .filter((name) => /^\d{4}-\d{2}-\d{2}$/.test(name))
    .sort()
    .at(-1) || null;
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function copyIf(file, dest) {
  if (!fs.existsSync(file)) return false;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(file, dest);
  return true;
}

export function buildZenodoBundle({ root = ROOT, outDir, tar = false } = {}) {
  const snapshot = latestSnapshot(root);
  if (!snapshot) throw new Error('No dated snapshot exists');
  const source = path.join(root, 'data', 'snapshots', snapshot);
  const target = outDir || path.join(OUT_ROOT, snapshot);
  fs.rmSync(target, { recursive: true, force: true });
  fs.mkdirSync(target, { recursive: true });

  const required = ['metadata.json', 'CITATION.cff', 'zenodo.json'];
  const missing = required.filter((name) => !fs.existsSync(path.join(source, name)));
  if (missing.length) throw new Error(`Snapshot is missing ${missing.join(', ')}`);

  const copied = [];
  for (const name of required) {
    copyIf(path.join(source, name), path.join(target, name));
    copied.push(name);
  }
  for (const entry of fs.readdirSync(source)) {
    if (required.includes(entry)) continue;
    if (/\.(json|csv|cff|md|txt)$/i.test(entry)) {
      copyIf(path.join(source, entry), path.join(target, entry));
      copied.push(entry);
    }
  }
  const dataDir = path.join(root, 'data');
  for (const entry of fs.readdirSync(dataDir)) {
    if (/^embassy-.*\.json$/.test(entry)) {
      copyIf(path.join(dataDir, entry), path.join(target, entry));
      copied.push(entry);
    }
  }
  const study = path.join(dataDir, 'study');
  if (fs.existsSync(study)) {
    for (const entry of fs.readdirSync(study)) {
      if (/\.(csv|svg)$/i.test(entry)) {
        copyIf(path.join(study, entry), path.join(target, 'study', entry));
        copied.push(path.join('study', entry));
      }
    }
  }

  const identity = readJson(path.join(dataDir, 'dataset-identity.json'), {});
  const deposit = [
    `# Zenodo deposit — ${snapshot}`,
    '',
    `Title: ${identity.title || 'Irish Visa Decision Tracker'}`,
    `Creator: ${identity.creator || 'Parth Soni'}`,
    `Snapshot: ${snapshot}`,
    `DOI: ${identity.doi || 'not minted; upload this bundle to Zenodo'}`,
    '',
    'Upload the files in this directory. Use `zenodo.json` as the deposit metadata.',
    'After Zenodo returns the concept DOI and version DOI, set `doi` and `doiUrl` in',
    '`data/dataset-identity.json`, then run `node tools/lib/doi-readiness.mjs --require-doi`.',
    '',
    'The underlying decisions remain the publications of the Irish embassies and ISD.',
    'The tracker compilation is offered for reuse with attribution.',
    '',
  ].join('\n');
  fs.writeFileSync(path.join(target, 'DEPOSIT.md'), deposit);

  const checksums = copied
    .map((name) => `${sha256(path.join(target, name))}  ${name}`)
    .join('\n') + '\n';
  fs.writeFileSync(path.join(target, 'SHA256SUMS'), checksums);

  let archive = null;
  if (tar) {
    archive = path.join(OUT_ROOT, `zenodo-${snapshot}.tar.gz`);
    try {
      execFileSync('tar', ['-czf', archive, '-C', target, '.'], { stdio: 'ignore' });
    } catch {
      archive = null;
    }
  }

  return { snapshot, dir: target, files: copied.length, archive, deposit };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const result = buildZenodoBundle({ tar: process.argv.includes('--tar') });
  console.log(`Zenodo bundle: ${result.files} file(s) -> ${path.relative(ROOT, result.dir)}`);
  if (result.archive) console.log(`Archive: ${path.relative(ROOT, result.archive)}`);
}
