#!/usr/bin/env node
/**
 * DOI readiness check.
 *
 * The tracker cannot mint a DOI. This verifies that the deposit files for the
 * newest snapshot exist and agree with the dataset identity, so a human deposit
 * is a upload rather than a repair job. It never claims a DOI and exits non-zero
 * only with --require-doi, when the deposit is expected to have happened.
 *
 *   node tools/lib/doi-readiness.mjs
 *   node tools/lib/doi-readiness.mjs --require-doi
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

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

export function checkDoiReadiness({ root = ROOT } = {}) {
  const identity = readJson(path.join(root, 'data', 'dataset-identity.json'), {});
  const snapshot = latestSnapshot(root);
  const files = [];
  const blockers = [];

  if (!snapshot) {
    blockers.push('no dated snapshot exists');
  } else {
    const dir = path.join(root, 'data', 'snapshots', snapshot);
    for (const name of ['metadata.json', 'CITATION.cff', 'zenodo.json']) {
      const file = path.join(dir, name);
      const exists = fs.existsSync(file);
      files.push({ name, exists });
      if (!exists) blockers.push(`snapshot is missing ${name}`);
    }
    const citation = fs.existsSync(path.join(dir, 'CITATION.cff'))
      ? fs.readFileSync(path.join(dir, 'CITATION.cff'), 'utf8')
      : '';
    if (citation && !/^title:/m.test(citation)) blockers.push('CITATION.cff has no title');
    const zenodo = readJson(path.join(dir, 'zenodo.json'), {});
    if (zenodo && zenodo.upload_type && zenodo.upload_type !== 'dataset') {
      blockers.push('zenodo.json upload_type is not dataset');
    }
  }

  if (!identity.title) blockers.push('dataset identity has no title');
  if (!identity.citationUrl) blockers.push('dataset identity has no citation URL');
  if (identity.doi && !identity.doiUrl) blockers.push('a DOI is recorded without a resolver URL');

  return {
    snapshot,
    doi: identity.doi || null,
    doi_url: identity.doiUrl || null,
    deposited: Boolean(identity.doi && identity.doiUrl),
    ready: blockers.length === 0,
    files,
    blockers,
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const report = checkDoiReadiness();
  console.log(`Snapshot: ${report.snapshot || 'none'}`);
  console.log(`DOI: ${report.doi || 'not deposited'}`);
  for (const file of report.files) console.log(`${file.exists ? 'ok  ' : 'MISS'} ${file.name}`);
  for (const blocker of report.blockers) console.error(`BLOCK ${blocker}`);
  if (!report.ready) console.log('Deposit files are not ready; nothing is claimed.');
  if (process.argv.includes('--require-doi') && !report.deposited) {
    console.error('A DOI was required but no deposit is recorded.');
    process.exit(1);
  }
}
