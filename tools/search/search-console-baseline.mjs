#!/usr/bin/env node
/**
 * Validate and diff the saved Search Console baseline.
 *
 * This helper does not call Search Console and does not run in CI. Pull the
 * same 28-day window from Search Console, save the new rows in the same shape,
 * then compare the two files.
 *
 *   node tools/search/search-console-baseline.mjs --validate
 *   node tools/search/search-console-baseline.mjs --end 2027-01-17
 *   node tools/search/search-console-baseline.mjs --compare new-baseline.json
 *   node tools/search/search-console-baseline.mjs --compare new-baseline.json --json
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const DEFAULT_BASELINE_FILE = 'data/search-console-baseline-2026-12-26.json';
export const WINDOW_DAYS = 28;

const ROW_KEYS = {
  devices: ['device', 'clicks', 'impressions', 'ctr', 'position'],
  countries: ['country', 'clicks', 'impressions', 'ctr', 'position'],
  queries: ['query', 'clicks', 'impressions', 'ctr', 'position'],
  pages: ['page', 'clicks', 'impressions', 'ctr', 'position'],
};

function isDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export function windowForEnd(endDate) {
  if (!isDate(endDate)) throw new Error(`end date must be YYYY-MM-DD: ${endDate}`);
  const end = Date.parse(`${endDate}T00:00:00Z`);
  const start = new Date(end - (WINDOW_DAYS - 1) * 86400000).toISOString().slice(0, 10);
  return { start, end: endDate, days: WINDOW_DAYS };
}

function validateRow(row, label, keyField) {
  const errors = [];
  if (!row || typeof row !== 'object') return [`${label} is not an object`];
  if (typeof row[keyField] !== 'string' || !row[keyField].trim()) errors.push(`${label}.${keyField} is missing`);
  for (const field of ['clicks', 'impressions']) {
    if (!Number.isFinite(row[field]) || row[field] < 0) errors.push(`${label}.${field} is not a non-negative number`);
  }
  if (!Number.isFinite(row.ctr) || row.ctr < 0 || row.ctr > 1) errors.push(`${label}.ctr is not a ratio from 0 to 1`);
  if (!Number.isFinite(row.position) || row.position < 0) errors.push(`${label}.position is not a number`);
  return errors;
}

export function baselineErrors(record) {
  const errors = [];
  if (!record || typeof record !== 'object') return ['baseline is not an object'];
  if (record.schema_version !== 1) errors.push('schema_version must be 1');
  if (typeof record.property !== 'string' || !record.property) errors.push('property is missing');
  if (!record.window || !isDate(record.window.start) || !isDate(record.window.end)) {
    errors.push('window.start and window.end must be YYYY-MM-DD');
  } else {
    if (record.window.days !== WINDOW_DAYS) errors.push(`window.days must be ${WINDOW_DAYS}`);
    const expected = windowForEnd(record.window.end);
    if (expected.start !== record.window.start) errors.push(`window.start must be ${expected.start}`);
  }
  if (!record.totals || typeof record.totals !== 'object') {
    errors.push('totals is missing');
  } else {
    for (const field of ['clicks', 'impressions']) {
      if (!Number.isFinite(record.totals[field]) || record.totals[field] < 0) errors.push(`totals.${field} is invalid`);
    }
    if (!Number.isFinite(record.totals.ctr) || record.totals.ctr < 0 || record.totals.ctr > 1) errors.push('totals.ctr is invalid');
    if (!Number.isFinite(record.totals.position) || record.totals.position < 0) errors.push('totals.position is invalid');
  }
  for (const [group, fields] of Object.entries(ROW_KEYS)) {
    const rows = record[group];
    if (!Array.isArray(rows) || !rows.length) {
      errors.push(`${group} must be a non-empty array`);
      continue;
    }
    rows.forEach((row, index) => {
      for (const field of fields) {
        if (!(field in (row || {}))) errors.push(`${group}[${index}].${field} is missing`);
      }
      errors.push(...validateRow(row, `${group}[${index}]`, fields[0]));
    });
  }
  const context = record.context_windows;
  if (!context || !context.last_3_months || !context.last_16_months) {
    errors.push('context_windows.last_3_months and context_windows.last_16_months are required');
  } else {
    for (const name of ['last_3_months', 'last_16_months']) {
      const entry = context[name];
      if (!entry.window && (!isDate(entry.start) || !isDate(entry.end))) errors.push(`${name} window dates are missing`);
      if (!entry.totals || !Number.isFinite(entry.totals.clicks) || !Number.isFinite(entry.totals.impressions)) {
        errors.push(`${name}.totals is invalid`);
      }
      for (const group of ['top_queries', 'top_pages']) {
        if (!Array.isArray(entry[group]) || !entry[group].length) errors.push(`${name}.${group} must be a non-empty array`);
      }
    }
  }
  if (!Array.isArray(record.query_pages) || !record.query_pages.length) {
    errors.push('query_pages must be a non-empty array');
  }
  if (!record.supporting_studies || !record.supporting_studies.nigeria_2026_11_29_to_2026_12_26
    || !record.supporting_studies.desktop_2026_11_29_to_2026_12_26
    || !record.supporting_studies.new_delhi_2026_11_29_to_2026_12_26_and_2026_09_26_to_2026_12_26) {
    errors.push('supporting_studies must hold the merged Nigeria, desktop and New Delhi studies');
  }
  return errors;
}

export function validateBaseline(record) {
  const errors = baselineErrors(record);
  if (errors.length) throw new Error(`Search Console baseline shape is invalid:\n- ${errors.join('\n- ')}`);
  return true;
}

const pctChange = (before, after) => (before ? (after - before) / before : null);
const round = (value, digits = 4) => (Number.isFinite(value) ? Number(value.toFixed(digits)) : value);

function diffTotals(before, after) {
  const out = {};
  for (const field of ['clicks', 'impressions', 'ctr', 'position']) {
    const b = before[field];
    const a = after[field];
    out[field] = { baseline: b, next: a, delta: round(a - b), pct_change: round(pctChange(b, a)) };
  }
  return out;
}

function diffRows(before, after, keyField) {
  const old = new Map(before.map((row) => [row[keyField], row]));
  const next = new Map(after.map((row) => [row[keyField], row]));
  const keys = new Set([...old.keys(), ...next.keys()]);
  return [...keys].map((key) => ({
    key,
    baseline: old.get(key) || null,
    next: next.get(key) || null,
    clicks_delta: (next.get(key)?.clicks || 0) - (old.get(key)?.clicks || 0),
    impressions_delta: (next.get(key)?.impressions || 0) - (old.get(key)?.impressions || 0),
  })).sort((a, b) => Math.abs(b.impressions_delta) - Math.abs(a.impressions_delta) || Math.abs(b.clicks_delta) - Math.abs(a.clicks_delta));
}

export function diffBaseline(baseline, next) {
  validateBaseline(baseline);
  if (!next || typeof next !== 'object') throw new Error('next baseline is not an object');
  if (!next.window || !next.totals) throw new Error('next baseline must have window and totals');
  const out = {
    baseline_window: baseline.window,
    next_window: next.window,
    totals: diffTotals(baseline.totals, next.totals),
    devices: diffRows(baseline.devices, Array.isArray(next.devices) ? next.devices : [], 'device'),
    queries: diffRows(baseline.queries, Array.isArray(next.queries) ? next.queries : [], 'query'),
    pages: diffRows(baseline.pages, Array.isArray(next.pages) ? next.pages : [], 'page'),
  };
  return out;
}

function printDiff(diff) {
  const { totals } = diff;
  console.log(`Baseline: ${diff.baseline_window.start} to ${diff.baseline_window.end}`);
  console.log(`Next:     ${diff.next_window.start} to ${diff.next_window.end}`);
  console.log('');
  console.log('Totals');
  for (const field of ['clicks', 'impressions', 'ctr', 'position']) {
    const row = totals[field];
    const pct = row.pct_change === null ? 'n/a' : `${(row.pct_change * 100).toFixed(1)}%`;
    console.log(`  ${field.padEnd(12)} ${String(row.baseline).padStart(12)} -> ${String(row.next).padStart(12)}  delta ${String(row.delta).padStart(10)}  (${pct})`);
  }
  const printRows = (title, rows, keyField) => {
    console.log(`\n${title} (largest impression changes)`);
    for (const row of rows.slice(0, 10)) {
      const key = row.key;
      const b = row.baseline ? `${row.baseline.clicks}/${row.baseline.impressions}` : '-';
      const n = row.next ? `${row.next.clicks}/${row.next.impressions}` : '-';
      console.log(`  ${key}  clicks/impressions ${b} -> ${n}  (${row.clicks_delta >= 0 ? '+' : ''}${row.clicks_delta} clicks, ${row.impressions_delta >= 0 ? '+' : ''}${row.impressions_delta} impressions)`);
    }
  };
  printRows('Devices', diff.devices, 'device');
  printRows('Queries', diff.queries, 'query');
  printRows('Pages', diff.pages, 'page');
}

function main() {
  const args = process.argv.slice(2);
  const valueAfter = (flag) => {
    const i = args.indexOf(flag);
    return i >= 0 ? args[i + 1] : '';
  };
  const file = path.resolve(valueAfter('--file') || DEFAULT_BASELINE_FILE);
  const baseline = JSON.parse(fs.readFileSync(file, 'utf8'));
  validateBaseline(baseline);

  const end = valueAfter('--end');
  if (end) {
    const window = windowForEnd(end);
    console.log(JSON.stringify({ review_pull_window: window, baseline_file: file }, null, 2));
    return;
  }

  const compareFile = valueAfter('--compare');
  if (compareFile) {
    const next = JSON.parse(fs.readFileSync(path.resolve(compareFile), 'utf8'));
    const diff = diffBaseline(baseline, next);
    if (args.includes('--json')) console.log(JSON.stringify(diff, null, 2));
    else printDiff(diff);
    return;
  }

  console.log(`Baseline shape OK: ${file}`);
  console.log(`Window: ${baseline.window.start} to ${baseline.window.end} (${baseline.window.days} days)`);
  console.log(`Totals: ${baseline.totals.clicks} clicks, ${baseline.totals.impressions} impressions, ${(baseline.totals.ctr * 100).toFixed(2)}% CTR, position ${baseline.totals.position.toFixed(2)}`);
  console.log(`Rows: ${baseline.countries.length} countries, ${baseline.devices.length} devices, ${baseline.queries.length} queries, ${baseline.pages.length} pages, ${baseline.query_pages.length} query/page rows`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
