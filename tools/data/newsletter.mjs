#!/usr/bin/env node
/**
 * Monthly newsletter issue.
 *
 * A plain-Markdown issue assembled from the product report and the community
 * update. The tracker has no mailing list, so this is a publishable draft, not
 * an email send. It carries no subscriber data and no tracking pixel.
 *
 *   node tools/data/newsletter.mjs --write [--month YYYY-MM]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildProductReport } from './product-report.mjs';
import { buildCommunityUpdate } from '../ops/community-update.mjs';
import { SITE_ORIGIN } from '../build/site-config.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const num = (value) => Number(value || 0).toLocaleString('en-IE');

export async function buildNewsletter({ root = ROOT, month } = {}) {
  const report = await buildProductReport({ root, month });
  const community = await buildCommunityUpdate({ root, month: report.month });
  const lines = [];
  lines.push(`# Irish Visa Decision Tracker — ${report.month}`);
  lines.push('');
  lines.push(`**Subject:** ${num(report.totals.total)} decisions published in ${report.month}`);
  lines.push('');
  lines.push(`The latest official files are in. This issue covers what the offices published, what changed on the tracker, and how the community data is used.`);
  lines.push('');
  lines.push('## The month in numbers');
  lines.push('');
  lines.push(`- **${num(report.totals.total)}** dated decisions.`);
  lines.push(`- **${num(report.totals.approved)}** approved and **${num(report.totals.refused)}** refused.`);
  lines.push(`- **${report.totals.approval_rate}%** approval share across the dated rows.`);
  lines.push('');
  lines.push('These are published decisions, not an individual prediction. A missing row is a gap, not a refusal.');
  lines.push('');
  lines.push('## What changed');
  lines.push('');
  lines.push('The office pages now separate the report date, the official data-through date and a tracker observation. The status page shows publication lag and the product funnel without a persistent visitor identifier. The correction ledger records every manual data change with a signature.');
  lines.push('');
  lines.push('## Community');
  lines.push('');
  lines.push(community.markdown.split('\n').filter((line) => /Community|Corrections|minimum|reports/.test(line)).slice(0, 6).join('\n'));
  lines.push('');
  lines.push('## How to help');
  lines.push('');
  lines.push('- Share a finished application through the community form. No name, number or email is published.');
  lines.push('- Report a wrong or missing row through the correction form with the office and report date.');
  lines.push('- Cite the data page when you use a figure.');
  lines.push('');
  lines.push(`Read the full report: ${SITE_ORIGIN}/data-study`);
  lines.push('');
  lines.push('Independent and unofficial. Not immigration advice. You are reading this because you asked for tracker updates; there is no tracking pixel in this issue.');
  lines.push('');
  return { month: report.month, markdown: lines.join('\n'), totals: report.totals };
}

export async function writeNewsletter({ root = ROOT, month, outDir } = {}) {
  const issue = await buildNewsletter({ root, month });
  const dir = outDir || path.join(root, 'docs', 'newsletter');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${issue.month}.md`);
  fs.writeFileSync(file, issue.markdown);
  return { ...issue, file };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const flag = process.argv.indexOf('--month');
  writeNewsletter({ month: flag >= 0 ? process.argv[flag + 1] : undefined })
    .then((issue) => console.log(`Newsletter: ${issue.month} -> ${path.relative(ROOT, issue.file)}`))
    .catch((error) => {
      console.error('Newsletter failed:', error);
      process.exit(1);
    });
}
