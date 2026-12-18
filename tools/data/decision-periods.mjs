/**
 * Period lookup and monthly outcome summaries from the stored official files.
 *
 * The stored decision rows carry an office, a decision, an outcome and a date
 * with a stated basis (report period end, or fetch/capture date for Dublin).
 * They carry no application date. This module therefore never calculates an
 * application-to-decision wait, a share of applications decided, or a date for
 * a specific application. It aggregates only the rows that are stored.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { OFFICES } from '../../shared/offices.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const MIN_SAMPLE = 50;
export const INSUFFICIENT_MESSAGE = 'Not enough data for this period yet';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];

export function isIsoDate(value) {
  const raw = String(value || '');
  if (!ISO_DATE.test(raw)) return false;
  const date = new Date(`${raw}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === raw;
}

export function weekStart(value) {
  if (!isIsoDate(value)) return '';
  const date = new Date(`${value}T00:00:00Z`);
  const day = date.getUTCDay();
  const offset = day === 0 ? 6 : day - 1;
  date.setUTCDate(date.getUTCDate() - offset);
  return date.toISOString().slice(0, 10);
}

export function monthKey(value) {
  return isIsoDate(value) ? String(value).slice(0, 7) : '';
}

export function monthLabel(month) {
  const raw = String(month || '');
  if (!/^\d{4}-\d{2}$/.test(raw)) return raw;
  const [year, number] = raw.split('-');
  return `${MONTHS[Number(number) - 1] || number} ${year}`;
}

export function longDate(value) {
  const [year, month, day] = String(value || '').split('-');
  const monthName = MONTHS[Number(month) - 1];
  return year && monthName && day ? `${Number(day)} ${monthName} ${year}` : '';
}

export function emptyBucket() {
  return { total: 0, approved: 0, refused: 0 };
}

/**
 * Normalise rows into date-level and window-level aggregates.
 * Rows with no valid date are skipped and counted, never guessed into a day.
 */
export function aggregateRows(rows) {
  const byDate = new Map();
  let skipped = 0;
  let unsupportedOutcome = 0;
  for (const row of Array.isArray(rows) ? rows : []) {
    const date = String((row && row.date) || '').slice(0, 10);
    if (!isIsoDate(date)) {
      skipped += 1;
      continue;
    }
    const outcome = String((row && row.decision) || '').trim().toLowerCase();
    if (outcome !== 'approved' && outcome !== 'refused') unsupportedOutcome += 1;
    const bucket = byDate.get(date) || emptyBucket();
    bucket.total += 1;
    if (outcome === 'approved') bucket.approved += 1;
    else if (outcome === 'refused') bucket.refused += 1;
    byDate.set(date, bucket);
  }

  const exact = new Map([...byDate.entries()].sort(([left], [right]) => left.localeCompare(right)));
  const week = new Map();
  const month = new Map();
  for (const [date, bucket] of exact) {
    for (const [target, key] of [[week, weekStart(date)], [month, monthKey(date)]]) {
      const current = target.get(key) || emptyBucket();
      current.total += bucket.total;
      current.approved += bucket.approved;
      current.refused += bucket.refused;
      target.set(key, current);
    }
  }

  const dates = [...exact.keys()];
  return {
    skipped,
    unsupportedOutcome,
    exact: Object.fromEntries(exact),
    week: Object.fromEntries([...week.entries()].sort(([left], [right]) => left.localeCompare(right))),
    month: Object.fromEntries([...month.entries()].sort(([left], [right]) => left.localeCompare(right))),
    minDate: dates[0] || '',
    maxDate: dates[dates.length - 1] || '',
    rows: dates.reduce((sum, date) => sum + exact.get(date).total, 0),
  };
}

export function lookupPeriod(aggregates, mode, date) {
  const safeMode = ['exact', 'week', 'month'].includes(mode) ? mode : 'exact';
  if (!aggregates || !isIsoDate(date)) {
    return { key: '', total: 0, approved: 0, refused: 0, sufficient: false, missingDate: true };
  }
  const key = safeMode === 'exact' ? date : safeMode === 'week' ? weekStart(date) : monthKey(date);
  const bucket = (aggregates[safeMode] && aggregates[safeMode][key]) || emptyBucket();
  return {
    key,
    ...bucket,
    sufficient: bucket.total >= MIN_SAMPLE,
    missingDate: false,
  };
}

export function dateBasisLabel(basis) {
  if (basis === 'fetched') return 'capture date of the saved copy (not the application date)';
  if (basis === 'report_period_end') return 'report-period end date in the official file';
  return 'date recorded in the official file';
}

export function loadDecisionPeriods(assetsRoot = ROOT) {
  const dataDir = path.join(assetsRoot, 'data');
  return OFFICES.map((office) => {
    let payload = {};
    try {
      payload = JSON.parse(fs.readFileSync(path.join(dataDir, office.file), 'utf8'));
    } catch {
      payload = {};
    }
    const aggregates = aggregateRows(payload.decisions);
    return {
      slug: office.slug,
      name: office.name,
      kind: office.kind,
      snapshot: office.snapshot,
      reportDate: String(payload.report_date || '').slice(0, 10),
      dateBasis: payload.date_basis || '',
      dateBasisLabel: dateBasisLabel(payload.date_basis),
      note: payload.note || '',
      ...aggregates,
    };
  });
}

/**
 * Monthly outcome counts per office. A month is sufficient only at or above
 * the minimum sample; a thin month is kept separately and never shows a share.
 */
export function buildTrends(offices, { minSample = MIN_SAMPLE } = {}) {
  const rows = [];
  const thin = [];
  for (const office of Array.isArray(offices) ? offices : []) {
    for (const [month, bucket] of Object.entries(office.month || {})) {
      const item = {
        slug: office.slug,
        office: office.name,
        month,
        monthLabel: monthLabel(month),
        total: bucket.total,
        approved: bucket.approved,
        refused: bucket.refused,
        medianDays: null,
      };
      if (bucket.total >= minSample) {
        rows.push({
          ...item,
          approvedShare: bucket.total ? (bucket.approved / bucket.total) * 100 : 0,
        });
      } else {
        thin.push(item);
      }
    }
  }
  rows.sort((left, right) => right.month.localeCompare(left.month) || left.office.localeCompare(right.office));
  thin.sort((left, right) => right.month.localeCompare(left.month) || left.office.localeCompare(right.office));
  return { rows, thin, minSample };
}

/** Compact, self-contained data for the My place page. */
export function buildMyPlaceDataset(offices) {
  return {
    minSample: MIN_SAMPLE,
    missingApplicationDate: true,
    insufficientMessage: INSUFFICIENT_MESSAGE,
    offices: (Array.isArray(offices) ? offices : []).map((office) => ({
      slug: office.slug,
      name: office.name,
      kind: office.kind,
      reportDate: office.reportDate,
      dateBasis: office.dateBasis,
      dateBasisLabel: office.dateBasisLabel,
      minDate: office.minDate,
      maxDate: office.maxDate,
      storedRows: office.rows,
      exact: office.exact,
      week: office.week,
      month: office.month,
    })),
  };
}

export { ROOT };
