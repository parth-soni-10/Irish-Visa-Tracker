#!/usr/bin/env node
/**
 * Manual data changes need a ledger entry.
 *
 * Automated corrections are derived from the official-file diff and appear in
 * the public ledger automatically. A human edit (a row fixed by hand, a value
 * corrected outside a new file) does not have that provenance, so it must be
 * recorded in data/manual-corrections.json. The gate fails if a ledger entry is
 * malformed or if an office file marks a manual edit with no matching entry.
 *
 *   node tools/verify-manual-corrections.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'data');
const LEDGER = path.join(DATA, 'manual-corrections.json');
const OFFICES = new Set(['new-delhi', 'beijing', 'dublin', 'abu-dhabi', 'abuja', 'ankara']);
const FILES = [
  'embassy-new-delhi.json', 'embassy-beijing.json', 'embassy-dublin.json',
  'embassy-abu-dhabi.json', 'embassy-abuja.json', 'embassy-ankara.json',
];

const read = (file, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
};
const isDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''));
const isIso = (value) => Number.isFinite(Date.parse(String(value || '')));

export function verifyManualCorrections({ dataDir = DATA } = {}) {
  const errors = [];
  const ledger = read(path.join(dataDir, 'manual-corrections.json'), { corrections: [] });
  const entries = Array.isArray(ledger) ? ledger : ledger.corrections;
  if (!Array.isArray(entries)) {
    errors.push('manual-corrections.json must be an array or { "corrections": [] }');
    return { errors, entries: 0 };
  }

  const keys = new Set();
  for (const [index, entry] of entries.entries()) {
    const at = `manual-corrections.json[${index}]`;
    if (!entry || typeof entry !== 'object') {
      errors.push(`${at}: not an object`);
      continue;
    }
    if (!OFFICES.has(String(entry.office || ''))) errors.push(`${at}: office must be one of the six offices`);
    if (!isDate(entry.report_date)) errors.push(`${at}: report_date must be YYYY-MM-DD`);
    if (!/^https?:\/\//i.test(String(entry.source_url || ''))) errors.push(`${at}: source_url must be http(s)`);
    if (!String(entry.reason || '').trim()) errors.push(`${at}: reason is required`);
    if (!String(entry.actor || '').trim()) errors.push(`${at}: actor is required`);
    if (!isIso(entry.recorded_at)) errors.push(`${at}: recorded_at must be an ISO timestamp`);
    if (entry.office && entry.report_date) keys.add(`${entry.office}|${String(entry.report_date).slice(0, 10)}`);
  }

  let marked = 0;
  for (const file of FILES) {
    const office = read(path.join(dataDir, file), null);
    if (!office) continue;
    const edit = office.manual_edit;
    if (!edit) continue;
    marked += 1;
    const key = `${office.office}|${String(edit.report_date || office.report_date || '').slice(0, 10)}`;
    if (!keys.has(key)) {
      errors.push(`${file}: manual_edit needs a ledger entry for ${key}`);
    }
  }

  return { errors, entries: entries.length, marked };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = verifyManualCorrections();
  if (result.errors.length) {
    console.error('Manual-correction ledger check failed:');
    for (const error of result.errors) console.error(`  - ${error}`);
    process.exit(1);
  }
  console.log(`Manual-correction ledger: ${result.entries} entr${result.entries === 1 ? 'y' : 'ies'}, ${result.marked} marked office file(s).`);
}
