#!/usr/bin/env node
/**
 * Compare the schema the code creates with a database snapshot, and name the
 * legacy tables that are safe to remove.
 *
 * Dropping a table is irreversible. This tool is read-only: it never connects
 * to D1 and never emits DDL for execution. Give it a table list exported from a
 * backup and it separates:
 *
 *   active      created by executing schema.sql and the migrations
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
import { DatabaseSync } from 'node:sqlite';

import { SCHEMA_MIGRATIONS, splitStatements } from '../functions/db-schema.js';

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

/** Tables the current code leaves in place, taken by executing schema.sql and
 *  every migration against in-memory SQLite. Parsing the source text was only
 *  ever an approximation: it counted a table the frozen migration-1 text creates
 *  as active even when a later migration drops it, and it could be fooled by a
 *  comment or a schema-qualified name. Running the statements cannot. */
export function activeTables(root = ROOT) {
  const db = new DatabaseSync(':memory:');
  const apply = (sql, ignoreDuplicate = false) => {
    for (const statement of splitStatements(sql)) {
      try {
        db.prepare(statement).run();
      } catch (error) {
        if (!ignoreDuplicate) throw error;
      }
    }
  };
  apply(readText(path.join(root, 'schema.sql')));
  for (const migration of SCHEMA_MIGRATIONS) {
    for (const statement of migration.statements || []) {
      apply(statement.sql, Boolean(statement.ignoreDuplicate));
    }
  }
  const names = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    .all()
    .map((row) => row.name);
  db.close();
  names.push('schema_migrations');
  return [...new Set(names)].sort();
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
