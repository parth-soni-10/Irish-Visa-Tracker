#!/usr/bin/env node
/**
 * Build-time reconciliation for every official office file.
 *
 * This is deliberately stricter than a checksum check: it verifies the
 * manifest, freshness file, report index and office rows agree, that the
 * counts are internally consistent, that no cumulative file moved backwards,
 * and that the built pages contain the same canonical numbers.
 *
 *   node tools/qa/verify-data-invariants.mjs
 *   node tools/qa/verify-data-invariants.mjs --pages .pages-dist
 *   node tools/qa/verify-data-invariants.mjs --write-baseline
 *   node tools/qa/verify-data-invariants.mjs --require-official
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { decisionChecksum } from '../data/embassy-checksum.mjs';
import { writeJSONIfChanged } from '../build/write-json.mjs';
import { isBlockedSourceNote } from './blocked-source.mjs';

import { longDate } from '../../shared/dates.js';
import { OFFICE_SLUGS } from '../../shared/offices.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
const BASELINE_FILE = path.join(DATA, 'ingest-baseline.json');
const EXPECTED_SLUGS = OFFICE_SLUGS;
const DECISIONS = new Set(['Approved', 'Refused']);


function readJSON(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`cannot read ${path.relative(ROOT, file)}: ${error.message}`);
  }
}

function isDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))
    && Number.isFinite(Date.parse(`${value}T00:00:00Z`));
}

function countByDate(rows) {
  const counts = new Map();
  for (const row of rows) {
    if (!row || !isDate(row.date)) continue;
    counts.set(row.date, (counts.get(row.date) || 0) + 1);
  }
  return counts;
}

function push(errors, message) {
  errors.push(message);
}

function checkOfficeFile(errors, slug, office, manifestOffice) {
  const decisions = Array.isArray(office.decisions) ? office.decisions : null;
  if (!decisions) {
    push(errors, `${slug}: decisions array is missing`);
    return null;
  }
  if (!decisions.length) push(errors, `${slug}: decisions array is empty`);
  if (!isDate(office.report_date)) push(errors, `${slug}: invalid report_date ${office.report_date}`);
  if (office.office !== slug) push(errors, `${slug}: office field is ${office.office}`);

  let approved = 0;
  let refused = 0;
  const seen = new Set();
  let latest = '';
  for (const [index, row] of decisions.entries()) {
    if (!row || !isDate(row.date)) {
      push(errors, `${slug}: row ${index} has invalid date ${row && row.date}`);
      continue;
    }
    const number = String(row.number || '').trim();
    if (!/^\d{6,}$/.test(number)) push(errors, `${slug}: row ${index} has invalid number ${row.number}`);
    if (!DECISIONS.has(row.decision)) push(errors, `${slug}: row ${index} has invalid decision ${row.decision}`);
    if (row.decision === 'Approved') approved += 1;
    if (row.decision === 'Refused') refused += 1;
    if (row.date > latest) latest = row.date;
    const key = `${row.date}|${number}`;
    if (seen.has(key)) push(errors, `${slug}: duplicate row ${key}`);
    seen.add(key);
  }
  if (latest && latest !== office.report_date) {
    push(errors, `${slug}: report_date ${office.report_date} is not the newest row date ${latest}`);
  }

  const checksum = decisionChecksum(decisions);
  if (office.checksum !== checksum) {
    push(errors, `${slug}: checksum ${office.checksum} != ${checksum}`);
  }

  const current = decisions.filter((row) => row && row.date === office.report_date);
  const currentApproved = current.filter((row) => row.decision === 'Approved').length;
  const currentRefused = current.filter((row) => row.decision === 'Refused').length;
  if (manifestOffice) {
    if (Number(manifestOffice.decisions) !== current.length) {
      push(errors, `${slug}: manifest decisions ${manifestOffice.decisions} != current report ${current.length}`);
    }
    if (Number(manifestOffice.archive_decisions) !== decisions.length) {
      push(errors, `${slug}: manifest archive_decisions ${manifestOffice.archive_decisions} != office rows ${decisions.length}`);
    }
    if (Number(manifestOffice.approved) !== currentApproved) {
      push(errors, `${slug}: manifest approved ${manifestOffice.approved} != ${currentApproved}`);
    }
    if (Number(manifestOffice.refused) !== currentRefused) {
      push(errors, `${slug}: manifest refused ${manifestOffice.refused} != ${currentRefused}`);
    }
    if (manifestOffice.report_date !== office.report_date) {
      push(errors, `${slug}: manifest report_date ${manifestOffice.report_date} != ${office.report_date}`);
    }
    const historical = decisions.length - current.length;
    if (Number(manifestOffice.historical_decisions) !== historical) {
      push(errors, `${slug}: manifest historical_decisions ${manifestOffice.historical_decisions} != ${historical}`);
    }
  }

  const reports = Array.isArray(manifestOffice && manifestOffice.archive_reports)
    ? manifestOffice.archive_reports
    : [];
  const archiveCounts = countByDate(decisions);
  let archiveTotal = 0;
  const reportDates = new Set();
  for (const report of reports) {
    const date = String(report && report.report_date);
    if (!isDate(date)) push(errors, `${slug}: archive report has invalid date ${date}`);
    if (reportDates.has(date)) push(errors, `${slug}: duplicate archive report ${date}`);
    reportDates.add(date);
    const expected = archiveCounts.get(date) || 0;
    if (Number(report.decisions) !== expected) {
      push(errors, `${slug}: archive report ${date} says ${report.decisions}, rows say ${expected}`);
    }
    archiveTotal += Number(report.decisions) || 0;
  }
  if (archiveTotal !== decisions.length) {
    push(errors, `${slug}: archive_reports total ${archiveTotal} != decisions ${decisions.length}`);
  }
  for (const date of archiveCounts.keys()) {
    if (!reportDates.has(date)) push(errors, `${slug}: rows on ${date} have no archive_reports entry`);
  }
  return { approved, refused, decisions: decisions.length, current: current.length };
}

function checkVisaDecisions(errors, rows) {
  if (!Array.isArray(rows)) {
    push(errors, 'visa_decisions.json: expected an array');
    return;
  }
  const seen = new Set();
  for (const [index, row] of rows.entries()) {
    if (!Array.isArray(row) || row.length < 3) {
      push(errors, `visa_decisions.json: row ${index} is not [date, irl, decision]`);
      continue;
    }
    if (!isDate(row[0])) push(errors, `visa_decisions.json: row ${index} has invalid date ${row[0]}`);
    const irl = String(row[1] || '').trim();
    const placeholder = irl.startsWith('NO_FILE_');
    if (!placeholder && !/^\d{6,}$/.test(irl)) {
      push(errors, `visa_decisions.json: row ${index} has invalid IRL ${row[1]}`);
    }
    if (!placeholder && !DECISIONS.has(row[2])) {
      push(errors, `visa_decisions.json: row ${index} has invalid decision ${row[2]}`);
    }
    const key = `${row[0]}|${irl}`;
    if (seen.has(key)) push(errors, `visa_decisions.json: duplicate row ${key}`);
    seen.add(key);
  }
}

function checkReportIndex(errors, index, offices) {
  const bySlug = new Map((offices || []).map((office) => [office.office, office]));
  for (const slug of EXPECTED_SLUGS) {
    const entries = index && index.offices ? index.offices[slug] : null;
    if (!Array.isArray(entries) || !entries.length) {
      push(errors, `${slug}: report index has no entries`);
      continue;
    }
    const dates = new Set();
    for (const entry of entries) {
      const date = String(entry && entry.report_date);
      if (!isDate(date)) push(errors, `${slug}: report index has invalid date ${date}`);
      if (dates.has(date)) push(errors, `${slug}: duplicate report index entry ${date}`);
      dates.add(date);
      if (!Number.isInteger(entry.decisions) || entry.decisions <= 0) {
        push(errors, `${slug}: report index ${date} has invalid decisions ${entry.decisions}`);
      }
    }
    const office = bySlug.get(slug);
    if (!office) continue;
    const current = office.decisions.filter((row) => row.date === office.report_date);
    const entry = entries.find((candidate) => candidate.report_date === office.report_date);
    if (!entry) {
      push(errors, `${slug}: report index is missing current report ${office.report_date}`);
      continue;
    }
    if (entry.decisions !== current.length) {
      push(errors, `${slug}: report index current count ${entry.decisions} != ${current.length}`);
    }
    if (entry.checksum !== decisionChecksum(current)) {
      push(errors, `${slug}: report index current checksum does not match rows`);
    }
  }
}

function checkFreshness(errors, freshness, manifest, offices) {
  if (!freshness || !Array.isArray(freshness.offices)) {
    push(errors, 'freshness.json: offices array is missing');
    return;
  }
  const bySlug = new Map(freshness.offices.map((office) => [office.slug, office]));
  for (const manifestOffice of manifest.offices || []) {
    const office = bySlug.get(manifestOffice.slug);
    if (!office) {
      push(errors, `${manifestOffice.slug}: freshness entry is missing`);
      continue;
    }
    for (const field of ['report_date', 'decisions', 'approved', 'refused']) {
      if (office[field] !== manifestOffice[field]) {
        push(errors, `${manifestOffice.slug}: freshness ${field} ${office[field]} != manifest ${manifestOffice[field]}`);
      }
    }
  }
  for (const slug of EXPECTED_SLUGS) {
    if (!bySlug.has(slug)) push(errors, `${slug}: freshness entry is missing`);
  }
}

function checkBaseline(errors, baseline, offices) {
  if (!baseline || !baseline.offices) {
    push(errors, 'ingest-baseline.json: missing offices map');
    return;
  }
  for (const office of offices) {
    const previous = baseline.offices[office.office];
    if (!previous) {
      push(errors, `${office.office}: no baseline entry`);
      continue;
    }
    if (Number(previous.total) > office.decisions.length) {
      push(errors, `${office.office}: total fell from ${previous.total} to ${office.decisions.length}`);
    }
    if (previous.report_date && office.report_date < previous.report_date) {
      push(errors, `${office.office}: report date moved from ${previous.report_date} to ${office.report_date}`);
    }
  }
}

function pageContains(errors, file, needles) {
  const full = path.join(file);
  if (!fs.existsSync(full)) {
    push(errors, `${path.basename(file)}: built page is missing (run npm run build)`);
    return;
  }
  const html = fs.readFileSync(full, 'utf8');
  for (const needle of needles) {
    if (!html.includes(needle)) push(errors, `${path.basename(file)}: missing ${needle}`);
  }
}

function checkPages(errors, pagesDir, manifest) {
  const absolute = path.resolve(ROOT, pagesDir);
  if (!fs.existsSync(absolute)) {
    push(errors, `${pagesDir}: built pages directory is missing (run npm run build)`);
    return;
  }
  const status = path.join(absolute, 'status.html');
  const data = path.join(absolute, 'data.html');
  for (const office of manifest.offices || []) {
    const count = Number(office.decisions).toLocaleString('en-IE');
    const date = longDate(office.report_date);
    pageContains(errors, status, [count, date]);
    pageContains(errors, path.join(absolute, `${office.slug}-visa-decisions.html`), [count, date]);
    pageContains(errors, data, [date]);
  }
}


export function verifyDataInvariants({
  dataDir = DATA,
  pagesDir = null,
  requireOfficial = false,
  allowBlockedSources = false,
  writeBaseline = false,
  today = new Date().toISOString().slice(0, 10),
} = {}) {
  const errors = [];
  const manifest = readJSON(path.join(dataDir, 'data_manifest.json'));
  const freshness = readJSON(path.join(dataDir, 'freshness.json'));
  const reportIndex = readJSON(path.join(dataDir, 'reports', 'index.json'));
  const visaDecisions = readJSON(path.join(dataDir, 'visa_decisions.json'));

  if (!Array.isArray(manifest.offices) || !manifest.offices.length) {
    push(errors, 'data_manifest.json: offices array is missing');
    return { errors, offices: [] };
  }
  const offices = [];
  for (const slug of EXPECTED_SLUGS) {
    const manifestOffice = manifest.offices.find((office) => office.slug === slug);
    if (!manifestOffice) {
      push(errors, `${slug}: manifest entry is missing`);
      continue;
    }
    if (requireOfficial && manifestOffice.status !== 'official') {
      const blocked = allowBlockedSources && isBlockedSourceNote(manifestOffice.note);
      if (!blocked) push(errors, `${slug}: status is ${manifestOffice.status}`);
    }
    if (manifestOffice.report_date > today) {
      push(errors, `${slug}: report_date ${manifestOffice.report_date} is in the future`);
    }
    let office;
    try {
      office = readJSON(path.join(dataDir, `embassy-${slug}.json`));
    } catch (error) {
      push(errors, error.message);
      continue;
    }
    offices.push(office);
    const result = checkOfficeFile(errors, slug, office, manifestOffice);
    if (result && requireOfficial && (result.current === 0 || result.decisions === 0)) {
      push(errors, `${slug}: official status with an empty current report`);
    }
  }

  checkVisaDecisions(errors, visaDecisions);
  checkReportIndex(errors, reportIndex, offices);
  checkFreshness(errors, freshness, manifest, offices);

  // A missing or unreadable baseline must never be replaced with a fresh one:
  // a new baseline starts from the current totals, so a falling office total
  // would pass unnoticed. `--write-baseline` may only update a readable file.
  let baseline = null;
  const baselineFile = path.join(dataDir, 'ingest-baseline.json');
  try {
    baseline = JSON.parse(fs.readFileSync(baselineFile, 'utf8'));
  } catch (error) {
    const reason = error && error.code === 'ENOENT'
      ? 'file is missing'
      : String(error && error.message || error).split('\n')[0];
    push(errors, `data/ingest-baseline.json is unreadable; refusing to write a new baseline (${reason})`);
  }
  if (baseline) checkBaseline(errors, baseline, offices);

  if (pagesDir) checkPages(errors, pagesDir, manifest);

  return { errors, offices };
}

function main() {
  const args = process.argv.slice(2);
  const pagesIndex = args.indexOf('--pages');
  const pagesDir = pagesIndex >= 0 ? args[pagesIndex + 1] : null;
  const requireOfficial = args.includes('--require-official');
  const allowBlockedSources = args.includes('--allow-blocked-sources');
  const writeBaseline = args.includes('--write-baseline');

  let result;
  try {
    result = verifyDataInvariants({ pagesDir, requireOfficial, allowBlockedSources, writeBaseline });
  } catch (error) {
    console.error(`Data invariant verification failed: ${error.message}`);
    process.exitCode = 1;
    return;
  }
  if (result.errors.length) {
    for (const error of result.errors) console.error(`Data invariant failed: ${error}`);
    console.error(`Data invariants: ${result.errors.length} violation(s). No baseline was written.`);
    process.exitCode = 1;
    return;
  }
  if (writeBaseline) {
    const offices = Object.fromEntries(
      result.offices
        .sort((a, b) => String(a.office).localeCompare(String(b.office)))
        .map((office) => [
          office.office,
          {
            total: office.decisions.length,
            report_date: office.report_date,
            checksum: office.checksum,
          },
        ])
    );
    const previous = (() => {
      try {
        return JSON.parse(fs.readFileSync(BASELINE_FILE, 'utf8'));
      } catch {
        return null;
      }
    })();
    const baseline = {
      generated_at: previous && JSON.stringify(previous.offices) === JSON.stringify(offices)
        ? previous.generated_at
        : new Date().toISOString(),
      offices,
    };
    const changed = writeJSONIfChanged(BASELINE_FILE, baseline);
    console.log(
      `${changed ? 'Wrote' : 'Kept'} ${path.relative(ROOT, BASELINE_FILE)} ` +
        `after verifying ${result.offices.length} offices.`
    );
    return;
  }
  console.log(`Data invariants passed for ${result.offices.length} offices.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
