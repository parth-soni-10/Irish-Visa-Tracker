#!/usr/bin/env node
/**
 * Turn the monitor's GitHub Actions `needs` JSON into one stable label list.
 *
 * The monitor workflow passes `toJSON(needs)` so this stays a pure function
 * instead of embedding the failure expression in shell. Only a failed job
 * contributes to the alert; skipped jobs (for example coverage on a non-Monday)
 * do not.
 */
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

export const CHECK_LABELS = {
  uptime: 'uptime/freshness/1G',
  'contract-digest': 'source contract digest',
  coverage: 'coverage',
  // A dropped Search Console day is the alert Parth asked for; if it is not in
  // this map, the monitor issue names every other check and silently omits it.
  'search-console': 'Search Console read',
  // A stalled data publish: the label alone would not tell Parth which pull
  // request or which day, so the job's own detail line travels with it.
  'data-publish': 'official data publish'
};

/** Keep the issue body one readable line per failed check. */
const DETAIL_LIMIT = 300;

/**
 * A failed job's own plain detail, when it publishes one as a job output.
 * `needs` carries `outputs` for a failed job, so the data-publish check can
 * name the pull request number or the missing date in the issue.
 */
export function checkDetail(needs, job) {
  const detail = needs && needs[job] && needs[job].outputs && needs[job].outputs.detail;
  return String(detail || '').replace(/\s+/g, ' ').trim().slice(0, DETAIL_LIMIT);
}

export function summarizeFailedChecks(needs) {
  if (!needs || typeof needs !== 'object') return [];
  return Object.entries(CHECK_LABELS)
    .filter(([job]) => needs[job] && needs[job].result === 'failure')
    .map(([job, label]) => {
      const detail = checkDetail(needs, job);
      return detail ? `${label}: ${detail}` : label;
    });
}

export function formatFailedChecks(checks) {
  return (Array.isArray(checks) ? checks : []).join(', ');
}

function main() {
  let needs = {};
  try {
    needs = JSON.parse(process.env.NEEDS_JSON || '{}');
  } catch {
    needs = {};
  }
  const value = formatFailedChecks(summarizeFailedChecks(needs));
  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `checks=${value}\n`);
  } else {
    process.stdout.write(`${value}\n`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
