#!/usr/bin/env node
/**
 * Give each sitemap URL a lastmod that reflects its own data, not the build
 * clock. Static trust pages do not get a lastmod: a build date is not evidence
 * that their content changed, and an inaccurate lastmod is worse than none.
 *
 *   node tools/sitemap-lastmod.mjs --write        # update checked-in sitemap
 *   node tools/sitemap-lastmod.mjs --dist         # update .pages-dist copy
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SITE_ORIGIN } from './site-config.mjs';
import { writeFileIfChanged } from './write-json.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];

const readJson = (file, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
};

const dateOnly = (value) => String(value || '').slice(0, 10);
const maxDate = (values) => values.map(dateOnly).filter((value) => /^\d{4}-\d{2}-\d{2}$/.test(value)).sort().pop() || '';

function monthEnd(month) {
  const [year, number] = String(month).split('-').map(Number);
  if (!year || !number) return '';
  return new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10);
}

export function buildLastmodMap(assetsRoot = ROOT) {
  const dataDir = path.join(assetsRoot, 'data');
  const meta = readJson(path.join(dataDir, 'visa_meta.json'), {});
  const manifest = readJson(path.join(dataDir, 'data_manifest.json'), { offices: [] });
  const reports = readJson(path.join(dataDir, 'reports', 'index.json'), { offices: {} });
  const contentDates = readJson(path.join(dataDir, 'content-dates.json'), { pages: {} });
  const stampRows = readJson(path.join(dataDir, 'stamp_1g.json'), []);
  const permitRows = readJson(path.join(dataDir, 'work_permits.json'), []);
  const officeDates = new Map();
  const reportDates = new Map();
  const latestReportDates = [];
  for (const office of Array.isArray(manifest.offices) ? manifest.offices : []) {
    if (!office || !office.slug) continue;
    const date = dateOnly(office.report_date || office.as_of);
    if (date) officeDates.set(office.slug, date);
    latestReportDates.push(date);
  }
  for (const [slug, entries] of Object.entries((reports && reports.offices) || {})) {
    const dates = (Array.isArray(entries) ? entries : [])
      .map((entry) => dateOnly(entry && entry.report_date))
      .filter(Boolean)
      .sort();
    if (dates.length) {
      reportDates.set(slug, dates[dates.length - 1]);
      latestReportDates.push(dates[dates.length - 1]);
    }
  }
  const latest = maxDate([
    meta.fileDate,
    meta.lastRunAt,
    ...latestReportDates,
  ]);
  const latestMonth = latest ? latest.slice(0, 7) : '';
  const decisionByDate = new Map();
  for (const [slug, entries] of Object.entries((reports && reports.offices) || {})) {
    const sorted = (Array.isArray(entries) ? entries : [])
      .filter((entry) => entry && /^\d{4}-\d{2}-\d{2}/.test(String(entry.report_date || '')))
      .slice()
      .sort((a, b) => String(b.report_date).localeCompare(String(a.report_date)));
    let previous = '';
    for (const entry of sorted) {
      const key = [entry.decisions, entry.approved, entry.refused, entry.source_file].join('|');
      if (key === previous) continue;
      previous = key;
      const date = dateOnly(entry && entry.report_date);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
      const day = new Date(`${date}T00:00:00Z`);
      if (day.getUTCDay() === 0 || day.getUTCDay() === 6) continue;
      const decisions = Number(entry.decisions) || 0;
      if (!decisionByDate.has(date)) decisionByDate.set(date, new Map());
      const offices = decisionByDate.get(date);
      if (!offices.has(slug) || decisions > (Number(offices.get(slug)) || 0)) {
        offices.set(slug, decisions);
      }
    }
  }
  const decisionDates = [...decisionByDate.entries()]
    .map(([date, offices]) => ({ date, total: [...offices.values()].reduce((sum, value) => sum + value, 0) }))
    .filter((item) => item.total >= 10)
    .sort((a, b) => b.date.localeCompare(a.date));

  const map = new Map();
  const editorialDates = (contentDates && contentDates.pages) || {};
  for (const office of Array.isArray(manifest.offices) ? manifest.offices : []) {
    const date = officeDates.get(office.slug);
    if (date) {
      const route = `/${office.slug}-visa-decisions`;
      // An office page carries both its report data and the editorial copy
      // (office facts, hub links). lastmod is the later of the two: a report
      // date must not hide a copy edit, and a copy edit must not freeze the
      // date when a newer report arrives.
      map.set(route, maxDate([date, editorialDates[route]]) || date);
    }
  }
  for (const [slug, date] of reportDates) {
    map.set(`/reports/${slug}`, date);
  }
  for (const [slug, entries] of Object.entries((reports && reports.offices) || {})) {
    for (const entry of Array.isArray(entries) ? entries : []) {
      const date = dateOnly(entry && entry.report_date);
      if (date) map.set(`/reports/${slug}/${date}`, date);
    }
  }

  if (latest) {
    for (const route of [
      '/',
      '/daily-summaries',
      '/irish-visa-decisions-today',
      '/data',
      '/data-study',
      '/status',
      '/monthly-report',
      '/press',
      '/embed',
      '/when-are-visa-decisions-published',
      '/reports',
      '/irish-visa-decision-dates-2026',
    ]) {
      map.set(route, latest);
    }
  }

  for (const [route, date] of Object.entries(editorialDates)) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(date))) {
      map.set(route, maxDate([map.get(route), String(date)]) || String(date));
    }
  }
  for (const item of decisionDates) map.set(`/decisions/${item.date}`, item.date);
  if (decisionDates.length) map.set('/decisions', decisionDates[0].date);
  const latestRun = (rows) => maxDate((Array.isArray(rows) ? rows : []).map((row) => row && row.run_date));
  const stampDate = latestRun(stampRows);
  const permitDate = latestRun(permitRows);
  if (stampDate) map.set('/stamp-1g-processing-dates', stampDate);
  if (permitDate) map.set('/employment-permit-processing-dates', permitDate);
  if (stampDate || permitDate) {
    map.set('/visa-processing-times', maxDate([stampDate, permitDate]));
  }

  // New traffic-growth pages
  const editorialLatest = latest || '';
  const newPages = [
    '/refusal-reasons',
    '/refusal-reasons/new-delhi',
    '/refusal-reasons/beijing',
    '/refusal-reasons/abu-dhabi',
    '/refusal-reasons/abuja',
    '/refusal-reasons/ankara',
    '/refusal-reasons/dublin',
    '/wait-times',
    '/my-case',
    '/agent-widget',
    '/seasonal',
    '/seasonal/january-intake',
    '/seasonal/summer-work-permits',
    '/seasonal/autumn-intake',
    '/seasonal/holiday-season',
  ];
  for (const route of newPages) {
    map.set(route, editorialLatest);
  }

  const monthlyDir = path.join(assetsRoot, 'monthly-report');
  if (latestMonth) map.set(`/monthly-report/${latestMonth}`, latest);
  if (fs.existsSync(monthlyDir)) {
    for (const file of fs.readdirSync(monthlyDir)) {
      const match = file.match(/^(\d{4}-\d{2})\.html$/);
      if (!match) continue;
      const month = match[1];
      if (month === latestMonth) continue;
      map.set(`/monthly-report/${month}`, monthEnd(month));
    }
  }
  return map;
}

/** Paths that `_redirects` answers with a 301 or 302. A sitemap must list the
 *  target, not a URL that redirects, and the old `.html` file often still sits
 *  next to the rule, so a file-existence check alone keeps re-adding retired
 *  routes. Only exact rules count: a splat such as `/api/*` does not shadow a
 *  page. */
