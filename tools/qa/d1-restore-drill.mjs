#!/usr/bin/env node
/**
 * Read-only D1 production checks: bookmark, row counts and schema.
 *
 * This tool never writes to D1. It does not create a scratch database and it
 * does not import an export into one. The remote scratch restore drill was
 * removed after the 2026-12-31 restore drills used up the daily D1 write
 * limit. Keep this file read-only.
 *
 *   CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... node tools/qa/d1-restore-drill.mjs
 *   node tools/qa/d1-restore-drill.mjs --timestamp=2026-12-04T00:00:00Z --counts
 *   node tools/qa/d1-restore-drill.mjs --schema
 *
 * Token permissions: Account -> D1 -> Read. Every query is a SELECT.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { activeTables } from '../lib/schema-inventory.mjs';
import { SCHEMA_MIGRATIONS, migrationChecksum } from '../../functions/_lib/data/db-schema.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const API_BASE = String(process.env.D1_API_BASE || 'https://api.cloudflare.com/client/v4').replace(/\/+$/, '');
const TOKEN = String(process.env.CLOUDFLARE_API_TOKEN || '').trim();
const ACCOUNT = String(process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();

export const COUNTED_TABLES = [
  'submissions',
  'conversion_events',
  'client_errors',
  'rate_limits',
  'telegram_subscriptions',
  'prediction_feedback',
  'wait_times',
];

export function productionDatabaseId() {
  const configured = String(process.env.D1_DATABASE_ID || '').trim();
  if (configured) return configured;
  try {
    const toml = fs.readFileSync(path.join(ROOT, 'wrangler.toml'), 'utf8');
    return (toml.match(/database_id\s*=\s*"([^"]+)"/) || [])[1] || '';
  } catch {
    return '';
  }
}

function queryString(params) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params || {})) {
    if (value != null && value !== '') search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

export function timeTravelUrl({ account = ACCOUNT, database, action = 'bookmark', params = {} } = {}) {
  return `${API_BASE}/accounts/${encodeURIComponent(account)}`
    + `/d1/database/${encodeURIComponent(database)}/time_travel/${action}`
    + queryString(params);
}

export async function getBookmark({ database, account = ACCOUNT, timestamp = '', fetchImpl = fetch } = {}) {
  const response = await fetchImpl(timeTravelUrl({ account, database, action: 'bookmark', params: { timestamp } }), {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      'Content-Type': 'application/json',
    },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.success) {
    const detail = (body.errors || []).map((error) => error.message).filter(Boolean).join('; ');
    throw new Error(`D1 API GET failed (HTTP ${response.status})${detail ? ': ' + detail : ''}`);
  }
  return body.result || {};
}

export async function tableCounts({ database, account = ACCOUNT, fetchImpl = fetch } = {}) {
  const counts = {};
  for (const table of COUNTED_TABLES) {
    const url = `${API_BASE}/accounts/${encodeURIComponent(account)}/d1/database/${encodeURIComponent(database)}/query`;
    try {
      const response = await fetchImpl(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ sql: `SELECT COUNT(*) AS count FROM ${table}`, params: [] }),
      });
      const body = await response.json().catch(() => ({}));
      const result = Array.isArray(body.result) ? body.result[0] : body.result;
      counts[table] = body.success ? Number((result?.results || [])[0]?.count) || 0 : null;
    } catch {
      counts[table] = null;
    }
  }
  return counts;
}

// Production keeps one historical ledger row that the current schema file no
// longer declares. It is a valid applied migration, not drift.
export const LEGACY_LEDGER_MIGRATIONS = Object.freeze({
  4: 'admin-audit',
});

export function compareProductionSchema({ tables = [], migrations = [] } = {}) {
  const expectedTables = activeTables().sort();
  const allTables = [...new Set((tables || []).map(String))].sort();
  // Cloudflare D1 keeps its own internal tables (for example _cf_KV) beside the
  // application schema. They are not created by our migrations and are not
  // legacy app tables, so report them separately instead of failing the check.
  const internalTables = allTables.filter((table) => /^_cf_/i.test(table));
  const actualTables = allTables.filter((table) => !/^_cf_/i.test(table));
  const missingTables = expectedTables.filter((table) => !actualTables.includes(table));
  const unexpectedTables = actualTables.filter((table) => !expectedTables.includes(table));

  const expectedMigrations = SCHEMA_MIGRATIONS.map((migration) => ({
    id: migration.id,
    name: migration.name,
    checksum: migrationChecksum(migration),
  }));
  const appliedMigrations = (migrations || [])
    .map((row) => ({
      id: Number(row.id),
      name: String(row.name || ''),
      checksum: String(row.checksum || ''),
    }))
    .sort((a, b) => a.id - b.id);
  const appliedById = new Map(appliedMigrations.map((row) => [row.id, row]));
  const declaredIds = new Set(expectedMigrations.map((row) => row.id));
  const missingMigrations = expectedMigrations
    .filter((row) => !appliedById.has(row.id))
    .map((row) => row.id);
  const checksumMismatches = expectedMigrations
    .filter((row) => appliedById.has(row.id) && appliedById.get(row.id).checksum !== row.checksum)
    .map((row) => ({
      id: row.id,
      expected: row.checksum,
      actual: appliedById.get(row.id).checksum,
    }));
  const legacyApplied = appliedMigrations
    .filter((row) => !declaredIds.has(row.id))
    .map((row) => ({ id: row.id, name: row.name }));
  const unknownMigrations = legacyApplied
    .filter((row) => LEGACY_LEDGER_MIGRATIONS[row.id] !== row.name);

  const blockers = [];
  if (missingTables.length) blockers.push(`missing tables: ${missingTables.join(', ')}`);
  if (unexpectedTables.length) blockers.push(`unexpected tables: ${unexpectedTables.join(', ')}`);
  if (missingMigrations.length) blockers.push(`missing migrations: ${missingMigrations.join(', ')}`);
  if (checksumMismatches.length) {
    blockers.push(`migration checksum mismatches: ${checksumMismatches.map((row) => row.id).join(', ')}`);
  }
  if (unknownMigrations.length) {
    blockers.push(`unknown migrations: ${unknownMigrations.map((row) => `${row.id} (${row.name})`).join(', ')}`);
  }
  return {
    ok: blockers.length === 0,
    expectedTables,
    tables: actualTables,
    internalTables,
    tableCount: actualTables.length,
    expectedMigrations: expectedMigrations.map(({ id, name }) => ({ id, name })),
    migrations: appliedMigrations,
    missingTables,
    unexpectedTables,
    missingMigrations,
    checksumMismatches,
    legacyApplied,
    unknownMigrations,
    blockers,
  };
}

export async function queryRows({ database, account = ACCOUNT, sql, fetchImpl = fetch } = {}) {
  if (!/^\s*SELECT\b/i.test(String(sql || ''))) {
    throw new Error('D1 schema checks only allow SELECT queries');
  }
  const url = `${API_BASE}/accounts/${encodeURIComponent(account)}`
    + `/d1/database/${encodeURIComponent(database)}/query`;
  const response = await fetchImpl(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ sql, params: [] }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.success) {
    const detail = (body.errors || []).map((error) => error.message).filter(Boolean).join('; ');
    throw new Error(`D1 API query failed (HTTP ${response.status})${detail ? ': ' + detail : ''}`);
  }
  const result = Array.isArray(body.result) ? body.result[0] : body.result;
  return Array.isArray(result && result.results) ? result.results : [];
}

export async function getProductionSchema({ database, account = ACCOUNT, fetchImpl = fetch } = {}) {
  const tableRows = await queryRows({
    database,
    account,
    sql: "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    fetchImpl,
  });
  const migrationRows = await queryRows({
    database,
    account,
    sql: 'SELECT id, name, checksum FROM schema_migrations ORDER BY id',
    fetchImpl,
  });
  return compareProductionSchema({
    tables: tableRows.map((row) => row.name),
    migrations: migrationRows,
  });
}

export function flagValue(args, name) {
  const list = Array.isArray(args) ? args.map(String) : [];
  const prefix = `${name}=`;
  const inline = list.find((arg) => arg.startsWith(prefix));
  if (inline !== undefined) return inline.slice(prefix.length);
  const index = list.indexOf(name);
  if (index < 0) return '';
  const next = list[index + 1];
  return next && !next.startsWith('--') ? next : '';
}

function flag(name) {
  return flagValue(process.argv.slice(2), name);
}

const ALLOWED_FLAGS = new Set(['--database', '--timestamp', '--counts', '--schema']);

async function main() {
  for (const arg of process.argv.slice(2)) {
    if (!arg.startsWith('--')) continue;
    const name = arg.split('=')[0];
    if (!ALLOWED_FLAGS.has(name)) {
      return fail(`Unknown option ${name}. This check is read-only.`);
    }
  }

  const production = productionDatabaseId();
  const database = flag('--database') || production;

  if (!TOKEN) return fail('CLOUDFLARE_API_TOKEN is not configured; the check cannot read D1.');
  if (!ACCOUNT) return fail('CLOUDFLARE_ACCOUNT_ID is not configured.');
  if (!database) return fail('No database id: pass --database or set D1_DATABASE_ID.');

  if (process.argv.includes('--schema')) {
    const schema = await getProductionSchema({ database });
    console.log(JSON.stringify({
      readOnly: true,
      database,
      production: database === production,
      ...schema,
    }, null, 2));
    if (!schema.ok) process.exitCode = 1;
    return;
  }

  const timestamp = flag('--timestamp');
  const bookmark = await getBookmark({ database, timestamp });
  const payload = {
    readOnly: true,
    database,
    production: database === production,
    timestamp: timestamp || null,
    bookmark: bookmark.bookmark || null,
  };
  if (process.argv.includes('--counts')) payload.counts = await tableCounts({ database });
  console.log(JSON.stringify(payload, null, 2));
}

function fail(message) {
  console.error(message);
  process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => fail('D1 read-only check failed: ' + error.message));
}
