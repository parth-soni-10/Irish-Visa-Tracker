#!/usr/bin/env node
/**
 * Statistical review candidates, not a validator.
 *
 * The existing invariants catch a missing row, a duplicate, a shrinking total
 * or a report date moving backwards. They cannot catch a structurally valid but
 * implausible publication. This check writes review candidates to
 * data/anomalies.json and deliberately does not reject or rewrite official
 * data. A human decides whether the office really changed.
 *
 *   node tools/qa/anomaly-check.mjs --write
 *   node tools/qa/anomaly-check.mjs --json
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { writeJSONIfChanged } from '../build/write-json.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function median(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function percentile(values, fraction) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * fraction))];
}

function datePart(value) {
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(String(value || ''));
  return match ? match[1] : '';
}

function reportCounts(office) {
  return (Array.isArray(office.archive_reports) ? office.archive_reports : [])
    .map((report) => ({
      report_date: datePart(report.report_date),
      decisions: Number(report.decisions) || 0,
    }))
    .filter((report) => report.report_date)
    .sort((a, b) => b.report_date.localeCompare(a.report_date));
}

function add(findings, office, kind, severity, message, detail = {}) {
  findings.push({
    id: `${office}:${kind}:${detail.report_date || 'current'}`,
    office,
    kind,
    severity,
    message,
    ...detail,
  });
}

export function findAnomalies({ dataDir = DATA } = {}) {
  const manifest = readJson(path.join(dataDir, 'data_manifest.json'), { offices: [] });
  const freshness = readJson(path.join(dataDir, 'freshness.json'), { offices: [] });
  const index = readJson(path.join(dataDir, 'reports', 'index.json'), { offices: {} });
  const findings = [];
  const offices = Array.isArray(manifest.offices) ? manifest.offices : [];

  for (const office of offices) {
    if (!office || !office.slug) continue;
    const slug = office.slug;
    const current = Number(office.decisions) || 0;
    const reports = reportCounts(office);
    const previous = reports.slice(1, 13).map((report) => report.decisions).filter((count) => count > 0);
    const baseline = median(previous);
    if (baseline && current > 0 && previous.length >= 2) {
      const upper = Math.max(baseline * 2.5, baseline + 250);
      const lower = Math.max(1, baseline * 0.3);
      if (current > upper) {
        add(findings, slug, 'count_jump', 'high',
          `${slug} published ${current} decisions against a recent median of ${baseline}.`,
          { observed: current, expected_median: baseline, report_date: office.report_date });
      } else if (current < lower && baseline >= 20) {
        add(findings, slug, 'count_drop', 'high',
          `${slug} published ${current} decisions against a recent median of ${baseline}.`,
          { observed: current, expected_median: baseline, report_date: office.report_date });
      }
    }

    const approved = Number(office.approved) || 0;
    const refused = Number(office.refused) || 0;
    const previousReports = reports.slice(1, 8);
    const previousMixed = previousReports.some((report) => report.decisions > 20);
    if (previousMixed && current > 20 && (approved === 0 || refused === 0)) {
      add(findings, slug, 'category_disappeared', 'high',
        `${slug} currently has ${approved} approved and ${refused} refused rows; one decision category is absent.`,
        { approved, refused, report_date: office.report_date });
    }

    const latestChecksum = (index.offices && index.offices[slug] || [])
      .find((entry) => entry.report_date === office.report_date);
    const duplicate = (index.offices && index.offices[slug] || [])
      .find((entry) => entry.report_date !== office.report_date
        && latestChecksum
        && entry.checksum === latestChecksum.checksum
        && Number(entry.decisions) === Number(latestChecksum.decisions));
    if (duplicate) {
      add(findings, slug, 'repeated_payload', 'review',
        `${slug} reused the same checksum and row count as ${duplicate.report_date} for ${office.report_date}.`,
        { report_date: office.report_date, prior_report_date: duplicate.report_date, checksum: latestChecksum.checksum });
    }

    const lag = (freshness.offices || []).find((item) => item.slug === slug)?.observation_lag;
    const history = Array.isArray(lag && lag.history) ? lag.history : [];
    const lagValues = history.map((entry) => Number(entry.lag_days)).filter(Number.isFinite);
    const latestLag = lagValues[0];
    const lagMedian = median(lagValues.slice(1));
    if (latestLag != null && lagMedian != null && latestLag > Math.max(lagMedian * 3, lagMedian + 14)) {
      add(findings, slug, 'lag_outlier', 'review',
        `${slug}'s latest observation lag ${latestLag}d is far above its recent median ${lagMedian}d.`,
        { report_date: office.report_date, latest_lag_days: latestLag, median_lag_days: lagMedian });
    }
  }

  return {
    generated_at: new Date().toISOString(),
    as_of: new Date().toISOString().slice(0, 10),
    findings,
    counts: {
      total: findings.length,
      high: findings.filter((finding) => finding.severity === 'high').length,
      review: findings.filter((finding) => finding.severity === 'review').length,
      offices: new Set(findings.map((finding) => finding.office)).size,
    },
  };
}

function main() {
  const result = findAnomalies();
  if (process.argv.includes('--write')) {
    writeJSONIfChanged(path.join(DATA, 'anomalies.json'), result);
    console.log(`Anomalies: ${result.counts.total} finding(s) -> data/anomalies.json`);
  } else {
    console.log(JSON.stringify(result, null, 2));
  }
  if (process.argv.includes('--fail-on-high') && result.counts.high) process.exitCode = 1;
}

if (path.resolve(process.argv[1] || '') === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`Anomaly check failed: ${error.stack || error.message}`);
    process.exitCode = 1;
  }
}
