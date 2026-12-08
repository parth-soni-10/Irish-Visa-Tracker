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
  coverage: 'coverage'
};

export function summarizeFailedChecks(needs) {
  if (!needs || typeof needs !== 'object') return [];
  return Object.entries(CHECK_LABELS)
    .filter(([job]) => needs[job] && needs[job].result === 'failure')
    .map(([, label]) => label);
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
