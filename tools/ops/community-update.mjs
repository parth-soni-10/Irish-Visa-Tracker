#!/usr/bin/env node
/**
 * Monthly community update.
 *
 * A short public note for the community: what was published, what changed, how
 * many corrections and community reports arrived. It is assembled from the same
 * committed data as the product report, so it cannot claim a number the files
 * do not contain.
 *
 *   node tools/ops/community-update.mjs --write [--month YYYY-MM]
 */

import fs from 'node:fs';
import path from 'node:path';
import { writeFileIfChanged } from '../build/write-json.mjs';
import { fileURLToPath } from 'node:url';

import { buildProductReport } from '../data/product-report.mjs';
import { buildCohortAnalysis } from '../data/cohort-analysis.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const readJson = (file, fallback) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
};

export async function buildCommunityUpdate({ root = ROOT, month } = {}) {
  const report = await buildProductReport({ root, month });
  const manifest = readJson(path.join(root, 'data', 'data_manifest.json'), { offices: [] });
  const corrections = readJson(path.join(root, 'data', 'manual-corrections.json'), { corrections: [] });
  const community = readJson(path.join(root, 'data', 'community-wait-times.json'), { submissions: [] });
  const cohorts = buildCohortAnalysis({ root });

  const offices = (manifest.offices || []).filter((office) => Number(office.decisions) > 0);
  const lines = [];
  lines.push(`# Community update — ${report.month}`);
  lines.push('');
  lines.push('An independent, unofficial record of the decision files the six Irish visa offices publish.');
  lines.push('');
  lines.push('## What was published');
  lines.push('');
  lines.push(`- **${report.totals.total.toLocaleString('en-IE')}** dated decisions in the month.`);
  lines.push(`- **${offices.length}** offices with a current file.`);
  for (const office of offices) {
    lines.push(`  - ${office.name}: ${Number(office.decisions).toLocaleString('en-IE')} decisions, file dated ${office.report_date || 'unknown'}.`);
  }
  lines.push('');
  lines.push('## Community and corrections');
  lines.push('');
  lines.push(`- Community wait-time reports on file: **${(community.submissions || []).length}**.`);
  lines.push(`- Groups above the ${cohorts.minimum_sample}-report minimum: **${cohorts.offices.filter((office) => office.status === 'ok').length}**.`);
  lines.push('  A group below the minimum is shown as insufficient data, never as zero.');
  lines.push(`- Corrections recorded: **${(corrections.corrections || []).length}**.`);
  lines.push('');
  lines.push('## What changed on the site');
  lines.push('');
  lines.push('- The office pages state the report date, official data-through date and tracker observation separately.');
  lines.push('- The status page shows the publication lag and the product funnel without a persistent visitor identifier.');
  lines.push('- The correction ledger records every manual data change with a signature.');
  lines.push('');
  lines.push('## How to contribute');
  lines.push('');
  lines.push('- A finished application: share the dates on the community form. No number, name or email is published.');
  lines.push('- A wrong or missing row: use the structured correction form with the office and report date.');
  lines.push('- A source we should check: the office page and the source contract are listed on `/status`.');
  lines.push('');
  lines.push('The tracker is not immigration advice and cannot change a decision.');
  lines.push('');
  return { month: report.month, markdown: lines.join('\n'), totals: report.totals };
}

export async function writeCommunityUpdate({ root = ROOT, month, outDir } = {}) {
  const update = await buildCommunityUpdate({ root, month });
  const dir = outDir || path.join(root, 'docs', 'community');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${update.month}.md`);
  writeFileIfChanged(file, update.markdown);
  return { ...update, file };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const flag = process.argv.indexOf('--month');
  writeCommunityUpdate({ month: flag >= 0 ? process.argv[flag + 1] : undefined })
    .then((update) => {
      console.log(`Community update: ${update.month} -> ${path.relative(ROOT, update.file)}`);
    })
    .catch((error) => {
      console.error('Community update failed:', error);
      process.exit(1);
    });
}
