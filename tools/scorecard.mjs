#!/usr/bin/env node
/**
 * Quarterly scorecard.
 *
 * Reads the committed coverage snapshot and, when supplied, a funnel export.
 * It never invents a missing number: an unavailable metric is written as
 * "Not measured" with the reason, so the review cannot mistake silence for
 * success.
 *
 *   node tools/scorecard.mjs --write
 *   node tools/scorecard.mjs --funnel funnel.json --write
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (file, fallback) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
};

export function quarterOf(date = new Date()) {
  const year = date.getUTCFullYear();
  const quarter = Math.floor(date.getUTCMonth() / 3) + 1;
  return { year, quarter, label: `${year}-Q${quarter}` };
}

export function buildScorecard({ coverage, funnel, now = new Date() } = {}) {
  const quarter = quarterOf(now);
  const gsc = (coverage && coverage.gsc) || {};
  const urls = Array.isArray(gsc.priorityUrls) ? gsc.priorityUrls : [];
  const indexed = urls.filter((item) => /indexed/i.test(item.coverageState || '')
    && !/not indexed/i.test(item.coverageState || '')).length;
  const unknown = urls.filter((item) => /unknown/i.test(item.coverageState || '')).length;
  const sitemaps = Array.isArray(gsc.sitemaps) ? gsc.sitemaps : [];
  const sitemapErrors = sitemaps.reduce((sum, item) => sum + (Number(item.errors) || 0), 0);
  const cloudflare = (coverage && coverage.cloudflare) || {};
  const traffic = cloudflare.traffic || null;
  const vitals = Array.isArray(cloudflare.web_vitals) ? cloudflare.web_vitals : [];
  const mobile = vitals.find((item) => /mobile/i.test(String(item.device || ''))) || null;
  const events = (funnel && funnel.events) || {};
  const started = Number(events.search_started) || 0;
  const completed = Number(events.application_search) || 0;
  const completion = started ? Math.round((completed / started) * 1000) / 10 : null;
  const alertClicks = Number(events.alert_telegram_click) || 0;
  const alertRate = completed ? Math.round((alertClicks / completed) * 1000) / 10 : null;
  const subpageShare = traffic && traffic.humanPageviews
    ? Math.round((Number(traffic.subpagePageviews || 0) / Number(traffic.humanPageviews)) * 1000) / 10
    : null;
  const pct = (value) => value == null ? 'Not measured' : `${value}%`;
  const number = (value) => value == null ? 'Not measured' : Number(value).toLocaleString('en-IE');

  const rows = [
    ['Priority URLs indexed', `${indexed}/${urls.length}`, `${unknown} unknown to Google`, indexed > 0 && unknown === 0 ? 'Continue' : 'Fix discovery before adding pages'],
    ['Sitemap errors', number(sitemapErrors), `${sitemaps.length} submitted`, sitemapErrors === 0 ? 'Continue' : 'Fix the sitemap first'],
    ['Human subpage share', pct(subpageShare), traffic ? `${number(traffic.humanPageviews)} human pageviews` : 'Cloudflare RUM section unavailable', 'Continue internal links'],
    ['Search start → valid search', pct(completion), started ? `${number(completed)} of ${number(started)}` : 'Funnel export not supplied', completion == null ? 'Measure next' : completion >= 50 ? 'Continue' : 'Investigate the form'],
    ['Valid search → alert click', pct(alertRate), completed ? `${number(alertClicks)} clicks` : 'Funnel export not supplied', alertRate == null ? 'Measure next' : 'Keep the contextual CTA'],
    ['Mobile LCP (p75)', mobile && mobile.lcp_ms != null ? `${number(mobile.lcp_ms)} ms` : 'Not measured', mobile ? `${number(mobile.samples)} samples` : 'No mobile RUM samples', mobile && Number(mobile.lcp_ms) <= 2500 ? 'Continue' : 'Check after the next sample'],
    ['Referring domains', 'Not measured', 'No verified referring-domain source; link audit baseline has no candidate mentions', 'Manual outreach']
  ];

  const body = `# Quarterly scorecard — ${quarter.label}

_Generated ${now.toISOString().slice(0, 10)} from \`data/search-coverage.json\`${funnel ? ' and a funnel export' : ''}. A missing source is recorded as “Not measured”, never as zero._

| Metric | Reading | Context | Decision |
| --- | --- | --- | --- |
${rows.map((row) => `| ${row.join(' | ')} |`).join('\n')}

## What the numbers say

- The binding constraint is still discovery: ${indexed} of ${urls.length} priority URLs are indexed, and ${unknown} are unknown to Google. Adding another content page would not change that.
- ${sitemapErrors === 0 ? 'All submitted sitemaps report zero errors. The remaining problem is processing, not a malformed file.' : `Submitted sitemaps report ${sitemapErrors} error(s); fix those before requesting another URL.`}
- ${subpageShare == null ? 'Subpage share is not available in this snapshot.' : `Human subpage share is ${subpageShare}%, so the homepage still carries most sessions.`}
- ${completion == null ? 'Search completion is not measured in this snapshot; the funnel endpoint is the next data pull.' : `Search start to valid search is ${completion}%, and ${alertRate}% of valid searches reach an alert click.`}

## Decisions

- **Continue** the mobile product, print layouts and the simplified result/no-result cards; they protect the highest-intent moment.
- **Continue** the weekly coverage alert, so an indexed → unknown regression becomes an issue or webhook instead of a dashboard nobody opens.
- **Do not** publish more pages until the priority queue is indexed; the archive already has enough surface area.
- **Kill** any plan to mass-request indexing or resubmit unchanged sitemaps. Request indexing remains a signed-in manual action for changed pages only.
- **Next** is the custom-domain decision (step 46), the six outreach sends (step 39), and the 5 December 2026 Search Console recheck (step 3).

## Sources

- Search Console URL Inspection and sitemap status: \`data/search-coverage.json\`.
- Cloudflare Web Analytics RUM: the \`cloudflare\` section of the same snapshot.
- Funnel: \`/api/admin/funnel\` export, when supplied with \`--funnel\`.
`;

  return { quarter, body, rows };
}

function arg(name, fallback = '') {
  const index = process.argv.indexOf(name);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

function main() {
  const coverage = readJson(path.join(ROOT, 'data', 'search-coverage.json'), {});
  const funnelFile = arg('--funnel');
  const funnel = funnelFile ? readJson(funnelFile, {}) : null;
  const result = buildScorecard({ coverage, funnel });
  if (process.argv.includes('--write')) {
    const dir = path.join(ROOT, 'docs', 'scorecards');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${result.quarter.label}.md`);
    fs.writeFileSync(file, result.body);
    console.log(`Scorecard written to ${path.relative(ROOT, file)}.`);
  } else {
    process.stdout.write(result.body);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
