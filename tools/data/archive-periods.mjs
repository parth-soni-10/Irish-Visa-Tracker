/**
 * Dated monthly and weekly archive totals from the stored office files.
 *
 * Only Abu Dhabi, Abuja and Ankara publish rows with a dated report period.
 * New Delhi, Beijing and Dublin publish cumulative lists or snapshots, so
 * counting their rows by month or week would double-count decisions. This
 * module reads the same three stored files on disk and never estimates a
 * period that has no rows.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { decisionRows } from '../../shared/office-decisions.js';
import { OFFICES } from '../../shared/offices.js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const ARCHIVE_OFFICE_SLUGS = Object.freeze(OFFICES.filter((office) => office.weekly).map((office) => office.slug));
export const ARCHIVE_INDEX_ROUTE = '/visa-decisions-archive';
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];

const DATED_OFFICES = OFFICES.filter((office) => office.weekly);

function isoDate(value) {
  const raw = String(value || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : '';
}

function normalizeDecision(value) {
  const raw = String(value || '').trim().toLowerCase();
  if (raw === 'approved' || raw === 'granted') return 'Approved';
  if (raw === 'refused' || raw === 'rejected') return 'Refused';
  return null;
}

function addDays(date, days) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export function weekStart(date) {
  const value = new Date(`${date}T00:00:00Z`);
  const offset = (value.getUTCDay() + 6) % 7;
  value.setUTCDate(value.getUTCDate() - offset);
  return value.toISOString().slice(0, 10);
}

export function monthLabel(month) {
  const [year, number] = String(month || '').split('-');
  const index = Number(number) - 1;
  return MONTHS[index] ? `${MONTHS[index]} ${year}` : String(month || '');
}

export function weekLabel(start, end) {
  const [startYear, startMonth, startDay] = String(start || '').split('-').map(Number);
  const [endYear, endMonth, endDay] = String(end || '').split('-').map(Number);
  if (!startYear || !startMonth || !startDay || !endYear || !endMonth || !endDay) return `${start} to ${end}`;
  if (startYear === endYear && startMonth === endMonth) {
    return `${startDay} to ${endDay} ${MONTHS[startMonth - 1]} ${startYear}`;
  }
  if (startYear === endYear) {
    return `${startDay} ${MONTHS[startMonth - 1]} to ${endDay} ${MONTHS[endMonth - 1]} ${startYear}`;
  }
  return `${startDay} ${MONTHS[startMonth - 1]} ${startYear} to ${endDay} ${MONTHS[endMonth - 1]} ${endYear}`;
}

function monthEnd(month) {
  const [year, number] = String(month || '').split('-').map(Number);
  if (!year || !number) return '';
  return new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10);
}

/**
 * Read the stored dated rows from the three weekly office files.
 * Duplicate application numbers in one office keep the latest row, matching
 * the report-data loader that feeds the monthly report.
 */
export function loadDatedRows(assetsRoot = ROOT) {
  const dataDir = path.join(assetsRoot, 'data');
  const rows = new Map();
  for (const office of DATED_OFFICES) {
    let payload = {};
    try {
      payload = JSON.parse(fs.readFileSync(path.join(dataDir, office.file), 'utf8'));
    } catch {
      payload = {};
    }
    const reportDate = isoDate(payload.report_date || payload.as_of);
    for (const row of decisionRows(payload)) {
      const date = isoDate(row[0]) || reportDate;
      const number = String(row[1] || '').trim();
      const decision = normalizeDecision(row[2]);
      if (!date || !number || !decision) continue;
      const key = `${office.slug}|${number}`;
      const existing = rows.get(key);
      if (!existing || date >= existing.date) {
        rows.set(key, { date, number, decision, office: office.slug });
      }
    }
  }
  return [...rows.values()];
}

function emptyBucket(kind, key, startDate, endDate) {
  return {
    kind,
    key,
    route: `${ARCHIVE_INDEX_ROUTE}/${kind}/${key}`,
    startDate,
    endDate,
    total: 0,
    approved: 0,
    refused: 0,
    minDate: '',
    maxDate: '',
    offices: new Map(),
  };
}

