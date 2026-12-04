#!/usr/bin/env node
/**
 * Purge expired feedback rows, conversion events and rate-limit counters
 * directly in D1, without calling the Pages admin endpoint.
 *
 * The endpoint remains as a manual fallback. This script is used by the
 * scheduled workflows when CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID
 * are configured, which removes the daily HTTP request and retires the admin
 * credential from the routine path.
 *
 *   CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... node tools/d1-retention.mjs
 *
 * Token permissions: Account -> D1 -> Edit. The database id is read from
 * D1_DATABASE_ID or from wrangler.toml. Nothing is printed except the counts;
 * secrets stay in the environment.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const API_TOKEN = String(process.env.CLOUDFLARE_API_TOKEN || '').trim();
const ACCOUNT_ID = String(process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
const FEEDBACK_DAYS = 7;

function databaseId() {
  const configured = String(process.env.D1_DATABASE_ID || '').trim();
  if (configured) return configured;
  try {
    const toml = fs.readFileSync(path.join(ROOT, 'wrangler.toml'), 'utf8');
    const match = toml.match(/database_id\s*=\s*"([^"]+)"/);
    if (match) return match[1];
  } catch {
    // The error below explains the missing configuration.
  }
  return '';
}

const DATABASE_ID = databaseId();
const API_BASE = String(process.env.D1_API_BASE || 'https://api.cloudflare.com/client/v4').replace(/\/+$/, '');
const DAYS = Math.min(3650, Math.max(1, Math.floor(Number(process.env.RETENTION_DAYS) || 180)));
const HOURS = Math.min(168, Math.max(1, Math.floor(Number(process.env.RATE_LIMIT_RETENTION_HOURS) || 48)));
const API_METRICS_DAYS = Math.min(3650, Math.max(1, Math.floor(Number(process.env.API_METRICS_RETENTION_DAYS) || 90)));
const CLIENT_ERROR_DAYS = Math.min(3650, Math.max(1, Math.floor(Number(process.env.CLIENT_ERROR_RETENTION_DAYS) || 30)));

function fail(message) {
  console.error(message);
  process.exitCode = 1;
}

function readMeta(result) {
  return result && result.meta ? result.meta : {};
}

function changesOf(result) {
  const meta = readMeta(result);
  const raw = meta.changes !== undefined ? meta.changes : meta.rows_written;
  if (raw === null || raw === undefined) return null;
  const count = Number(raw);
  return Number.isFinite(count) && count >= 0 ? count : null;
}

function countOf(result) {
  const rows = result && Array.isArray(result.results) ? result.results : [];
  const first = rows[0] || {};
  const raw = first.expired_rows !== undefined ? first.expired_rows : first.count;
  const count = Number(raw);
  return Number.isFinite(count) && count >= 0 ? count : null;
}

async function query(sql, params = []) {
  const endpoint = `${API_BASE}/accounts/${encodeURIComponent(ACCOUNT_ID)}`
    + `/d1/database/${encodeURIComponent(DATABASE_ID)}/query`;
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${API_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ sql, params }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.success) {
    const detail = (body.errors || []).map((error) => error.message).filter(Boolean).join('; ');
    throw new Error(`D1 query failed (HTTP ${response.status})${detail ? ': ' + detail : ''}`);
  }
  const result = Array.isArray(body.result) ? body.result[0] : body.result;
  return result || {};
}

const TABLES = [
  {
    name: 'conversionEvents',
    where: "created_at < datetime('now', ?)",
    params: [`-${DAYS} days`],
  },
  {
    name: 'rateLimits',
    where: 'window_start < ?',
    params: [Date.now() - HOURS * 3600000],
  },
  {
    name: 'apiMetrics',
    where: "created_at < datetime('now', ?)",
    params: [`-${API_METRICS_DAYS} days`],
    table: 'api_metrics',
  },
  {
    name: 'clientErrors',
    where: "created_at < datetime('now', ?)",
    params: [`-${CLIENT_ERROR_DAYS} days`],
    table: 'client_errors',
  },
  {
    name: 'formSubmissions',
    where: "form IN ('suggestions', 'corrections', 'feedback') AND created_at < datetime('now', ?)",
    params: [`-${FEEDBACK_DAYS} days`],
  },
];

async function purgeTable({ name, where, params }) {
  const table = name === 'formSubmissions' ? 'submissions'
    : name === 'conversionEvents' ? 'conversion_events'
      : name === 'apiMetrics' ? 'api_metrics'
        : name === 'clientErrors' ? 'client_errors'
          : 'rate_limits';
  const foundResult = await query(
    `SELECT COUNT(*) AS expired_rows FROM ${table} WHERE ${where}`,
    params,
  );
  const found = countOf(foundResult);
  if (found === null) throw new Error('the count query returned no count');

  const deleteResult = await query(`DELETE FROM ${table} WHERE ${where}`, params);
  const deleted = changesOf(deleteResult);
  if (deleted === null) throw new Error('the delete query returned no row count');
  if (deleted < found) throw new Error(`found ${found} expired rows but deleted ${deleted}`);
  return { found, deleted };
}

async function main() {
  if (!API_TOKEN) return fail('CLOUDFLARE_API_TOKEN is not configured; cannot purge D1 directly.');
  if (!ACCOUNT_ID) return fail('CLOUDFLARE_ACCOUNT_ID is not configured; cannot purge D1 directly.');
  if (!DATABASE_ID) return fail('No D1 database id found in D1_DATABASE_ID or wrangler.toml.');

  const found = {};
  const deleted = {};
  let failed = false;
  for (const table of TABLES) {
    try {
      const result = await purgeTable(table);
      found[table.name] = result.found;
      deleted[table.name] = result.deleted;
      if (result.found !== result.deleted) {
        console.error(`${table.name}: found ${result.found} and deleted ${result.deleted}`);
        failed = true;
      }
    } catch (error) {
      console.error(`${table.name}: ${error.message}`);
      found[table.name] = null;
      deleted[table.name] = null;
      failed = true;
    }
  }

  console.log(JSON.stringify({
    ok: !failed,
    found,
    deleted,
    retention: {
      conversionEventDays: DAYS,
      rateLimitHours: HOURS,
      apiMetricsDays: API_METRICS_DAYS,
      clientErrorDays: CLIENT_ERROR_DAYS,
      formSubmissionDays: FEEDBACK_DAYS,
    },
    source: 'd1',
  }, null, 2));
  if (failed) process.exitCode = 1;
}

main().catch((error) => fail('D1 retention failed: ' + error.message));
