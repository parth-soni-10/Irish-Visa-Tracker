#!/usr/bin/env node
/**
 * The shared "last updated" stamp, derived from what the pages show.
 *
 * The old stamp used the newest report date and the newest check time from
 * data/freshness.json. A run that re-fetched the same rows still moved the
 * "checked" time, and a reordered export could move the date, so readers saw
 * fresh news that was not there.
 *
 * This module hashes the report's own content: each office's published report
 * date, the data cut-off dates, the decision/approved/refused counts, and the
 * rows in its published decision table (date, number, decision). Rows are
 * normalised and sorted, so their order in the source file does not matter,
 * and file mtimes, fetch times, source URLs and manifest timestamps are never
 * part of the hash.
 *
 * data/last-updated.json remembers the hash and the stamp the site showed.
 * `--write` keeps that stamp when the hash is unchanged and, when the content
 * really changed, moves it to the latest published report date and the current
 * check time. `--check` (run by `npm run build`) fails when the committed state
 * does not describe the current content.
 *
 *   node tools/last-updated.mjs --write
 *   node tools/last-updated.mjs --check
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadFreshness } from './freshness.mjs';
import { writeJSONIfChanged } from './write-json.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const STAMP_FILE = 'data/last-updated.json';
export const STAMP_PAGE = 'index.html';

function day(value) {
  const text = String(value || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : '';
}

function count(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function normalizeRow(row) {
  if (Array.isArray(row)) {
    return [day(row[0]), String(row[1] || '').trim(), String(row[2] || '').trim()];
  }
  const item = row && typeof row === 'object' ? row : {};
  return [
    day(item.date || item.decision_date),
    String(item.number || item.irl || '').trim(),
    String(item.decision || '').trim(),
  ];
}

function rowKey(row) {
  return row.join('\u0000');
}

/**
 * Normalise the offices to exactly the figures and dates the pages show.
 * The rows are sorted by their own values, not by their position in an export.
 */
export function contentForOffices(offices) {
  const normalized = (offices || []).map((office) => {
    const rows = (office.rows || [])
      .map(normalizeRow)
      .filter((row) => row[0] || row[1] || row[2])
      .sort((left, right) => {
        const a = rowKey(left);
        const b = rowKey(right);
        return a < b ? -1 : a > b ? 1 : 0;
      });
    return {
      slug: String(office.slug || ''),
      report_date: day(office.report_date),
      official_data_through: day(office.official_data_through),
      observed_data_through: day(office.observed_data_through),
      decisions: count(office.decisions),
      approved: count(office.approved),
      refused: count(office.refused),
      rows,
    };
  }).sort((left, right) => left.slug.localeCompare(right.slug));

  const report = normalized.reduce(
    (latest, office) => (office.report_date > latest ? office.report_date : latest),
    '',
  );
  return { report, offices: normalized };
}

export function contentHash(content) {
  return `sha256:${createHash('sha256').update(JSON.stringify(content)).digest('hex')}`;
}

/**
 * Return the stamp for this content. `previous` is data/last-updated.json, or
 * the stamp already on the page during the first migration. A changed report
 * moves the checked time; an unchanged one keeps the old stamp byte-for-byte.
 */
export function nextStampState(previous, content, now = new Date().toISOString()) {
  const content_hash = contentHash(content);
  const report = content.report || '';
  if (previous && previous.content_hash === content_hash && previous.report === report) {
    return { ...previous };
  }
  // First run: reuse the stamp already on the page so deploying the state does
  // not move a date by itself.
  if (previous && !previous.content_hash && previous.report === report && previous.checked) {
    return { content_hash, report, checked: previous.checked };
  }
  return { content_hash, report, checked: now };
}

export function stampProblem(state, content) {
  if (!state) return `${STAMP_FILE} is missing; run npm run chrome:sync`;
  if (!state.content_hash) return `${STAMP_FILE} has no content hash; run npm run chrome:sync`;
  if (state.content_hash !== contentHash(content)) {
    return `the report content changed since ${STAMP_FILE} was written; run npm run rebuild:pages`;
  }
  if (state.report !== (content.report || '')) {
    return `${STAMP_FILE} names a different report date; run npm run rebuild:pages`;
  }
  if (!state.checked || Number.isNaN(Date.parse(state.checked))) {
    return `${STAMP_FILE} has no valid checked time; run npm run rebuild:pages`;
  }
  return '';
}

export function readStampState(assetsRoot = ROOT) {
  try {
    const payload = JSON.parse(fs.readFileSync(path.join(assetsRoot, STAMP_FILE), 'utf8'));
    return payload && typeof payload === 'object' ? payload : null;
  } catch {
    return null;
  }
}

/** The stamp already written into the source page, used only for the migration. */
export function readPageStamp(assetsRoot = ROOT) {
  try {
    const html = fs.readFileSync(path.join(assetsRoot, STAMP_PAGE), 'utf8');
    const match = /<p class="iv-stamp"[^>]*data-iv-stamp[^>]*>[\s\S]*?<time datetime="([^"]+)">[\s\S]*?checked <time datetime="([^"]+)"/i.exec(html);
    return match ? { report: day(match[1]), checked: match[2] } : null;
  } catch {
    return null;
  }
}

function readRows(assetsRoot, file) {
  try {
    const payload = JSON.parse(fs.readFileSync(path.join(assetsRoot, file), 'utf8'));
    const rows = Array.isArray(payload) ? payload : payload && payload.decisions;
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

/** Read the published rows and summary counts exactly as the office pages do. */
export function buildStampContent(assetsRoot = ROOT) {
  const freshness = loadFreshness(assetsRoot);
  const offices = (freshness.offices || []).map((office) => {
    const rows = readRows(assetsRoot, `data/embassy-${office.slug}.json`);
    if (office.slug === 'new-delhi') {
      rows.push(...readRows(assetsRoot, 'data/visa_decisions.json'));
    }
    return { ...office, rows };
  });
  return contentForOffices(offices);
}

export function writeStampState(options = {}) {
  const assetsRoot = path.resolve(options.assetsRoot || ROOT);
  const now = options.now || process.env.GENERATED_NOW || new Date().toISOString();
  const content = buildStampContent(assetsRoot);
  const previous = readStampState(assetsRoot) || readPageStamp(assetsRoot);
  const next = nextStampState(previous, content, now);
  const file = path.join(assetsRoot, STAMP_FILE);
  const written = writeJSONIfChanged(file, next);
  const kept = Boolean(previous && previous.checked === next.checked);
  return { file, content, previous, next, written, kept };
}

export function checkStampState(options = {}) {
  const assetsRoot = path.resolve(options.assetsRoot || ROOT);
  const content = buildStampContent(assetsRoot);
  const problem = stampProblem(readStampState(assetsRoot), content);
  return { content, problem };
}

function main() {
  const check = process.argv.includes('--check');
  if (check) {
    const result = checkStampState();
    if (result.problem) {
      console.error(`last-updated: ${result.problem}`);
      process.exitCode = 1;
      return;
    }
    console.log(`last-updated: content hash and stamp match the ${result.content.report || 'current'} report.`);
    return;
  }

  const result = writeStampState();
  console.log(
    `last-updated: ${result.kept ? 'report unchanged; kept the existing stamp' : 'report changed; moved the stamp'}` +
    ` (${result.next.report || 'no report date'}, checked ${result.next.checked}).`,
  );
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
