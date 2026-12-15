#!/usr/bin/env node
/**
 * Monthly product report.
 *
 * A single Markdown snapshot of what the tracker published in a month: official
 * rows, coverage per office, the community sample, corrections, search index
 * size and the site inventory. It is generated only from committed data, so the
 * report can be rebuilt from the repository and contains no analytics or
 * visitor data.
 *
 *   node tools/data/product-report.mjs --write [--month YYYY-MM]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildMonthlyReport } from '../../functions/_lib/data/report-data.js';
import { loadMonthlyData } from '../build/monthly-pages.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT_DIR = path.join(ROOT, 'docs', 'reports');
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];

const readJson = (file, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
};
const num = (value) => Number(value || 0).toLocaleString('en-IE');
const pct = (value) => `${Number(value || 0).toFixed(1)}%`;

function monthLabel(month) {
  const [year, index] = String(month).split('-');
  return MONTHS[Number(index) - 1] ? `${MONTHS[Number(index) - 1]} ${year}` : month;
}

function countSitemapUrls(root) {
  try {
    const xml = fs.readFileSync(path.join(root, 'sitemap.xml'), 'utf8');
    return (xml.match(/<loc>/g) || []).length;
  } catch {
    return 0;
  }
}

function countHtmlPages(root) {
  const dist = path.join(root, '.pages-dist');
  const dir = fs.existsSync(dist) ? dist : root;
  try {
    return fs.readdirSync(dir).filter((name) => name.endsWith('.html')).length;
  } catch {
    return 0;
  }
}

export async function buildProductReport({ root = ROOT, month } = {}) {
  const dataDir = path.join(root, 'data');
  const manifest = readJson(path.join(dataDir, 'data_manifest.json'), { offices: [] });
  const freshness = readJson(path.join(dataDir, 'freshness.json'), { offices: [] });
  const index = readJson(path.join(dataDir, 'search_index.json'), { rows: [] });
  const shardManifest = readJson(path.join(dataDir, 'search_index', 'manifest.json'), { offices: [] });
  const community = readJson(path.join(dataDir, 'community-wait-times.json'), { submissions: [] });
  const corrections = readJson(path.join(dataDir, 'manual-corrections.json'), { corrections: [] });

  const data = await loadMonthlyData(root);
  const targetMonth = month || (data.latestDate ? data.latestDate.slice(0, 7) : '');
  if (!targetMonth) throw new Error('No dated decisions to report');
  const report = buildMonthlyReport(data.rows, targetMonth, data.officeList);
  const freshBySlug = new Map((freshness.offices || []).map((office) => [office.slug, office]));

  const lines = [];
  lines.push(`# Product report — ${monthLabel(targetMonth)}`);
  lines.push('');
  lines.push('Generated from the committed data on this branch. No analytics,');
  lines.push('session data or individual submission appears in this report.');
  lines.push('');
  lines.push('## Decisions published');
  lines.push('');
  lines.push('| Metric | Value |');
  lines.push('| --- | --- |');
  lines.push(`| Dated decisions | ${num(report.totals.total)} |`);
  lines.push(`| Approved | ${num(report.totals.approved)} |`);
  lines.push(`| Refused | ${num(report.totals.refused)} |`);
  lines.push(`| Approval rate | ${pct(report.totals.approval_rate)} |`);
  lines.push(`| Offices with a row | ${report.offices ? report.offices.length : 0} |`);
  lines.push('');

  lines.push('## Coverage at the end of the month');
  lines.push('');
  lines.push('| Office | Latest report | Decisions in file | Status |');
  lines.push('| --- | --- | --- | --- |');
  for (const office of manifest.offices || []) {
    const fresh = freshBySlug.get(office.slug) || {};
    lines.push(
      `| ${office.name || office.slug} | ${office.report_date || fresh.report_date || '—'} | ` +
      `${num(office.decisions)} | ${fresh.status_label || fresh.status || office.status || '—'} |`
    );
  }
  lines.push('');

  lines.push('## Community and corrections');
  lines.push('');
  lines.push(`- Community wait-time submissions on file: **${num((community.submissions || []).length)}**.`);
  lines.push(`- Manual corrections recorded: **${num((corrections.corrections || []).length)}**.`);
  lines.push('');

  lines.push('## Site');
  lines.push('');
  lines.push(`- Search index rows: **${num((index.rows || []).length)}** across ${num((index.offices || []).length)} offices.`);
  lines.push(`- Index shards: **${num((shardManifest.offices || []).length)}**.`);
  lines.push(`- Sitemap URLs: **${num(countSitemapUrls(root))}**.`);
  lines.push(`- HTML pages in the current tree: **${num(countHtmlPages(root))}**.`);
  lines.push('');
  lines.push('## What to watch next month');
  lines.push('');
  lines.push('- Any office with a missing or overdue official file.');
  lines.push('- A count change that the anomaly check flags.');
  lines.push('- A community group that falls below the minimum sample.');
  lines.push('');
  return { month: targetMonth, markdown: lines.join('\n'), totals: report.totals };
}

export async function writeProductReport({ root = ROOT, month, outDir } = {}) {
  const report = await buildProductReport({ root, month });
  const target = outDir || path.join(root, 'docs', 'reports');
  fs.mkdirSync(target, { recursive: true });
  const file = path.join(target, `product-${report.month}.md`);
  fs.writeFileSync(file, report.markdown);
  return { ...report, file };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const flag = process.argv.indexOf('--month');
  const month = flag >= 0 ? process.argv[flag + 1] : undefined;
  writeProductReport({ month })
    .then((report) => {
      console.log(`Product report: ${report.month}, ${num(report.totals.total)} dated decisions -> ${path.relative(ROOT, report.file)}`);
    })
    .catch((error) => {
      console.error('Product report failed:', error);
      process.exit(1);
    });
}