function addRow(bucket, row, officeName) {
  bucket.total += 1;
  if (row.decision === 'Approved') bucket.approved += 1;
  else if (row.decision === 'Refused') bucket.refused += 1;
  if (!bucket.minDate || row.date < bucket.minDate) bucket.minDate = row.date;
  if (!bucket.maxDate || row.date > bucket.maxDate) bucket.maxDate = row.date;
  const current = bucket.offices.get(row.office) || {
    slug: row.office,
    name: officeName,
    decisions: 0,
    approved: 0,
    refused: 0,
    dates: new Set(),
  };
  current.decisions += 1;
  if (row.decision === 'Approved') current.approved += 1;
  if (row.decision === 'Refused') current.refused += 1;
  current.dates.add(row.date);
  bucket.offices.set(row.office, current);
}

function finalize(bucket) {
  const label = bucket.kind === 'month'
    ? monthLabel(bucket.key)
    : weekLabel(bucket.startDate, bucket.endDate);
  const offices = DATED_OFFICES
    .map((office) => bucket.offices.get(office.slug))
    .filter(Boolean)
    .map((office) => {
      const dates = [...office.dates].sort();
      return {
        slug: office.slug,
        name: office.name,
        decisions: office.decisions,
        approved: office.approved,
        refused: office.refused,
        share: office.decisions ? Math.round((office.approved / office.decisions) * 1000) / 10 : 0,
        dates,
        minDate: dates[0],
        maxDate: dates[dates.length - 1],
      };
    });
  return {
    kind: bucket.kind,
    key: bucket.key,
    route: bucket.route,
    startDate: bucket.startDate,
    endDate: bucket.endDate,
    label,
    title: `Ireland visa decisions ${label}`,
    total: bucket.total,
    approved: bucket.approved,
    refused: bucket.refused,
    share: bucket.total ? Math.round((bucket.approved / bucket.total) * 1000) / 10 : 0,
    minDate: bucket.minDate,
    maxDate: bucket.maxDate,
    offices,
  };
}

/**
 * Build month and week buckets from dated decision rows. Buckets with no
 * rows do not exist in the returned lists, so no empty page is generated.
 */
export function buildArchivePeriods(rows = []) {
  const nameFor = new Map(OFFICES.map((office) => [office.slug, office.name]));
  const months = new Map();
  const weeks = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || row.dated === false) continue;
    const date = isoDate(row.date);
    const decision = normalizeDecision(row.decision);
    if (!date || !decision || !nameFor.has(row.office)) continue;
    const month = date.slice(0, 7);
    if (!months.has(month)) {
      months.set(month, emptyBucket('month', month, `${month}-01`, monthEnd(month)));
    }
    addRow(months.get(month), { ...row, date, decision }, nameFor.get(row.office));

    const start = weekStart(date);
    if (!weeks.has(start)) {
      weeks.set(start, emptyBucket('week', start, start, addDays(start, 6)));
    }
    addRow(weeks.get(start), { ...row, date, decision }, nameFor.get(row.office));
  }
  const finish = (map) => [...map.values()]
    .map(finalize)
    .filter((period) => period.total > 0)
    .sort((left, right) => right.key.localeCompare(left.key));
  const monthPeriods = finish(months);
  const weekPeriods = finish(weeks);
  const dates = (Array.isArray(rows) ? rows : [])
    .filter((row) => row && row.dated !== false)
    .map((row) => isoDate(row.date))
    .filter(Boolean)
    .sort();
  return {
    months: monthPeriods,
    weeks: weekPeriods,
    latestDate: dates[dates.length - 1] || '',
    latestMonth: dates.length ? dates[dates.length - 1].slice(0, 7) : '',
    rows: dates.length,
  };
}

export function loadArchivePeriods(assetsRoot = ROOT) {
  return buildArchivePeriods(loadDatedRows(assetsRoot));
}

/** Sitemap lastmod for the archive index, each month page and each week page. */
export function archiveLastmods(assetsRoot = ROOT) {
  const periods = loadArchivePeriods(assetsRoot);
  const map = new Map();
  let latest = '';
  for (const period of [...periods.months, ...periods.weeks]) {
    if (!period.route || !period.maxDate) continue;
    map.set(period.route, period.maxDate);
    if (period.maxDate > latest) latest = period.maxDate;
  }
  if (latest) map.set(ARCHIVE_INDEX_ROUTE, latest);
  return map;
}

export function archiveFilePath(period) {
  return path.posix.join('visa-decisions-archive', period.kind, `${period.key}.html`);
}
