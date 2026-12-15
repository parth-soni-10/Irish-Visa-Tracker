import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { decomposeSeasonality, detectChangePoints, survivalFromDurations } from '../tools/data/data-science.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('seasonality is a per-day index, not a raw monthly count', () => {
  const rows = [];
  for (let day = 1; day <= 31; day += 1) rows.push({ date: `2026-01-${String(day).padStart(2, '0')}`, dated: true });
  for (let day = 1; day <= 28; day += 1) rows.push({ date: `2026-02-${String(day).padStart(2, '0')}`, dated: true });
  const report = decomposeSeasonality(rows);
  assert.equal(report.status, 'ok');
  assert.equal(report.samples, 59);
  assert.equal(report.months.length, 2);
  assert.equal(report.months[0].per_day, 1);
  assert.equal(report.months[1].per_day, 1);
  assert.equal(report.weekdays.reduce((sum, item) => sum + item.decisions, 0), 59);
});

test('a sustained shift is reported as a change point', () => {
  const daily = {};
  const start = Date.parse('2026-01-01T00:00:00Z');
  for (let index = 0; index < 50; index += 1) {
    const date = new Date(start + index * 86400000).toISOString().slice(0, 10);
    daily[date] = index < 25 ? 5 : 50;
  }
  const points = detectChangePoints(daily);
  assert.ok(points.length >= 1);
  assert.ok(points[0].change > 10);
  assert.ok(points[0].change_pct >= 40);
});

test('survival stays insufficient below the minimum sample and complements the cohort', () => {
  assert.equal(survivalFromDurations([10, 20, 30]).status, 'insufficient');
  const durations = [];
  for (let index = 0; index < 6; index += 1) durations.push(20);
  for (let index = 0; index < 6; index += 1) durations.push(70);
  const report = survivalFromDurations(durations);
  assert.equal(report.status, 'ok');
  assert.equal(report.at[30].decided_within, 50);
  assert.equal(report.at[60].decided_within, 50);
  assert.equal(report.at[90].decided_within, 100);
});

test('the notebook is valid JSON and reads the committed artifact', () => {
  const notebook = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'notebooks', 'data-science.ipynb'), 'utf8'));
  assert.equal(notebook.nbformat, 4);
  const source = notebook.cells.map((cell) => cell.source.join('')).join('\n');
  assert.match(source, /data\/data-science\.json/);
  assert.match(source, /survival/);
  assert.match(source, /synthetic/);
});
