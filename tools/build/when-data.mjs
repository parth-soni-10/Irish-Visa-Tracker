#!/usr/bin/env node
/**
 * The facts behind the six "when will I hear" pages.
 *
 * The official time is never calculated here: it is read from
 * data/processing-times.json, the same file the home watch panel fetches.
 * This module only counts what the office actually published in the last four
 * weeks, using dated reports the site already holds. When the records cannot
 * answer a four-week question, it returns `available: false` and a plain
 * reason; it never fills the gap with an estimate.
 */

import { distinctReports } from './report-entries.mjs';
import { WEEKLY_OFFICE_SLUGS } from '../../shared/offices.js';

export const WINDOW_DAYS = 28;

const DAY = 86400000;
const WEEKLY = new Set(WEEKLY_OFFICE_SLUGS);

const dateOnly = (value) => String(value || '').slice(0, 10);
const validDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value);

export function addDays(date, days) {
  if (!validDate(date) || !Number.isFinite(days)) return '';
  return new Date(Date.parse(`${date}T00:00:00Z`) + Math.round(days) * DAY).toISOString().slice(0, 10);
}

export function formatNumber(value) {
  return Number(value || 0).toLocaleString('en-IE');
}

/** Newest dated report first. Repeated unchanged snapshots collapse. */
export function datedReports(entries) {
  return distinctReports(Array.isArray(entries) ? entries : [])
    .filter((entry) => validDate(dateOnly(entry && entry.report_date)))
    .sort((a, b) => dateOnly(b.report_date).localeCompare(dateOnly(a.report_date)));
}

/**
 * Count the decisions an office published in the 28 days ending at its newest
 * dated file.
 *
 * Results:
 *   weekly      - sum the decisions in the reports dated inside the window.
 *   cumulative  - subtract the cumulative total of the last file before the
 *                 window from the newest total. This is net new published rows.
 *   newest      - a table that lists only its newest rows cannot give a
 *                 four-week total. Return the newest file count and say so.
 *   unavailable - no dated file, or no comparable earlier total.
 */
export function officeThroughput(slug, entries) {
  const reports = datedReports(entries);
  const newest = reports[0];
  if (!newest) {
    return { available: false, kind: 'unavailable', reason: 'No dated decision file is stored for this office.' };
  }
  const end = dateOnly(newest.report_date);
  const start = addDays(end, -(WINDOW_DAYS - 1));
  const inWindow = reports.filter((entry) => {
    const date = dateOnly(entry.report_date);
    return date >= start && date <= end;
  });

  if (WEEKLY.has(slug)) {
    const reportsUsed = inWindow.filter((entry) => Number(entry.decisions) > 0);
    const count = reportsUsed.reduce((sum, entry) => sum + Number(entry.decisions || 0), 0);
    return {
      available: true,
      kind: 'weekly',
      count,
      start,
      end,
      startDate: start,
      endDate: end,
      newestDate: end,
      newestSource: newest.source_file || '',
      reports: reportsUsed.length,
      exact: reportsUsed.length > 0,
      reason: reportsUsed.length
        ? `Added up the ${reportsUsed.length} report${reportsUsed.length === 1 ? '' : 's'} dated ${start} to ${end}.`
        : 'No dated report falls inside the last 28 days.',
    };
  }

  if (slug === 'dublin') {
    const stored = reports.reduce((max, entry) => Math.max(max, Number(entry.decisions) || 0), 0);
    return {
      available: false,
      kind: 'newest',
      count: Number(newest.decisions) || 0,
      stored,
      start,
      end,
      startDate: start,
      endDate: end,
      newestDate: end,
      newestSource: newest.source_file || '',
      reports: inWindow.length,
      reason: `Dublin publishes a table of its newest rows. The newest Tuesday file lists ${formatNumber(newest.decisions)} decisions; the stored list holds ${formatNumber(stored)}. It does not publish a four-week total.`,
    };
  }

  // New Delhi and Beijing republish a cumulative file. A difference between two
  // totals is the only count the site can support; it is not an estimate.
  const baseline = reports.find((entry) => dateOnly(entry.report_date) < start);
  if (!baseline) {
    return {
      available: false,
      kind: 'cumulative',
      count: null,
      start,
      end,
      startDate: start,
      endDate: end,
      newestDate: end,
      newestSource: newest.source_file || '',
      reports: inWindow.length,
      reason: `The tracker holds no earlier file before ${start} to compare with the ${end} file.`,
    };
  }
  const count = Number(newest.decisions) - Number(baseline.decisions);
  return {
    available: true,
    kind: 'cumulative',
    count,
    start,
    end,
    startDate: start,
    endDate: end,
    newestDate: end,
    newestSource: newest.source_file || '',
    latestCount: Number(newest.decisions) || 0,
    baselineDate: dateOnly(baseline.report_date),
    baselineCount: Number(baseline.decisions) || 0,
    reports: inWindow.length,
    exact: false,
    reason: `The office republishes a cumulative file. The ${end} file has ${formatNumber(newest.decisions)} rows; the ${dateOnly(baseline.report_date)} file had ${formatNumber(baseline.decisions)}. The difference is net new published rows.`,
  };
}

/** The history is the set of records the site actually kept, newest first. */
export function figureHistory(office) {
  const rows = Array.isArray(office && office.history) ? office.history.slice() : [];
  const reference = office && office.reference;
  if (reference) {
    const last = rows[rows.length - 1];
    if (!last || Number(last.low_weeks) !== Number(reference.low_weeks)
      || Number(last.high_weeks) !== Number(reference.high_weeks)
      || String(last.text) !== String(reference.text)) {
      throw new Error('processing-times history does not end at the current figure');
    }
  }
  return rows.sort((a, b) => String(b.recorded_at).localeCompare(String(a.recorded_at)));
}
