#!/usr/bin/env node
/**
 * Baseline guard for the /data-study "Dates and provenance" region.
 *
 * The saved baseline pins the text and timestamps of the Last attempt summary
 * and the six office rows in the page footer. A generated data update can move
 * those timestamps without touching page code; when it does, the baseline is
 * stale and this check fails instead of silently accepting the new value.
 * The daily data pipeline refreshes it with --write in the same commit as the
 * new data, while a data change made without that refresh still fails loudly.
 * Refresh it deliberately with --write after checking new data.
 *
 *   node tools/qa/check-design-study-baseline.mjs
 *   node tools/qa/check-design-study-baseline.mjs --write
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkedStamp } from '../data/freshness.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const BASELINE_FILE = 'ui-check-shots/data-study-baseline.json';
export const PAGE_FILE = 'data-study.html';
export const FRESHNESS_FILE = 'data/freshness.json';
const ROUTE = '/data-study';

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function attr(attrs, name) {
  const m = new RegExp(`\\b${name}="([^"]*)"`).exec(attrs || '');
  return m ? m[1] : '';
}

function fingerprintRegion(summary, rows) {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify({ summary, rows }))
    .digest('hex')
    .slice(0, 16);
}

/** Extract the Last attempt summary and six office rows from /data-study HTML. */
export function extractAttemptRegion(html) {
  const problems = [];
  const footerMatch = /<section\b[^>]*data-freshness-footer[^>]*>([\s\S]*?)<\/section>/.exec(String(html || ''));
  if (!footerMatch) {
    return { summary: null, rows: [], fingerprint: '', problems: ['freshness footer section is missing'] };
  }
  const footer = footerMatch[1];
  let summary = null;
  const summaryMatch = /<p\b[^>]*>([\s\S]*?)<\/p>/.exec(footer);
  const summaryLine = /<strong>Last attempt:<\/strong>\s*<time\b([^>]*)>([^<]*)<\/time>/.exec(summaryMatch?.[1] || '');
  if (!summaryLine) {
    problems.push('Last attempt summary line is missing');
  } else {
    const datetime = attr(summaryLine[1], 'datetime');
    const label = summaryLine[2].trim();
    if (!datetime) problems.push('Last attempt summary has no datetime attribute');
    if (!label) problems.push('Last attempt summary has no label');
    summary = { datetime, label };
  }
  const rows = [];
  const rowRe = /<tr\b[^>]*data-freshness-slug="([^"]+)"[^>]*data-freshness-view="footer"[^>]*>([\s\S]*?)<\/tr>/g;
  const cellRe = /<td\b[^>]*data-label="Last attempt"[^>]*>\s*<time\b([^>]*)>([^<]*)<\/time>\s*<\/td>/;
  let match;
  while ((match = rowRe.exec(footer))) {
    const slug = match[1];
    const cell = cellRe.exec(match[2]);
    if (!cell) {
      problems.push(`${slug}: Last attempt cell is missing`);
      continue;
    }
    const datetime = attr(cell[1], 'datetime');
    const label = cell[2].trim();
    if (!datetime) problems.push(`${slug}: Last attempt cell has no datetime attribute`);
    if (!label) problems.push(`${slug}: Last attempt cell has no label`);
    rows.push({ slug, datetime, label });
  }
  const slugs = rows.map((row) => row.slug);
  const duplicates = slugs.filter((slug, index) => slugs.indexOf(slug) !== index);
  if (duplicates.length) problems.push(`duplicate office rows: ${[...new Set(duplicates)].join(', ')}`);
  if (rows.length !== 6) problems.push(`expected 6 office Last attempt rows, found ${rows.length}`);
  if (summary && rows.length) {
    const latest = rows.map((row) => row.datetime).filter(Boolean).sort().at(-1) || '';
    if (summary.datetime !== latest) {
      problems.push(`summary Last attempt ${summary.datetime || 'missing'} is not the latest row attempt ${latest || 'missing'}`);
    }
    const expectedSummaryLabel = checkedStamp(summary.datetime);
    if (summary.label !== expectedSummaryLabel) {
      problems.push(`summary Last attempt label ${summary.label || 'missing'} does not format ${summary.datetime || 'missing'} as ${expectedSummaryLabel || 'missing'}`);
    }
  }
  return {
    summary,
    rows,
    fingerprint: fingerprintRegion(summary, rows),
    problems,
  };
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/** Check the page region against the freshness data and the saved baseline. */
export function checkDesignStudyBaseline({ root = ROOT, html, freshness, baseline, baselineFile } = {}) {
  const errors = [];
  const pagePath = path.join(root, PAGE_FILE);
  const freshnessPath = path.join(root, FRESHNESS_FILE);
  const savedPath = baselineFile ? path.resolve(root, baselineFile) : path.join(root, BASELINE_FILE);
  const pageHtml = html !== undefined ? html : (fs.existsSync(pagePath) ? fs.readFileSync(pagePath, 'utf8') : '');
  const fresh = freshness !== undefined ? freshness : readJson(freshnessPath);
  const saved = baseline !== undefined ? baseline : readJson(savedPath);
  const current = extractAttemptRegion(pageHtml);
  for (const problem of current.problems) errors.push(`region: ${problem}`);
  if (!fresh || !Array.isArray(fresh.offices)) {
    errors.push('data/freshness.json is missing or has no offices array');
  } else {
    if (!current.summary) {
      errors.push('freshness data cannot be matched because the Last attempt summary is missing');
    } else {
      const attempts = fresh.offices.map((office) => office.last_attempt_at).filter(Boolean).sort();
      const latestAttempt = attempts.at(-1) || '';
      if (current.summary.datetime !== latestAttempt) {
        errors.push(`freshness: summary Last attempt ${current.summary.datetime} does not match newest last_attempt_at ${latestAttempt}`);
      }
      const expectedLabel = checkedStamp(latestAttempt);
      if (current.summary.label !== expectedLabel) {
        errors.push(`freshness: summary Last attempt label ${current.summary.label} does not match ${expectedLabel}`);
      }
    }
    const bySlug = new Map(fresh.offices.map((office) => [office.slug, office]));
    for (const office of fresh.offices) {
      const row = current.rows.find((candidate) => candidate.slug === office.slug);
      if (!row) {
        errors.push(`freshness: ${office.slug} row is missing from the Last attempt table`);
        continue;
      }
      if (row.datetime !== office.last_attempt_at || row.label !== office.last_attempt_label) {
        errors.push(
          `freshness: ${office.slug} Last attempt row (${row.datetime || 'missing'} / ${row.label || 'missing'}) ` +
          `does not match freshness.json (${office.last_attempt_at || 'missing'} / ${office.last_attempt_label || 'missing'})`,
        );
      }
    }
    for (const row of current.rows) {
      if (!bySlug.has(row.slug)) errors.push(`freshness: unexpected office row ${row.slug}`);
    }
    if (saved && saved.last_attempt_at && current.summary && saved.last_attempt_at !== current.summary.datetime) {
      errors.push(
        `stale data-study baseline: saved last attempt ${saved.last_attempt_at} (${saved.last_attempt_label || ''}), ` +
        `current is ${current.summary.datetime} (${current.summary.label || ''}); refresh with ` +
        '`node tools/qa/check-design-study-baseline.mjs --write`',
      );
    }
  }
  if (!saved || typeof saved !== 'object') {
    errors.push(`stale data-study baseline: ${BASELINE_FILE} is missing or unreadable; refresh with ` +
      '`node tools/qa/check-design-study-baseline.mjs --write`');
  } else {
    if (saved.route !== ROUTE) errors.push(`stale data-study baseline: route is ${saved.route || 'missing'}, expected ${ROUTE}`);
    if (saved.fingerprint !== current.fingerprint) {
      errors.push(
        `stale data-study baseline: region fingerprint ${saved.fingerprint || 'missing'} does not match current ` +
        `${current.fingerprint || 'missing'}; refresh with ` +
        '`node tools/qa/check-design-study-baseline.mjs --write`',
      );
    }
    if (fresh && saved.freshness_generated_at !== fresh.generated_at) {
      errors.push(
        `stale data-study baseline: saved freshness build ${saved.freshness_generated_at || 'missing'} does not match ` +
        `current ${fresh.generated_at || 'missing'}; refresh with ` +
        '`node tools/qa/check-design-study-baseline.mjs --write`',
      );
    }
    if (current.summary && saved.last_attempt_at !== current.summary.datetime) {
      // Already reported above when freshness loaded; report it for custom HTML too.
      if (!fresh || !Array.isArray(fresh.offices)) {
        errors.push(`stale data-study baseline: saved last attempt ${saved.last_attempt_at} does not match current ${current.summary.datetime}`);
      }
    }
  }
  return {
    ok: errors.length === 0,
    errors: [...new Set(errors)],
    current,
    freshness_generated_at: fresh?.generated_at || '',
    baselineFile: path.relative(root, savedPath),
  };
}

