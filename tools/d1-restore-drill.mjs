#!/usr/bin/env node
/**
 * Safe D1 recovery preflight and Time Travel plan.
 *
 * Time Travel restores a database **in place**; a bookmark belongs to one
 * database and cannot be applied to another. So the safe drill has two parts:
 *
 *   1. Read-only preflight (default): current bookmark, the bookmark nearest a
 *      timestamp, and row counts. Nothing is changed.
 *   2. An explicit in-place restore, only with --restore --allow-in-place and a
 *      database id that is not the production id from wrangler.toml.
 *
 * A non-production clone is produced with `wrangler d1 export` + a scratch
 * database (see --plan); that is the drill to run before any real restore.
 *
 *   CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... node tools/d1-restore-drill.mjs
 *   node tools/d1-restore-drill.mjs --timestamp=2026-12-04T00:00:00Z --counts
 *   node tools/d1-restore-drill.mjs --restore --allow-in-place \
 *     --database=<scratch-uuid> --bookmark=<bookmark>
 *
 * Token permissions: Account -> D1 -> Read (preflight); Edit only for --restore.
 * Never point --restore at production without a maintenance window and a
 * recorded previous_bookmark for roll-forward.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const API_BASE = String(process.env.D1_API_BASE || 'https://api.cloudflare.com/client/v4').replace(/\/+$/, '');
const TOKEN = String(process.env.CLOUDFLARE_API_TOKEN || '').trim();
const ACCOUNT = String(process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();

export const COUNTED_TABLES = [
  'submissions',
  'conversion_events',
  'api_metrics',
  'client_errors',
  'rate_limits',
  'push_subscriptions',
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

async function request(url, { method = 'GET', fetchImpl = fetch } = {}) {
  const response = await fetchImpl(url, {
    method,
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      'Content-Type': 'application/json',
    },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.success) {
    const detail = (body.errors || []).map((error) => error.message).filter(Boolean).join('; ');
    throw new Error(`D1 API ${method} failed (HTTP ${response.status})${detail ? ': ' + detail : ''}`);
  }
  return body.result || {};
}

export async function getBookmark({ database, account = ACCOUNT, timestamp = '', fetchImpl = fetch } = {}) {
  return request(timeTravelUrl({ account, database, action: 'bookmark', params: { timestamp } }), { fetchImpl });
}

export async function restoreToBookmark({ database, account = ACCOUNT, bookmark = '', timestamp = '', fetchImpl = fetch } = {}) {
  if (!bookmark && !timestamp) throw new Error('a bookmark or timestamp is required');
  return request(timeTravelUrl({ account, database, action: 'restore', params: { bookmark, timestamp } }), {
    method: 'POST',
    fetchImpl,
  });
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

export function clonePlan(databaseId, { timestamp = '2026-12-04T00:00:00Z', output = 'd1-drill.sql' } = {}) {
  return [
    `npx wrangler d1 time-travel info irish-visa-tracker-submissions --timestamp="${timestamp || '2026-12-04T00:00:00Z'}"`,
    `npx wrangler d1 export "${databaseId}" --remote --output="${output}"`,
    'npx wrangler d1 create irish-visa-tracker-drill',
    `npx wrangler d1 execute irish-visa-tracker-drill --remote --file="${output}"`,
    'node tools/d1-restore-drill.mjs --database=<drill-uuid> --counts',
  ];
}

function flag(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : '';
}

async function main() {
  const production = productionDatabaseId();
  const database = flag('--database') || production;

  // A plan is pure text: no credential is needed to print it.
  if (process.argv.includes('--plan')) {
    const timestamp = flag('--timestamp') || undefined;
    console.log(JSON.stringify({ plan: clonePlan(database || '<database-uuid>', { timestamp }) }, null, 2));
    return;
  }

  if (!TOKEN) return fail('CLOUDFLARE_API_TOKEN is not configured; the drill cannot read D1.');
  if (!ACCOUNT) return fail('CLOUDFLARE_ACCOUNT_ID is not configured.');
  if (!database) return fail('No database id: pass --database or set D1_DATABASE_ID.');

  if (process.argv.includes('--restore')) {
    if (!process.argv.includes('--allow-in-place')) {
      return fail('Refusing an in-place restore without --allow-in-place.');
    }
    if (database === production) {
      return fail('Refusing to restore the production database id. Clone into a scratch database first.');
    }
    const result = await restoreToBookmark({
      database,
      bookmark: flag('--bookmark'),
      timestamp: flag('--timestamp'),
    });
    console.log(JSON.stringify({ restored: true, database, ...result }, null, 2));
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
  main().catch((error) => fail('D1 restore drill failed: ' + error.message));
}
