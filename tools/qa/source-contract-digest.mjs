#!/usr/bin/env node
/**
 * Weekly source-contract digest.
 *
 * The daily probe already fails on a structural change. This reads the last
 * recorded status and prints a short review for the weekly monitor: outcome,
 * blocked sources, archive fallbacks and content-only changes.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const file = path.join(ROOT, 'data', 'source-contract-status.json');
let status = {};
try {
  status = JSON.parse(fs.readFileSync(file, 'utf8'));
} catch {
  console.log('No source-contract status file is committed yet.');
  process.exit(0);
}

const list = (value) => (Array.isArray(value) && value.length ? value : ['none']);
const lines = [
  '## Weekly source-contract digest',
  '',
  `- Outcome: ${status.outcome || 'unknown'}`,
  `- Attempted: ${status.attempted_at || 'not recorded'}`,
  `- Offices probed: ${status.offices || 'not recorded'}`,
  `- Baseline accepted: ${status.baseline_accepted === true ? 'yes' : 'no'}`,
  '',
  '### Violations',
  ...list(status.violations).map((item) => `- ${item}`),
  '',
  '### Blocked sources',
  ...list(status.blocked).map((item) => `- ${item}`),
  '',
  '### Archive or browser fallbacks',
  ...list(status.source_fallbacks).map((item) => `- ${item}`),
  '',
  '### Content-only changes',
  ...list(status.content_changes).map((item) => `- ${item}`),
  '',
];

const text = lines.join('\n');
console.log(text);
if (process.env.GITHUB_STEP_SUMMARY) {
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
}
