#!/usr/bin/env node
/**
 * Verified summaries from structured data.
 *
 * Every sentence is assembled from a manifest row, an office file or the
 * monthly aggregator, and carries the date and source it came from. There is no
 * free-text generation step, so a summary cannot introduce a number that is not
 * in `data/`.
 *
 *   node tools/data/verified-summaries.mjs --write
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeJSONIfChanged } from '../build/write-json.mjs';

import { buildMonthlyReport } from '../../functions/_lib/data/report-data.js';
import { loadMonthlyData } from '../build/monthly-pages.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'data', 'verified-summaries.json');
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

export async function buildVerifiedSummaries({ root = ROOT } = {}) {
  const dataDir = path.join(root, 'data');
  const manifest = readJson(path.join(dataDir, 'data_manifest.json'), { offices: [] });
  const offices = [];
  let totalDecisions = 0;
  let totalApproved = 0;
  let totalRefused = 0;

  for (const office of manifest.offices || []) {
    if (!office || !office.slug) continue;
    const decisions = Number(office.decisions) || 0;
    if (!decisions) continue;
    const file = readJson(path.join(dataDir, `embassy-${office.slug}.json`), {});
    const rate = decisions ? Math.round((Number(office.approved) / decisions) * 1000) / 10 : 0;
    totalDecisions += decisions;
    totalApproved += Number(office.approved) || 0;
    totalRefused += Number(office.refused) || 0;
    offices.push({
      office: office.slug,
      name: office.name || office.slug,
      report_date: office.report_date || null,
      decisions,
      approved: Number(office.approved) || 0,
      refused: Number(office.refused) || 0,
      approval_rate: rate,
      source_url: office.source_url || '',
      source_file: office.source_file || '',
      checksum: file.checksum || office.checksum || null,
      statement: `${office.name || office.slug} published ${num(decisions)} decisions dated ${office.report_date || 'unknown'}: ` +
        `${num(office.approved)} approved and ${num(office.refused)} refused (${pct(rate)} approved). ` +
        `Source: ${office.source_file || office.source_url || 'the office file'}.`,
    });
  }

  const data = await loadMonthlyData(root);
  const latestMonth = data.latestDate ? data.latestDate.slice(0, 7) : '';
  let monthly = null;
  if (latestMonth) {
    const report = buildMonthlyReport(data.rows, latestMonth, data.officeList);
    monthly = {
      month: latestMonth,
      label: monthLabel(latestMonth),
      total: report.totals.total,
      approved: report.totals.approved,
      refused: report.totals.refused,
      approval_rate: report.totals.approval_rate,
      statement: `${monthLabel(latestMonth)} has ${num(report.totals.total)} dated decisions in the published files: ` +
        `${num(report.totals.approved)} approved and ${num(report.totals.refused)} refused (${pct(report.totals.approval_rate)} approved).`,
    };
  }

  const overallRate = totalDecisions ? Math.round((totalApproved / totalDecisions) * 1000) / 10 : 0;
  const payload = {
    generated_at: '',
    source: 'data/data_manifest.json + data/embassy-*.json + the monthly aggregator',
    overall: {
      offices: offices.length,
      decisions: totalDecisions,
      approved: totalApproved,
      refused: totalRefused,
      approval_rate: overallRate,
      statement: `The latest files from ${offices.length} offices contain ${num(totalDecisions)} decisions: ` +
        `${num(totalApproved)} approved and ${num(totalRefused)} refused (${pct(overallRate)} approved).`,
    },
    offices,
    monthly,
    disclaimer: 'Each statement is a restatement of the cited file. It is not a prediction and not legal advice.',
  };
  const previous = readJson(OUT, null);
  const unchanged = previous && previous.generated_at &&
    JSON.stringify({ ...previous, generated_at: '' }) === JSON.stringify({ ...payload, generated_at: '' });
  payload.generated_at = unchanged ? previous.generated_at : new Date().toISOString();
  return payload;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  buildVerifiedSummaries()
    .then((payload) => {
      if (process.argv.includes('--write')) {
        writeJSONIfChanged(OUT, payload);
      }
      console.log(`Verified summaries: ${payload.offices.length} office(s), ${payload.overall.decisions} decision(s).`);
    })
    .catch((error) => {
      console.error('Verified summaries failed:', error);
      process.exit(1);
    });
}
