#!/usr/bin/env node
/**
 * Office-transfer candidates.
 *
 * A number that appears in two offices is not proof of a transfer: an office
 * can republish a transferred case, a number can be reissued, or the same
 * applicant can appear in a cumulative and a period report. This tool therefore
 * emits review candidates, never a claim. The confidence rule is:
 *
 *   candidate - both rows are official and the decisions are <= 30 days apart
 *   review    - both rows are official and the decisions are <= 90 days apart
 *   low       - any other cross-office duplication
 *
 * A human reviews data/office-transfers.json; the tracker never moves a row
 * between offices automatically.
 *
 *   node tools/detect-transfers.mjs --write
 *   node tools/detect-transfers.mjs --check
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { officeSourceStatus } from '../shared/office-status.js';
import { writeJSONIfChanged } from './write-json.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'data');
const OUT = path.join(DATA, 'office-transfers.json');
const FILES = [
  'embassy-new-delhi.json', 'embassy-beijing.json', 'embassy-dublin.json',
  'embassy-abu-dhabi.json', 'embassy-abuja.json', 'embassy-ankara.json',
];

const DAY = 86400000;

function day(value) {
  const parsed = Date.parse(`${String(value || '').slice(0, 10)}T00:00:00Z`);
  return Number.isFinite(parsed) ? parsed : null;
}

export function detectTransfers(offices) {
  const seen = new Map();
  for (const office of offices) {
    const slug = String(office.office || '');
    const source = officeSourceStatus(office);
    for (const row of office.decisions || []) {
      const number = String(row.number || row.application_number || row.applicationNumber || '').replace(/\D/g, '');
      if (!number || number.length < 6) continue;
      if (!seen.has(number)) seen.set(number, []);
      seen.get(number).push({
        office: slug,
        date: String(row.date || '').slice(0, 10),
        decision: row.decision || '',
        official: source === 'official',
      });
    }
  }

  const transfers = [];
  for (const [number, rows] of seen) {
    const offices = [...new Set(rows.map((row) => row.office))];
    if (offices.length < 2) continue;
    const officialRows = rows.filter((row) => row.official);
    const dates = officialRows.map((row) => day(row.date)).filter((value) => value != null);
    const span = dates.length > 1 ? (Math.max(...dates) - Math.min(...dates)) / DAY : 0;
    let confidence = 'low';
    if (officialRows.length === rows.length && span <= 30) confidence = 'candidate';
    else if (officialRows.length === rows.length && span <= 90) confidence = 'review';
    transfers.push({
      number,
      offices: offices.sort(),
      decisions: rows.map((row) => ({ office: row.office, date: row.date, decision: row.decision })),
      date_span_days: Math.round(span),
      confidence,
    });
  }

  transfers.sort((a, b) => a.number.localeCompare(b.number));
  return {
    generated_at: new Date().toISOString(),
    rule: 'candidate = both official and <=30 days apart; review = both official and <=90 days apart; low = any other cross-office duplicate. Review only; never an automatic transfer.',
    count: transfers.length,
    transfers,
  };
}

export function buildTransferReport(dataDir = DATA) {
  const offices = FILES.map((file) => {
    try {
      return JSON.parse(fs.readFileSync(path.join(dataDir, file), 'utf8'));
    } catch {
      return null;
    }
  }).filter(Boolean);
  return detectTransfers(offices);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const report = buildTransferReport();
  const write = process.argv.includes('--write');
  if (write) {
    writeJSONIfChanged(OUT, report);
    console.log(`office-transfers.json: ${report.count} candidate(s)`);
  } else {
    const existing = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : null;
    const same = existing && existing.count === report.count
      && JSON.stringify(existing.transfers) === JSON.stringify(report.transfers);
    if (!same) {
      console.error('office-transfers.json is stale; run node tools/detect-transfers.mjs --write');
      process.exit(1);
    }
    console.log(`office-transfers.json: ${report.count} candidate(s), current`);
  }
}
