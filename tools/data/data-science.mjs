#!/usr/bin/env node
/**
 * Data-science artifacts from the committed data.
 *
 * Three questions, each answered only from data that carries the needed field:
 *
 * - seasonality: monthly and weekday decision volume from the dated rows;
 * - change points: a sustained shift in the daily decision rate;
 * - survival: the share of community applications still undecided at 30/60/90
 *   days. Official files have no application date, so this stays `insufficient`
 *   until enough community reports exist.
 *
 * The output is a JSON file and the notebook in `docs/notebooks/` reads it. No
 * synthetic training row is used for a published number.
 *
 *   node tools/data/data-science.mjs --write
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadMonthlyData } from '../build/monthly-pages.mjs';
import { writeJSONIfChanged } from '../build/write-json.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'data', 'data-science.json');
const MIN_SAMPLE = 10;
const DAY_MS = 86400000;

const readJson = (file, fallback) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
};

function dayIndex(value) {
  const text = String(value || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const time = Date.parse(`${text}T00:00:00Z`);
  return Number.isFinite(time) ? Math.floor(time / DAY_MS) : null;
}

function daysInMonth(month) {
  const [year, number] = String(month).split('-').map(Number);
  if (!year || !number) return 0;
  return new Date(Date.UTC(year, number, 0)).getUTCDate();
}

/** Monthly and weekday volume with a per-day index (100 = the overall rate). */
export function decomposeSeasonality(rows) {
  const dated = (rows || []).filter((row) => row && row.dated !== false && dayIndex(row.date) != null);
  if (!dated.length) return { samples: 0, status: 'insufficient', months: [], weekdays: [] };
  const monthly = new Map();
  const weekday = Array.from({ length: 7 }, () => 0);
  for (const row of dated) {
    const month = row.date.slice(0, 7);
    monthly.set(month, (monthly.get(month) || 0) + 1);
    const day = new Date(`${row.date.slice(0, 10)}T00:00:00Z`).getUTCDay();
    weekday[day] += 1;
  }
  const total = dated.length;
  const months = [...monthly.entries()].sort().map(([month, count]) => ({
    month,
    decisions: count,
    per_day: Math.round((count / Math.max(1, daysInMonth(month))) * 100) / 100,
  }));
  const overallPerDay = total / Math.max(1, months.reduce((sum, item) => sum + daysInMonth(item.month), 0));
  for (const item of months) {
    item.index = overallPerDay ? Math.round((item.per_day / overallPerDay) * 1000) / 10 : null;
  }
  const weekdayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  return {
    samples: total,
    status: 'ok',
    months,
    weekdays: weekday.map((count, index) => ({
      weekday: weekdayNames[index],
      decisions: count,
      share: Math.round((count / total) * 1000) / 10,
    })),
  };
}

/**
 * A sustained shift in a daily series. The before and after windows are 14
 * days; a point qualifies when the rate moves by at least 40% and 10
 * decisions/day, and the new level holds for the next window.
 */
export function detectChangePoints(dailyCounts, { window = 14, minPct = 40, minAbs = 10 } = {}) {
  const entries = Object.entries(dailyCounts || {})
    .map(([date, count]) => ({ date, count: Number(count) || 0 }))
    .sort((a, b) => a.date.localeCompare(b.date));
  if (entries.length < window * 2 + 2) return [];
  const points = [];
  for (let index = window; index + window < entries.length; index += 1) {
    const before = entries.slice(index - window, index);
    const after = entries.slice(index, index + window);
    const beforeAvg = before.reduce((sum, item) => sum + item.count, 0) / before.length;
    const afterAvg = after.reduce((sum, item) => sum + item.count, 0) / after.length;
    const delta = afterAvg - beforeAvg;
    const pct = beforeAvg ? (delta / beforeAvg) * 100 : null;
    if (Math.abs(delta) >= minAbs && (pct == null || Math.abs(pct) >= minPct)) {
      points.push({
        date: entries[index].date,
        before_per_day: Math.round(beforeAvg * 10) / 10,
        after_per_day: Math.round(afterAvg * 10) / 10,
        change: Math.round(delta * 10) / 10,
        change_pct: pct == null ? null : Math.round(pct * 10) / 10,
      });
    }
  }
  // Keep the first point of each run of adjacent windows.
  const kept = [];
  for (const point of points) {
    const previous = kept[kept.length - 1];
    if (previous && dayIndex(point.date) - dayIndex(previous.date) < window) continue;
    kept.push(point);
  }
  return kept.slice(-5);
}

/** Kaplan-Meier-style survival at 30/60/90 days from community durations. */
export function survivalFromDurations(durations) {
  const clean = (durations || []).filter((value) => Number.isFinite(value) && value >= 0).sort((a, b) => a - b);
  if (clean.length < MIN_SAMPLE) {
    return {
      samples: clean.length,
      status: 'insufficient',
      minimum_sample: MIN_SAMPLE,
      note: 'Official files carry no application date. This needs community wait-time reports.',
      at: {},
    };
  }
  const at = {};
  for (const day of [30, 60, 90]) {
    const undecided = clean.filter((value) => value > day).length;
    at[day] = {
      undecided,
      survival: Math.round((undecided / clean.length) * 1000) / 10,
      decided_within: Math.round(((clean.length - undecided) / clean.length) * 1000) / 10,
    };
  }
  return { samples: clean.length, status: 'ok', minimum_sample: MIN_SAMPLE, at };
}

export async function buildDataScience({ root = ROOT } = {}) {
  const data = await loadMonthlyData(root);
  const seasonality = decomposeSeasonality(data.rows);
  const daily = {};
  for (const row of data.rows) {
    if (!row || row.dated === false || dayIndex(row.date) == null) continue;
    const date = row.date.slice(0, 10);
    daily[date] = (daily[date] || 0) + 1;
  }
  const community = readJson(path.join(root, 'data', 'community-wait-times.json'), { submissions: [] });
  const durations = (community.submissions || [])
    .map((submission) => {
      const applied = dayIndex(submission.applied || submission.application_date);
      const decided = dayIndex(submission.decided || submission.decision_date);
      return applied != null && decided != null && decided >= applied ? decided - applied : null;
    })
    .filter((value) => value != null);

  const payload = {
    generated_at: '',
    sources: {
      volume: 'dated rows in the official decision files',
      survival: 'community wait-time submissions (application date and decision date)',
      excluded: 'No synthetic training set ships; the published numbers use dated rows only',
    },
    seasonality,
    change_points: {
      samples: Object.keys(daily).length,
      points: detectChangePoints(daily),
    },
    survival: survivalFromDurations(durations),
  };
  const previous = readJson(OUT, null);
  const unchanged = previous && previous.generated_at &&
    JSON.stringify({ ...previous, generated_at: '' }) === JSON.stringify({ ...payload, generated_at: '' });
  payload.generated_at = unchanged ? previous.generated_at : new Date().toISOString();
  return payload;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  buildDataScience().then((payload) => {
    if (process.argv.includes('--write')) {
      writeJSONIfChanged(OUT, payload);
    }
    console.log(
      `Data science: ${payload.seasonality.samples} dated row(s), ` +
      `${payload.change_points.points.length} change point(s), ` +
      `survival ${payload.survival.status}.`
    );
  }).catch((error) => {
    console.error('Data science failed:', error);
    process.exit(1);
  });
}