/** Write the baseline from the current generated page and freshness JSON. */
export function refreshDesignStudyBaseline({ root = ROOT } = {}) {
  const pageHtml = fs.readFileSync(path.join(root, PAGE_FILE), 'utf8');
  const fresh = readJson(path.join(root, FRESHNESS_FILE));
  const current = extractAttemptRegion(pageHtml);
  if (current.problems.length) {
    throw new Error(`cannot refresh baseline: ${current.problems.join('; ')}`);
  }
  const baseline = {
    schema: 1,
    route: ROUTE,
    region: 'Dates and provenance: Last attempt summary and six office rows',
    freshness_generated_at: fresh?.generated_at || '',
    as_of: fresh?.as_of || '',
    last_attempt_at: current.summary.datetime,
    last_attempt_label: current.summary.label,
    fingerprint: current.fingerprint,
    summary: current.summary,
    rows: current.rows,
  };
  const file = path.join(root, BASELINE_FILE);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(baseline, null, 2)}\n`);
  return { file, baseline, current };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--write')) {
    const { file, baseline } = refreshDesignStudyBaseline();
    console.log(`data-study baseline: wrote ${path.relative(ROOT, file)} ` +
      `(last attempt ${baseline.last_attempt_at}, fingerprint ${baseline.fingerprint})`);
  } else {
    const result = checkDesignStudyBaseline();
    if (!result.ok) {
      for (const error of result.errors) console.error(`FAIL ${error}`);
      console.error(`data-study baseline: ${result.errors.length} problem(s)`);
      process.exit(1);
    }
    console.log(`data-study baseline: OK ${result.current.fingerprint} ` +
      `(${result.current.rows.length} rows, last attempt ${result.current.summary.datetime})`);
  }
}
