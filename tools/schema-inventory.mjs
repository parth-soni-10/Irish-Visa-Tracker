#!/usr/bin/env node
/**
 * Compare the schema the code creates with a database snapshot, and name the
 * legacy tables that are safe to remove.
 *
 * Dropping a table is irreversible. This tool is read-only: it never connects
 * to D1 and never emits DDL for execution. Give it a table list exported from a
 * backup and it separates:
 *
 *   active      created by functions/db-schema.js or schema.sql
 *   legacy      present in the snapshot, not created by current code
 *   referenced  legacy name still mentioned in live Functions code (must be 0)
 *   removable   legacy, unreferenced, and therefore a candidate after backup
 *
 *   node tools/schema-inventory.mjs
 *   node tools/schema-inventory.mjs --tables snapshot-tables.json
 *   node tools/schema-inventory.mjs --tables snapshot-tables.json --json
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Tables from the pre-account and pre-community versions of the site. */
export const LEGACY_TABLES = Object.freeze([
  'users',
  'user_sessions',
  'email_subscriptions',
  'watchlists',
  'saved_searches',
  'employer_decisions',
  'employer_applications',
  'employer_submissions',
  'scraper_logs',
  'embassy_decisions',
  'api_logs',
  'error_logs',
  // Created and written only by the retired admin API. Migration 5 drops them;
  // they stay listed so an inventory of an older export still classifies them.
  'api_metrics',
  'admin_audit',
  'admin_tokens',
]);

function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

/** Tables the current code leaves in place: apply CREATE and DROP statements in
 *  the order they run, so a table created by the frozen migration-1 text and
 *  dropped by a later migration is not reported as active. */
export function tableLifecycle(sql) {
  const text = String(sql || '').replace(/^\s*--.*$/gm, '');
  const pattern = /\b(CREATE|DROP)\s+TABLE\s+(?:IF\s+(?:NOT\s+)?EXISTS\s+)?["'`]?([a-z_][a-z0-9_]*)["'`]?/gi;
  const names = new Set();
  let match;
  while ((match = pattern.exec(text))) {
    const name = match[2].toLowerCase();
    if (name === 'if' || name === 'not' || name === 'exists') continue;
    if (match[1].toUpperCase() === 'DROP') names.delete(name);
    else names.add(name);
  }
  return names;
}

export function activeTables(root = ROOT) {
  // schema.sql is the readable reference, db-schema.js carries the migrations;
  // read them in that order so a later DROP still wins.
  const sql = ['schema.sql', 'functions/db-schema.js']
    .map((name) => readText(path.join(root, name)))
    .join('\n');
  const names = tableLifecycle(sql);
  names.add('schema_migrations');
  return [...names].sort();
}


function walk(dir, files = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, files);
    else if (entry.name.endsWith('.js') || entry.name.endsWith('.mjs')) files.push(full);
  }
  return files;
}

export function legacyReferences(root = ROOT) {
  const legacy = new Set(LEGACY_TABLES);
  const hits = [];
  for (const file of walk(path.join(root, 'functions'))) {
    const lines = readText(file).split(/\r?\n/);
    lines.forEach((line, index) => {
      const trimmed = line.trim();
      // Prose in comments and documentation strings can name a retired table
      // without using it. Only an SQL statement counts as a live reference.
      if (/^(\*|\/\/|--|#)/.test(trimmed)) return;
      for (const table of legacy) {
        const sqlUse = new RegExp(`(?:FROM|INTO|UPDATE|JOIN|TABLE|DELETE\\s+FROM)\\s+["\x27\x60]?${table}\\b`, 'i');
        if (sqlUse.test(line)) {
          hits.push({ table, file: path.relative(root, file), line: index + 1, source: trimmed.slice(0, 160) });
        }
      }
    });
  }
  return hits;
}

export function inventory({ root = ROOT, snapshotTables = null } = {}) {
  const active = new Set(activeTables(root));
  const references = legacyReferences(root);
  const referenced = new Set(references.map((hit) => hit.table));
  const snapshot = Array.isArray(snapshotTables) ? [...new Set(snapshotTables.map(String))] : null;
  const legacyPresent = snapshot
    ? snapshot.filter((table) => LEGACY_TABLES.includes(table) && !active.has(table))
    : [...LEGACY_TABLES];
  const removable = legacyPresent.filter((table) => !referenced.has(table));
  const unknown = snapshot
    ? snapshot.filter((table) => !active.has(table) && !LEGACY_TABLES.includes(table))
    : [];
  return {
    active: [...active].sort(),
    legacyPresent: [...legacyPresent].sort(),
    referenced: [...referenced].sort(),
    removable: removable.sort(),
    unknown,
    references,
    backupRequired: legacyPresent.length > 0,
    safeToDropNow: legacyPresent.length > 0 && removable.length === legacyPresent.length && references.length === 0,
  };
}

function readSnapshot(file) {
  const payload = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload.tables)) return payload.tables;
  if (Array.isArray(payload.results)) return payload.results.map((row) => row.name || row.table_name);
  throw new Error('--tables needs an array, {tables: []} or {results: [{name}]}');
}

function main() {
  const index = process.argv.indexOf('--tables');
  const snapshot = index >= 0 ? readSnapshot(process.argv[index + 1]) : null;
  const result = inventory({ snapshotTables: snapshot });
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`Active tables: ${result.active.join(', ')}`);
    console.log(`Legacy present: ${result.legacyPresent.join(', ') || 'none'}`);
    console.log(`Referenced by live code: ${result.referenced.join(', ') || 'none'}`);
    console.log(`Removable after a validated backup: ${result.removable.join(', ') || 'none'}`);
    if (result.unknown.length) console.log(`Unclassified snapshot tables: ${result.unknown.join(', ')}`);
    console.log(result.safeToDropNow
      ? 'No legacy table is referenced by live code. Back up before dropping anything.'
      : 'Do not drop yet: either production has not been inventoried or live code still references a legacy table.');
  }
  if (result.references.length) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
