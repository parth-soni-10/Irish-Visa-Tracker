#!/usr/bin/env node
/**
 * Cohort analysis: how many applications were decided within 30, 60 and 90 days.
 *
 * Official decision files carry a decision date but no application date, so the
 * only honest source for a per-application duration is a community wait-time
 * submission. A group is published only when it has at least MIN_SAMPLE
 * reports; below that the share is `null` with status `insufficient`, never a
 * zero that reads like "nobody was decided quickly".
 *
 *   node tools/data/cohort-analysis.mjs --write
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeJSONIfChanged } from '../build/write-json.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'data', 'cohort-analysis.json');
export const MIN_SAMPLE = 10;
export const BUCKETS = [30, 60, 90];

const readJson = (file, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
};

function dayValue(value) {
  const text = String(value || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const time = Date.parse(`${text}T00:00:00Z`);
  return Number.isFinite(time) ? Math.floor(time / 86400000) : null;
}

export function durationDays(submission) {
  const applied = dayValue(submission.applied || submission.application_date);
  const decided = dayValue(submission.decided || submission.decision_date);
  if (applied == null || decided == null) return null;
  const days = decided - applied;
  return days >= 0 && days <= 3650 ? days : null;
}

export function summarise(samples) {
  const total = samples.length;
  const result = { samples: total, status: total >= MIN_SAMPLE ? 'ok' : 'insufficient' };
  for (const bucket of BUCKETS) {
    result[`within_${bucket}`] = total >= MIN_SAMPLE
      ? Math.round((samples.filter((days) => days <= bucket).length / total) * 1000) / 10
      : null;
  }
  return result;
}

export function buildCohortAnalysis({ root = ROOT } = {}) {
  const community = readJson(path.join(root, 'data', 'community-wait-times.json'), { submissions: [] });
  const byOffice = new Map();
  for (const submission of community.submissions || []) {
    if (!submission || typeof submission !== 'object') continue;
    const days = durationDays(submission);
    if (days == null) continue;
    const office = String(submission.office || submission.embassy_slug || submission.embassy || '').trim();
    if (!office) continue;
    if (!byOffice.has(office)) byOffice.set(office, []);
    byOffice.get(office).push(days);
  }
  const all = [...byOffice.values()].flat();
  const offices = [...byOffice.keys()].sort().map((office) => ({
    office,
    ...summarise(byOffice.get(office)),
  }));
  const payload = {
    generated_at: '',
    source: 'community-wait-times',
    official_note: 'Official decision files carry no application date, so this is community data only.',
    minimum_sample: MIN_SAMPLE,
    buckets: BUCKETS,
    total_samples: all.length,
    overall: summarise(all),
    offices,
  };
  const previous = readJson(OUT, null);
  const unchanged = previous &&
    previous.generated_at &&
    JSON.stringify({ ...previous, generated_at: '' }) === JSON.stringify({ ...payload, generated_at: '' });
  payload.generated_at = unchanged ? previous.generated_at : new Date().toISOString();
  return payload;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const payload = buildCohortAnalysis();
  if (process.argv.includes('--write')) {
    writeJSONIfChanged(OUT, payload);
  }
  console.log(
    `Cohorts: ${payload.total_samples} community report(s), ` +
    `${payload.offices.length} office group(s); minimum ${MIN_SAMPLE}.`
  );
}
