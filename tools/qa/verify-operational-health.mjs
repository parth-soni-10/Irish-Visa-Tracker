#!/usr/bin/env node
/**
 * Daily guard: a source whose latest ingest succeeded must not be shown with
 * an operational source problem.
 *
 * The scrape records one `embassy-ingest:<slug>` attempt per office in
 * `data/ingest-attempts.json` (outcome `success` when the office page and file
 * were read). `data/freshness.json` derives `operational_status` from that read
 * time. This guard fails the daily Source health workflow when those two
 * disagree, so the "readable source shown as down" bug cannot return quietly.
 *
 *   node tools/qa/verify-operational-health.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');

function readJSON(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/** Offices whose latest ingest succeeded but freshness shows an operational problem. */
export function operationalProblems(freshness, attempts) {
  const problems = [];
  const latestOffices = attempts && attempts.offices && typeof attempts.offices === 'object'
    ? attempts.offices
    : {};
  for (const office of freshness && Array.isArray(freshness.offices) ? freshness.offices : []) {
    if (!office || !office.slug) continue;
    const attempt = latestOffices[`embassy-ingest:${office.slug}`];
    if (!attempt || String(attempt.outcome || '').toLowerCase() !== 'success') continue;
    if (office.operational_status !== 'healthy') {
      problems.push(
        `${office.slug}: latest embassy-ingest success at ${attempt.attempted_at} ` +
          `but freshness shows operational_status ${office.operational_status} ` +
          `(${office.operational_status_label})`,
      );
    }
  }
  return problems;
}

export function verifyOperationalHealth({ dataDir = DATA } = {}) {
  const freshness = readJSON(path.join(dataDir, 'freshness.json'));
  const attempts = readJSON(path.join(dataDir, 'ingest-attempts.json'));
  const problems = operationalProblems(freshness, attempts);
  const lines = [];
  const latestOffices = attempts && attempts.offices && typeof attempts.offices === 'object'
    ? attempts.offices
    : {};
  for (const office of freshness && Array.isArray(freshness.offices) ? freshness.offices : []) {
    const attempt = latestOffices[`embassy-ingest:${office.slug}`];
    const ingest = attempt
      ? `${attempt.outcome} at ${attempt.attempted_at}`
      : 'no ingest record';
    lines.push(
      `${String(office.slug).padEnd(11)} ingest ${ingest}; ` +
        `last_read_at ${office.last_read_at || 'not recorded'}; ` +
        `operational_status ${office.operational_status} (${office.operational_status_label})`,
    );
  }
  return { problems, lines, offices: Array.isArray(freshness && freshness.offices) ? freshness.offices.length : 0 };
}

function main() {
  let result;
  try {
    result = verifyOperationalHealth();
  } catch (error) {
    console.error(`Operational health guard could not read its data: ${error.message}`);
    process.exitCode = 1;
    return;
  }
  for (const line of result.lines) console.log(line);
  if (result.problems.length) {
    for (const problem of result.problems) console.error(`Operational health failed: ${problem}`);
    console.error(`Operational health guard: ${result.problems.length} problem(s) across ${result.offices} offices.`);
    process.exitCode = 1;
    return;
  }
  console.log(`Operational health guard passed for ${result.offices} offices.`);
}

const isEntrypoint = process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isEntrypoint) main();