function redirectedPaths(root) {
  const file = path.join(root, '_redirects');
  const paths = new Set();
  if (!fs.existsSync(file)) return paths;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*(\/[^\s*#]*)\s+\S+\s+(?:301|302)\s*$/);
    if (!match) continue;
    paths.add(match[1].replace(/\/+$/, '') || '/');
  }
  return paths;
}

/** A sitemap URL is only publishable when the build emitted the page it
 *  points at, and when `_redirects` does not answer that same URL with a
 *  redirect: a redirecting entry is a soft error, not a page. Report indexes
 *  can repeat a date (the audit dedupes those), and the newest monthly report
 *  lives at /monthly-report instead of an archive page, so the lastmod map is
 *  a candidate list, not a page list. */
function routeExists(pathname, root, redirects = new Set()) {
  const clean = decodeURIComponent(String(pathname || '/')).replace(/\/+$/, '') || '/';
  if (redirects.has(clean)) return false;
  if (clean === '/') return fs.existsSync(path.join(root, 'index.html'));
  const rel = clean.slice(1);
  if (/\.[a-z0-9]+$/i.test(clean)) return fs.existsSync(path.join(root, rel));
  return fs.existsSync(path.join(root, `${rel}.html`))
    || fs.existsSync(path.join(root, rel, 'index.html'));
}

const UNCHANGED = { updated: 0, pruned: 0, withoutLastmod: 0, added: 0 };

export function formatLastmodResult(result) {
  return `Sitemap lastmod: ${result.updated} URL(s), ${result.pruned} pruned, `
    + `${result.withoutLastmod} without lastmod, ${result.added} added.`;
}

export function updateSitemap(file, map, pageRoot = ROOT) {
  if (!fs.existsSync(file)) return { ...UNCHANGED };
  let xml = fs.readFileSync(file, 'utf8');
  // After `splitSitemap` the deployed file is an index of four children. Its
  // children own the URLs; appending urlset entries here would corrupt it, so
  // a `--dist` run on an already-built tree is a no-op instead.
  if (/<sitemapindex[\s>]/.test(xml)) return { ...UNCHANGED };
  const redirects = redirectedPaths(pageRoot);
  let updated = 0;
  // Two different events, two different counters: a route can leave the
  // sitemap because it is not publishable, or stay without a lastmod. Mixing
  // them made a 24-URL shrink read like "24 URLs have no lastmod".
  let pruned = 0;
  let withoutLastmod = 0;
  let added = 0;

  // Track which paths from the map are already in the sitemap
  const seenPaths = new Set();
  xml = xml.replace(/<url>\s*<loc>([^<]+)<\/loc>([\s\S]*?)<\/url>/g, (block, loc, rest) => {
    const pathname = (() => {
      try { return new URL(loc).pathname; } catch { return loc; }
    })();
    seenPaths.add(pathname);
    if (!routeExists(pathname, pageRoot, redirects)) {
      pruned += 1;
      return '';
    }
    const lastmod = map.get(pathname);
    let body = rest.replace(/\s*<lastmod>[^<]*<\/lastmod>/, '');
    if ( lastmod) {
      body = `${body.replace(/\s*$/, '')}\n    <lastmod>${lastmod}</lastmod>\n  `;
    } else {
      withoutLastmod += 1;
    }
    updated += 1;
    return `<url>\n    <loc>${loc}</loc>${body}</url>`;
  });

  // Add missing URLs from the map that aren't in the sitemap
  const newUrls = [];
  for (const [pathname, lastmod] of map.entries()) {
    if (!seenPaths.has(pathname) && routeExists(pathname, pageRoot, redirects)) {
      const loc = new URL(pathname, SITE_ORIGIN).toString();
      const lastmodTag = lastmod ? `\n    <lastmod>${lastmod}</lastmod>` : '';
      newUrls.push(`  <url>\n    <loc>${loc}</loc>${lastmodTag}\n  </url>`);
      added += 1;
    }
  }

  if (newUrls.length > 0) {
    xml = xml.replace(/<\/urlset>/, newUrls.join('\n') + '\n</urlset>');
  }

  writeFileIfChanged(file, xml);
  return { updated, pruned, withoutLastmod, added };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const dist = process.argv.includes('--dist');
  const file = dist
    ? path.join(ROOT, '.pages-dist', 'sitemap.xml')
    : path.join(ROOT, 'sitemap.xml');
  const map = buildLastmodMap(ROOT);
  const result = updateSitemap(file, map, dist ? path.join(ROOT, '.pages-dist') : ROOT);
  console.log(formatLastmodResult(result));
}
