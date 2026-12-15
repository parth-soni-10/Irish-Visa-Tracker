#!/usr/bin/env node
/**
 * Backfill pre-2026 history from archived official files.
 *
 * The tracker never invents a pre-2026 row. This tool only reads a manifest of
 * real archived artifacts, verifies the declared checksum, and writes a
 * separate `data/history/pre-2026.json` with row-level provenance. With no
 * archive it reports `available: false` and writes nothing.
 *
 *   node tools/data/backfill-pre2026.mjs
 *   node tools/data/backfill-pre2026.mjs --write
 *
 * Archive layout:
 *   data/archive/pre-2026/manifest.json
 *   data/archive/pre-2026/<file>.csv | <file>.json
 *
 * Manifest entry:
 *   { "file": "new-delhi-2025.csv", "office": "new-delhi",
 *     "report_date": "2025-12-31", "source_url": "https://...",
 *     "checksum": "<sha256>" }
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeJSONIfChanged } from '../build/write-json.mjs';
import { OFFICE_SLUGS } from '../../shared/offices.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ARCHIVE = path.join(ROOT, 'data', 'archive', 'pre-2026');
const OUT = path.join(ROOT, 'data', 'history', 'pre-2026.json');
const OFFICES = new Set(OFFICE_SLUGS);

const readJson = (file, fallback) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
};

function decisionOf(value) {
  const text = String(value || '').trim().toLowerCase();
  if (text === 'approved' || text === 'granted' || text === 'a') return 'Approved';
  if (text === 'refused' || text === 'rejected' || text === 'r') return 'Refused';
  return null;
}

function isoDate(value) {
  const text = String(value || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : '';
}

function parseCsv(text) {
  const rows = [];
  const lines = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean);
  if (!lines.length) return rows;
  const header = lines[0].split(',').map((cell) => cell.trim().toLowerCase().replace(/\s+/g, '_'));
  for (const line of lines.slice(1)) {
    const cells = line.split(',');
    const row = {};
    header.forEach((key, index) => { row[key] = cells[index]; });
    rows.push(row);
  }
  return rows;
}

function normalizeRows(rows, meta) {
  const out = [];
  for (const row of rows || []) {
    if (!row || typeof row !== 'object') continue;
    const number = String(row.application_number || row.number || row.application_no || '').replace(/\D/g, '');
    const decision = decisionOf(row.decision || row.result || row.outcome);
    const date = isoDate(row.decision_date || row.date || row.decided);
    if (number.length < 6 || !decision || !date) continue;
    if (date >= '2026-01-01') continue;
    out.push({
      office: meta.office,
      number,
      decision,
      date,
      report_date: meta.report_date,
      source_file: meta.file,
      source_url: meta.source_url || '',
      checksum: meta.checksum,
    });
  }
  return out;
}

export function buildPre2026({ root = ROOT } = {}) {
  const archive = path.join(root, 'data', 'archive', 'pre-2026');
  const manifest = readJson(path.join(archive, 'manifest.json'), null);
  if (!manifest || !Array.isArray(manifest.files) || !manifest.files.length) {
    return {
      available: false,
      reason: 'No pre-2026 archive is present. Nothing is backfilled; the history stays empty rather than inferred.',
      rows: [],
    };
  }
  const rows = [];
  const files = [];
  const issues = [];
  for (const meta of manifest.files) {
    if (!meta || !meta.file || !OFFICES.has(meta.office) || !isoDate(meta.report_date)) {
      issues.push({ file: meta && meta.file, issue: 'manifest entry needs file, office and report_date' });
      continue;
    }
    const file = path.join(archive, meta.file);
    if (!fs.existsSync(file)) {
      issues.push({ file: meta.file, issue: 'archived file is missing' });
      continue;
    }
    const bytes = fs.readFileSync(file);
    if (meta.checksum) {
      const actual = crypto.createHash('sha256').update(bytes).digest('hex');
      if (actual !== meta.checksum) {
        issues.push({ file: meta.file, issue: 'checksum mismatch' });
        continue;
      }
    }
    const parsed = /\.json$/i.test(meta.file)
      ? readJson(file, [])
      : parseCsv(bytes.toString('utf8'));
    const normalized = normalizeRows(Array.isArray(parsed) ? parsed : parsed.rows || [], meta);
    rows.push(...normalized);
    files.push({ file: meta.file, office: meta.office, report_date: meta.report_date, rows: normalized.length });
  }
  const seen = new Set();
  const unique = rows.filter((row) => {
    const key = row.office + '|' + row.number + '|' + row.date;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return {
    available: true,
    generated_at: '',
    source: 'data/archive/pre-2026/manifest.json',
    files,
    issues,
    counts: {
      rows: unique.length,
      offices: [...new Set(unique.map((row) => row.office))].length,
      from: unique.map((row) => row.date).sort()[0] || null,
      to: unique.map((row) => row.date).sort().at(-1) || null,
    },
    rows: unique.sort((a, b) => a.date.localeCompare(b.date) || a.number.localeCompare(b.number)),
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const report = buildPre2026();
  if (!report.available) {
    console.log(`Pre-2026 backfill: unavailable. ${report.reason}`);
    process.exit(0);
  }
  const previous = readJson(OUT, null);
  const unchanged = previous && previous.generated_at &&
    JSON.stringify({ ...previous, generated_at: '' }) === JSON.stringify({ ...report, generated_at: '' });
  report.generated_at = unchanged ? previous.generated_at : new Date().toISOString();
  if (process.argv.includes('--write')) {
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    writeJSONIfChanged(OUT, report);
  }
  console.log(`Pre-2026 backfill: ${report.counts.rows} row(s) from ${report.files.length} file(s), ${report.issues.length} issue(s).`);
  if (report.issues.length) process.exit(1);
}
