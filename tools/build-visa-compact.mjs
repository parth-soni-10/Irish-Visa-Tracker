/**
 * Build the compact history payload the tracker fetches instead of the full
 * decision file.
 *
 * `/data/visa_decisions.json` is the published dataset: an array of
 * `[date, application number, decision]` rows, 2.4 MB raw. Every browser that
 * opens History or Saved downloads all of it, and on a throttled phone that
 * single file decided when the tab painted: the request started at 1.4 s and
 * the compressed 198 KB finished at 3.2 s, so the table could not appear
 * before 4.4 s.
 *
 * The same rows are published here in a columnar form: one date list, one
 * string per date of application numbers as deltas from the previous number
 * (the file is ascending within a day, checked below), each followed by `A`
 * or `R`. Notice rows ("NO_FILE_…") keep their exact text in `notes`. Decoding
 * restores the identical row array, so every render path is unchanged, while
 * the transfer and the JSON parse both shrink by about two thirds.
 *
 * The published dataset keeps its documented shape for the open-data page,
 * the JSON-LD dataset entries and the Functions that read it server-side.
 */

import fs from 'node:fs';
import path from 'node:path';
import { writeFileIfChanged } from './write-json.mjs';

const DECISION = /^(approved|refused)$/i;
const FORMAT_VERSION = 1;

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function isRealDecision(value) {
  return DECISION.test(String(value == null ? '' : value).trim());
}

function encodeDay(date, rows, notes) {
  const parts = [];
  let previous = null;
  for (const row of rows) {
    if (!isRealDecision(row[2])) {
      notes.push([date, String(row[1]), String(row[2] == null ? '' : row[2])]);
      continue;
    }
    const number = Number(String(row[1]).trim());
    // A non-numeric application number cannot be delta encoded; keep it whole
    // so the decoder rebuilds the exact string.
    if (!Number.isFinite(number) || String(row[1]).trim() !== String(number)) {
      throw new Error(`visa_compact: application number ${JSON.stringify(row[1])} on ${date} is not an integer`);
    }
    if (previous !== null && number < previous) {
      throw new Error(`visa_compact: numbers are not ascending on ${date} (${row[1]} after ${previous})`);
    }
    const delta = previous === null ? number : number - previous;
    parts.push(`${delta}${/^approved$/i.test(String(row[2]).trim()) ? 'A' : 'R'}`);
    previous = number;
  }
  return parts.join(',');
}

export function encodeVisaRows(rows) {
  const dates = [];
  const days = [];
  const notes = [];
  const byDate = new Map();
  for (const row of rows) {
    if (!Array.isArray(row) || !row[0]) continue;
    const date = String(row[0]);
    if (!byDate.has(date)) {
      byDate.set(date, []);
      dates.push(date);
    }
    byDate.get(date).push(row);
  }
  for (const date of dates) {
    days.push(encodeDay(date, byDate.get(date), notes));
  }
  return { v: FORMAT_VERSION, total: rows.length, dates, days, notes };
}

export function buildVisaCompact({ dataDir, outFile }) {
  const sourcePath = path.join(dataDir, 'visa_decisions.json');
  const rows = readJson(sourcePath);
  if (!Array.isArray(rows)) throw new Error('visa_compact: visa_decisions.json is not an array');
  const payload = encodeVisaRows(rows);
  // A build of unchanged data must not produce a diff, so the timestamp is
  // only written when the rows actually changed.
  let previous = null;
  try {
    previous = readJson(outFile);
  } catch {
    previous = null;
  }
  const body = JSON.stringify(payload);
  const previousBody = previous ? JSON.stringify({ ...previous, generated_at: undefined }) : null;
  if (previous && previousBody === body) {
    return { rows: rows.length, bytes: fs.statSync(outFile).size, unchanged: true };
  }
  payload.generated_at = new Date().toISOString();
  const text = JSON.stringify(payload);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  writeFileIfChanged(outFile, text);
  return { rows: rows.length, bytes: Buffer.byteLength(text), unchanged: false };
}
