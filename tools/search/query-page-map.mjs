#!/usr/bin/env node
/**
 * Turn a Search Console Performance CSV into a query-to-page map.
 *
 * This does not edit pages or request indexing. It classifies each query by
 * intent and points it at the existing page that should answer it, so the
 * monthly review can change the right title, H1 or internal link.
 *
 *   node tools/search/query-page-map.mjs --file queries.csv
 *   node tools/search/query-page-map.mjs --file queries.csv --json
 *   node tools/search/query-page-map.mjs --file queries.csv --write
 */

import fs from 'node:fs';
import { parseCsv, normalizeHeader, numberValue } from './search-console-review.mjs';
import { writeJSONIfChanged } from '../build/write-json.mjs';

const OFFICE_RULES = [
  { pattern: /new\s*delhi|india|bangladesh|nepal|sri\s*lanka/i, page: '/new-delhi-visa-decisions', reason: 'New Delhi office intent' },
  { pattern: /beijing|china|hong\s*kong|macau|mongolia/i, page: '/beijing-visa-decisions', reason: 'Beijing office intent' },
  { pattern: /dublin|pakistan|transfer/i, page: '/dublin-visa-decisions', reason: 'Dublin office intent' },
  { pattern: /abu\s*dhabi|dubai|uae|qatar|gulf|north\s*africa/i, page: '/abu-dhabi-visa-decisions', reason: 'Abu Dhabi office intent' },
  { pattern: /abuja|nigeria|ghana|ivory\s*coast|c[oô]te\s*d.ivoire|senegal/i, page: '/abuja-visa-decisions', reason: 'Abuja office intent' },
  { pattern: /ankara|t[uü]rkiye|turkey|azerbaijan|saudi/i, page: '/ankara-visa-decisions', reason: 'Ankara office intent' }
];

const INTENT_RULES = [
  { pattern: /stamp\s*1g|1g\s*(visa|processing|timeline)/i, page: '/stamp-1g-processing-dates', reason: 'Stamp 1G intent' },
  { pattern: /employment\s*permit|work\s*permit|critical\s*skills/i, page: '/employment-permit-processing-dates', reason: 'Employment permit intent' },
  { pattern: /vfs\s*tracking|vfs\s*status|vfs/i, page: '/vfs-tracking', reason: 'VFS tracking intent' },
  { pattern: /find\s*(my\s*)?office|which\s*office|visa\s*office/i, page: '/find-my-office', reason: 'Office-finder intent' },
  { pattern: /processing\s*time|how\s*long|waiting\s*time|timeline/i, page: '/visa-processing-times', reason: 'Processing-time intent' },
  { pattern: /today|latest|current|new\s*decision/i, page: '/irish-visa-decisions-today', reason: 'Recency intent' },
  { pattern: /daily\s*summary|summary\s*by\s*day/i, page: '/daily-summaries', reason: 'Daily summary intent' },
  { pattern: /monthly\s*report|monthly\s*decision|month\s+report/i, page: '/monthly-report', reason: 'Monthly report intent' },
  { pattern: /after\s*approval|after\s*being\s*approved/i, page: '/after-approval', reason: 'Post-approval intent' },
  { pattern: /after\s*refusal|after\s*being\s*refused/i, page: '/after-refusal', reason: 'Post-refusal intent' },
  { pattern: /missing\s*decision|not\s*found|no\s*decision/i, page: '/missing-decision', reason: 'Missing-decision intent' },
  { pattern: /data\s*status|report\s*status|last\s*updated|freshness/i, page: '/status', reason: 'Freshness intent' },
  { pattern: /data|open\s*data|download/i, page: '/data', reason: 'Data intent' }
];

export function suggestPage(query) {
  const value = String(query || '');
  for (const rule of INTENT_RULES) {
    if (rule.pattern.test(value)) return { page: rule.page, reason: rule.reason };
  }
  for (const rule of OFFICE_RULES) {
    if (rule.pattern.test(value)) return { page: rule.page, reason: rule.reason };
  }
  return { page: '/', reason: 'General tracker intent' };
}

export function mapRows(records) {
  return records.map((record) => {
    const suggestion = suggestPage(record.query);
    return {
      query: record.query,
      clicks: record.clicks,
      impressions: record.impressions,
      ctr: record.ctr,
      position: record.position,
      suggestedPage: suggestion.page,
      reason: suggestion.reason
    };
  });
}

function readRecords(file) {
  const rows = parseCsv(fs.readFileSync(file, 'utf8'));
  if (rows.length < 2) throw new Error('The export has no data rows.');
  const header = rows[0].map(normalizeHeader);
  const index = (name) => header.indexOf(name);
  const queryIndex = index('query') >= 0 ? index('query') : index('top_queries');
  if (queryIndex < 0 || index('impressions') < 0) {
    throw new Error('Expected columns: Query, Clicks, Impressions, CTR, Position.');
  }
  return rows.slice(1).map((row) => ({
    query: String(row[queryIndex] || '').trim(),
    clicks: numberValue(row[index('clicks')]),
    impressions: numberValue(row[index('impressions')]),
    ctr: numberValue(row[index('ctr')]),
    position: numberValue(row[index('position')])
  })).filter((row) => row.query && row.impressions > 0);
}

function main() {
  const args = process.argv.slice(2);
  const fileIndex = args.indexOf('--file');
  const file = fileIndex >= 0 ? args[fileIndex + 1] : '';
  if (!file) {
    console.error('Usage: node tools/search/query-page-map.mjs --file queries.csv [--json] [--write]');
    process.exit(2);
  }
  const records = readRecords(file);
  const entries = mapRows(records).sort((a, b) => b.impressions - a.impressions);
  const byPage = {};
  for (const entry of entries) byPage[entry.suggestedPage] = (byPage[entry.suggestedPage] || 0) + 1;
  const report = {
    generated_at: new Date().toISOString(),
    source: file,
    rows: entries.length,
    byPage,
    entries
  };

  if (args.includes('--write')) {
    writeJSONIfChanged('data/query-page-map.json', report);
    console.log(`Wrote ${entries.length} mapped queries to data/query-page-map.json.`);
    return;
  }
  if (args.includes('--json')) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  console.log(`Query-to-page map: ${entries.length} query row(s) from ${file}`);
  for (const [page, count] of Object.entries(byPage).sort((a, b) => b[1] - a[1])) {
    console.log(`${String(count).padStart(5)}  ${page}`);
  }
  console.log('\nNext: change one page title, H1 or internal link per reviewed page, then request indexing only for the changed URL. Do not mass-request indexing.');
}

if (process.argv[1] && /query-page-map\.mjs$/.test(process.argv[1])) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
