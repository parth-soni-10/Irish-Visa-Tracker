#!/usr/bin/env node
/**
 * Weekly search-coverage snapshot.
 *
 * Reads Search Console Search Analytics, URL Inspection and sitemap status,
 * Bing Webmaster crawl data and Cloudflare Web Analytics (RUM) traffic when the
 * matching credentials are reachable. Writes the small JSON snapshot that the
 * monitor and scorecard read, and - when --html=<path> is given - the detail
 * dashboard, which the workflow uploads as a run artifact. Nothing is written
 * into the deployed site: this is operational data, not a public page.
 *
 * Credentials (never checked in) come from the environment first, then the
 * gitignored `.dev.vars` / `.env` files used by the other tools:
 *   GSC_ACCESS_TOKEN                 short-lived OAuth token, or
 *   GSC_SERVICE_ACCOUNT_JSON         service-account JSON, or
 *   GSC_SERVICE_ACCOUNT_JSON_FILE    path to that JSON
 *   GSC_SITE_URL                     default https://irishvisaupdatetracker.pages.dev/
 *   BING_WEBMASTER_API_KEY
 *   CLOUDFLARE_API_TOKEN             Account -> Account Analytics -> Read
 *   CLOUDFLARE_ACCOUNT_ID            required when the token is account-scoped
 *
 *   node tools/coverage-dashboard.mjs [--sources=gsc,bing,cloudflare] [--days=28] [--html=path]
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { PAGES, spliceChrome } from './site-chrome.mjs';
import { SITE_ORIGIN } from './site-config.mjs';
import { eligibleDecisionDates } from './indexnow.mjs';
import { buildReport as cloudflareReport, readLocalEnv } from './cloudflare-analytics.mjs';
import { writeFileIfChanged, writeJSONIfChanged } from './write-json.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = SITE_ORIGIN;
const DATA_FILE = path.join(ROOT, 'data', 'search-coverage.json');
const GSC_SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';
const OFFICE_SLUGS = ['new-delhi', 'beijing', 'abu-dhabi', 'abuja', 'ankara', 'dublin'];
const MANUAL_INDEXING_ROUTES = [
  '/new-delhi-visa-decisions',
  '/irish-visa-decisions-today',
  '/daily-summaries',
  '/visa-processing-times',
  '/stamp-1g-processing-dates',
  '/monthly-report',
];
const OFFICE_PAGE = /^\/(?:new-delhi|beijing|abu-dhabi|abuja|ankara|dublin)-visa-decisions\/?$/;
const OFFICE_QUERY = /\b(?:new delhi|delhi|beijing|abu dhabi|abuja|ankara|dublin|ndvo|embassy|vfs)\b/i;
// Exact navigational variants. A broad substring would count long-tail research
// queries such as "ireland visa tracking weekly decisions" as branded.
const BRANDED_QUERY = /^(?:ireland visa tracking|ireland visa decision tracking|irish visa tracker|irish visa tracking|irish visa decision tracker|irishvisaupdatetracker)$/i;

/** The weekly sample: core pages, every office hub, report hubs, the newest
 *  report per office, the newest monthly report and the newest date view. */
export function priorityRoutes(root = ROOT) {
  const routes = [
    '/', '/irish-visa-decisions-today', '/vfs-tracking', '/reports', '/monthly-report',
    '/all-pages', '/decisions', '/data-study', '/daily-summaries',
    '/visa-processing-times', '/stamp-1g-processing-dates',
  ];
  const manifest = readJson(path.join(root, 'data', 'data_manifest.json'), { offices: [] });
  const slugs = [...new Set([
    ...OFFICE_SLUGS,
    ...(Array.isArray(manifest.offices) ? manifest.offices.map((office) => office.slug) : []),
  ].filter(Boolean))];
  for (const slug of slugs) {
    routes.push(`/${slug}-visa-decisions`);
    routes.push(`/reports/${slug}`);
  }

  const reports = readJson(path.join(root, 'data', 'reports', 'index.json'), { offices: {} });
  for (const slug of slugs) {
    const entries = Array.isArray(reports.offices && reports.offices[slug]) ? reports.offices[slug] : [];
    const sorted = entries
      .filter((entry) => entry && /^\d{4}-\d{2}-\d{2}/.test(String(entry.report_date || '')))
      .slice()
      .sort((a, b) => String(b.report_date).localeCompare(String(a.report_date)));
    let previous = '';
    for (const entry of sorted) {
      const key = [entry.decisions, entry.approved, entry.refused, entry.source_file].join('|');
      if (key === previous) continue;
      previous = key;
      const date = String(entry.report_date).slice(0, 10);
      routes.push(`/reports/${slug}/${date}`);
      break;
    }
  }

  try {
    const monthly = fs.readdirSync(path.join(root, 'monthly-report'))
      .map((file) => file.match(/^(\d{4}-\d{2})\.html$/)?.[1] || '')
      .filter(Boolean)
      .sort()
      .pop();
    if (monthly) routes.push(`/monthly-report/${monthly}`);
  } catch { /* no monthly archive */ }
  const latestDate = eligibleDecisionDates(root)[0];
  if (latestDate) routes.push(`/decisions/${latestDate}`);
  return [...new Set(routes)];
}

const readJson = (file, fallback) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
};
const esc = (value) => String(value == null ? '' : value)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const pct = (value) => `${((Number(value) || 0) * 100).toFixed(2)}%`;
const num = (value) => (Number(value) || 0).toLocaleString('en-IE');
const day = (value) => String(value || '').slice(0, 10);

function pageDescriptor(route) {
  return PAGES.find((candidate) => candidate.route === route) || { route, current: null, skip: 'content' };
}

function dayRange(days = 28) {
  const end = new Date();
  const start = new Date(end.getTime() - (days - 1) * 86400000);
  return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10), days };
}

async function requestJson(url, options = {}) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(20000) });
  const body = await response.text();
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${body.slice(0, 240)}`);
  return body ? JSON.parse(body) : {};
}

function serviceAccount(credential) {
  const raw = credential('GSC_SERVICE_ACCOUNT_JSON');
  if (raw) {
    try { return JSON.parse(raw); } catch { return null; }
  }
  const file = credential('GSC_SERVICE_ACCOUNT_JSON_FILE');
  if (file && fs.existsSync(file)) return readJson(file, null);
  return null;
}

async function accessToken(credential) {
  const direct = credential('GSC_ACCESS_TOKEN');
  if (direct) return direct;
  const account = serviceAccount(credential);
  if (!account || !account.client_email || !account.private_key) return '';
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({
    iss: account.client_email,
    scope: GSC_SCOPE,
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  })).toString('base64url');
  const signature = crypto.sign('RSA-SHA256', Buffer.from(`${header}.${payload}`), account.private_key).toString('base64url');
  const result = await requestJson('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${header}.${payload}.${signature}`,
    }),
  });
  return result.access_token || '';
}

async function gscSnapshot(site, token, priority = []) {
  const period = dayRange(28);
  const base = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(site)}`;
  const analytics = await requestJson(`${base}/searchAnalytics/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      startDate: period.start,
      endDate: period.end,
      dimensions: ['query', 'page'],
      rowLimit: 1000,
    }),
  });
  const rows = Array.isArray(analytics.rows) ? analytics.rows : [];
  const totals = rows.reduce((acc, row) => {
    acc.clicks += Number(row.clicks) || 0;
    acc.impressions += Number(row.impressions) || 0;
    acc.positionWeighted += (Number(row.position) || 0) * (Number(row.impressions) || 0);
    return acc;
  }, { clicks: 0, impressions: 0, positionWeighted: 0 });
  const pageMap = new Map();
  for (const row of rows) {
    const page = row.keys && row.keys[1] ? row.keys[1] : '';
    if (!page) continue;
    if (!pageMap.has(page)) pageMap.set(page, { page, clicks: 0, impressions: 0, positionWeighted: 0 });
    const item = pageMap.get(page);
    item.clicks += Number(row.clicks) || 0;
    item.impressions += Number(row.impressions) || 0;
    item.positionWeighted += (Number(row.position) || 0) * (Number(row.impressions) || 0);
  }
  const pages = [...pageMap.values()].map((item) => ({
    page: item.page,
    clicks: item.clicks,
    impressions: item.impressions,
    ctr: item.impressions ? item.clicks / item.impressions : 0,
    position: item.impressions ? item.positionWeighted / item.impressions : 0,
  })).sort((a, b) => b.impressions - a.impressions);

  const queryPages = rows.map((row) => ({
    query: row.keys && row.keys[0] ? row.keys[0] : '',
    page: row.keys && row.keys[1] ? row.keys[1] : '',
    clicks: Number(row.clicks) || 0,
    impressions: Number(row.impressions) || 0,
    position: Number(row.position) || 0,
  })).filter((row) => row.query && row.page)
    .sort((a, b) => b.impressions - a.impressions);

  const queryMap = new Map();
  for (const row of queryPages) {
    if (!queryMap.has(row.query)) queryMap.set(row.query, { query: row.query, clicks: 0, impressions: 0, positionWeighted: 0 });
    const item = queryMap.get(row.query);
    item.clicks += row.clicks;
    item.impressions += row.impressions;
    item.positionWeighted += row.position * row.impressions;
  }
  const queries = [...queryMap.values()].map((item) => ({
    query: item.query,
    clicks: item.clicks,
    impressions: item.impressions,
    position: item.impressions ? item.positionWeighted / item.impressions : 0,
  })).sort((a, b) => b.impressions - a.impressions);
  const branded = queries.reduce((acc, item) => {
    const bucket = BRANDED_QUERY.test(item.query) ? 'branded' : 'nonBranded';
    acc[bucket].clicks += item.clicks;
    acc[bucket].impressions += item.impressions;
    return acc;
  }, { branded: { clicks: 0, impressions: 0 }, nonBranded: { clicks: 0, impressions: 0 } });

  const sitemapsPayload = await requestJson(`${base}/sitemaps`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const sitemaps = (Array.isArray(sitemapsPayload.sitemap) ? sitemapsPayload.sitemap : []).map((item) => ({
    path: item.path,
    lastSubmitted: item.lastSubmitted || '',
    isPending: Boolean(item.isPending),
    errors: Number(item.errors) || 0,
    warnings: Number(item.warnings) || 0,
    contents: Array.isArray(item.contents) ? item.contents : [],
  }));

  const priorityUrls = [];
  for (const route of priority) {
    const inspectionUrl = `${SITE}${route}`;
    try {
      const inspected = await requestJson('https://searchconsole.googleapis.com/v1/urlInspection/index:inspect', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ inspectionUrl, siteUrl: site }),
      });
      const result = inspected.inspectionResult && inspected.inspectionResult.indexStatusResult;
      priorityUrls.push({
        url: route,
        coverageState: result && result.coverageState || 'No inspection result',
        indexingState: result && result.indexingState || '',
        lastCrawlTime: result && result.lastCrawlTime || '',
        pageFetchState: result && result.pageFetchState || '',
        googleCanonical: result && result.googleCanonical || '',
        userCanonical: result && result.userCanonical || '',
        verdict: result && result.verdict || '',
      });
    } catch (error) {
      priorityUrls.push({ url: route, coverageState: `Inspection failed: ${error.message}`, indexingState: '', lastCrawlTime: '' });
    }
  }

  return {
    site,
    period,
    totals: {
      clicks: totals.clicks,
      impressions: totals.impressions,
      ctr: totals.impressions ? totals.clicks / totals.impressions : 0,
      position: totals.impressions ? totals.positionWeighted / totals.impressions : 0,
    },
    pages,
    queries,
    queryPages,
    branded,
    priorityUrls,
    sitemaps,
  };
}

async function bingSnapshot(key, site) {
  if (!key) return { configured: false, status: 'BING_WEBMASTER_API_KEY is not set.', crawlStats: null, urlInfo: [], issues: [] };
  const base = 'https://ssl.bing.com/webmaster/api.svc/json';
  const call = (method, params = {}) => {
    const query = new URLSearchParams({ apikey: key, siteUrl: site, ...params });
    return requestJson(`${base}/${method}?${query.toString()}`);
  };
  const crawlStats = await call('GetCrawlStats').catch((error) => ({ error: error.message }));
  const issues = await call('GetCrawlIssues').catch((error) => ({ error: error.message }));
  return { configured: true, status: 'Connected', crawlStats, issues };
}

const SOURCE_NAMES = ['gsc', 'bing', 'cloudflare'];

/** Map the RUM report onto the snapshot section. The keys here are the
 *  snapshot schema; the renderer and the checked-in seed both read them. */
function cloudflareSnapshot(report) {
  return {
    source: 'Cloudflare Web Analytics (RUM)',
    window: report.window,
    totals: report.totals,
    traffic: report.traffic,
    // The seeded snapshot records the ten busiest paths; keep that shape.
    top_pages: report.topPages.slice(0, 10),
    countries: report.countries,
    web_vitals: report.webVitals,
    breakdowns: report.breakdowns,
    gate: report.gate,
  };
}

export async function refreshCoverage({
  root = ROOT,
  site,
  env,
  envFiles = true,
  sources,
  days = 28,
} = {}) {
  const seed = readJson(path.join(root, 'data', 'search-coverage.json'), {});
  const runtime = env || process.env;
  const local = envFiles ? readLocalEnv() : {};
  const credential = (name) => String(runtime[name] || local[name] || '').trim();
  const resolvedSite = site || credential('GSC_SITE_URL') || `${SITE}/`;
  const host = new URL(SITE).host;
  const wanted = new Set((sources && sources.length ? sources : SOURCE_NAMES)
    .filter((name) => SOURCE_NAMES.includes(name)));
  const next = { ...seed, generated_at: seed.generated_at || '', source: 'seed', errors: [] };
  const measured = [];

  if (wanted.has('gsc')) {
    const token = await accessToken(credential).catch((error) => {
      next.errors.push(`Search Console token: ${error.message}`);
      return '';
    });
    if (token) {
      try {
        next.gsc = await gscSnapshot(resolvedSite, token, priorityRoutes(root));
        measured.push('gsc');
      } catch (error) {
        next.errors.push(`Search Console: ${error.message}`);
      }
    } else if (seed.gsc) {
      next.errors.push('Search Console credentials were not provided; the seeded Search Console section was kept.');
    } else {
      next.errors.push('Search Console credentials were not provided and no seed exists.');
    }
  }

  if (wanted.has('bing')) {
    const key = credential('BING_WEBMASTER_API_KEY');
    if (key) {
      try {
        next.bing = await bingSnapshot(key, resolvedSite);
        measured.push('bing');
      } catch (error) {
        next.errors.push(`Bing: ${error.message}`);
      }
    } else if (seed.bing && seed.bing.configured) {
      next.errors.push('Bing Webmaster credentials were not provided; the seeded Bing section was kept.');
    } else {
      next.bing = { configured: false, status: 'BING_WEBMASTER_API_KEY is not set.', crawlStats: null, urlInfo: [], issues: [] };
      next.errors.push('Bing Webmaster credentials were not provided and no seed exists.');
    }
  }

  if (wanted.has('cloudflare')) {
    const token = credential('CLOUDFLARE_API_TOKEN');
    if (token) {
      try {
        const report = await cloudflareReport(token, credential('CLOUDFLARE_ACCOUNT_ID'), host, days, { by: 'all' });
        next.cloudflare = cloudflareSnapshot(report);
        measured.push('cloudflare');
      } catch (error) {
        next.errors.push(`Cloudflare Web Analytics: ${error.message}`);
      }
    } else if (seed.cloudflare) {
      next.errors.push('CLOUDFLARE_API_TOKEN is not set; the seeded Cloudflare section was kept.');
    } else {
      next.errors.push('CLOUDFLARE_API_TOKEN is not set and no seeded Cloudflare section exists.');
    }
  }

  // A run that measured nothing keeps the seed's timestamp: it did not produce
  // a fresh snapshot, and the dashboard and workflow both read this field.
  if (measured.length) {
    next.source = measured.join('+');
    next.generated_at = new Date().toISOString();
  } else if (!next.errors.length) {
    next.errors.push('No source was reachable; showing the checked-in seed snapshot.');
  }
  return next;
}

function coverageClass(value) {
  const text = String(value || '').toLowerCase();
  if (text.includes('unknown') || text.includes('not indexed') || text.includes('failed')) return 'coverage-bad';
  if (text.includes('indexed') || text.includes('submitted')) return 'coverage-good';
  return 'coverage-warn';
}

export function pageFamily(page) {
  let pathname = String(page || '');
  try {
    if (/^https?:\/\//i.test(pathname)) pathname = new URL(pathname).pathname;
  } catch { /* keep the raw value */ }
  pathname = pathname.split('?')[0] || '/';
  if (pathname === '/') return 'homepage';
  if (OFFICE_PAGE.test(pathname)) return 'office';
  if (pathname.startsWith('/reports/')) return 'report';
  if (pathname === '/monthly-report' || pathname.startsWith('/monthly-report/')) return 'monthly';
  if (pathname.startsWith('/decisions/')) return 'date';
  return 'other';
}

/**
 * The weekly leading indicators. Query/page rows are the source when the
 * Search Console refresh captured them; the seeded summary is the fallback so
 * an old snapshot can still show what was measured without inventing rows.
 */
export function summariseSearchIntent(gsc = {}, scorecard = null) {
  const rows = Array.isArray(gsc.queryPages) ? gsc.queryPages : [];
  const seed = gsc.queryPageSummary || null;
  let captured = 0;
  let homepagePairs = 0;
  let officePairs = 0;
  let otherPairs = 0;
  let officeClicks = 0;
  let officeImpressions = 0;
  if (rows.length) {
    captured = rows.length;
    for (const row of rows) {
      const family = pageFamily(row.page);
      if (family === 'homepage') homepagePairs += 1;
      else if (family === 'office') {
        officePairs += 1;
        officeClicks += Number(row.clicks) || 0;
        officeImpressions += Number(row.impressions) || 0;
      } else otherPairs += 1;
    }
  } else if (seed) {
    captured = Number(seed.captured) || 0;
    homepagePairs = Number(seed.homepagePairs) || 0;
    officePairs = Number(seed.officePairs) || 0;
    otherPairs = Number(seed.otherPairs) || 0;
    officeClicks = Number(seed.officeClicks) || 0;
    officeImpressions = Number(seed.officeImpressions) || 0;
  }

  const queries = Array.isArray(gsc.queries) ? gsc.queries : [];
  let branded = gsc.branded && typeof gsc.branded === 'object' ? gsc.branded : null;
  if (queries.length) {
    branded = queries.reduce((acc, item) => {
      const bucket = BRANDED_QUERY.test(String(item.query || '')) ? 'branded' : 'nonBranded';
      acc[bucket].clicks += Number(item.clicks) || 0;
      acc[bucket].impressions += Number(item.impressions) || 0;
      return acc;
    }, { branded: { clicks: 0, impressions: 0 }, nonBranded: { clicks: 0, impressions: 0 } });
  }

  const engines = scorecard && Array.isArray(scorecard.engines) ? scorecard.engines : [];
  const bingEngine = engines.find((engine) => /bing/i.test(String(engine.engine || '')));
  const bingIndexed = bingEngine && bingEngine.indexed != null ? Number(bingEngine.indexed) : null;
  const families = scorecard && Array.isArray(scorecard.families) ? scorecard.families : [];
  const examples = !rows.length && Array.isArray(gsc.officeQueryExamples)
    ? gsc.officeQueryExamples
    : [];

  return {
    captured,
    homepagePairs,
    officePairs,
    otherPairs,
    officeShare: captured ? officePairs / captured : null,
    officeClicks,
    officeImpressions,
    brandedClicks: branded ? Number(branded.branded && branded.branded.clicks) || 0 : null,
    brandedImpressions: branded ? Number(branded.branded && branded.branded.impressions) || 0 : null,
    nonBrandedClicks: branded ? Number(branded.nonBranded && branded.nonBranded.clicks) || 0 : null,
    nonBrandedImpressions: branded ? Number(branded.nonBranded && branded.nonBranded.impressions) || 0 : null,
    bingIndexed: Number.isFinite(bingIndexed) ? bingIndexed : null,
    families,
    rows,
    examples,
  };
}

export function renderCoverageDashboard(data) {
  const gsc = data.gsc || {};
  const totals = gsc.totals || {};
  const intent = summariseSearchIntent(gsc, data.indexing_scorecard);
  const urls = Array.isArray(gsc.priorityUrls) ? gsc.priorityUrls : [];
  const indexed = urls.filter((item) => /indexed/i.test(item.coverageState || '') && !/not indexed/i.test(item.coverageState || '')).length;
  const unknown = urls.filter((item) => /unknown/i.test(item.coverageState || '')).length;
  const sitemaps = Array.isArray(gsc.sitemaps) ? gsc.sitemaps : [];
  const pending = sitemaps.filter((item) => item.isPending).length;
  const perf = data.performance || {};
  const perfAfter = perf.after || {};
  const perfBefore = perf.before || {};
  const issues = Array.isArray(data.errors) ? data.errors : [];
  const priorityRows = urls.map((item) => `<tr>
    <td><a href="${esc(item.url)}">${esc(item.url)}</a></td>
    <td><span class="coverage-pill ${coverageClass(item.coverageState)}">${esc(item.coverageState || 'No data')}</span></td>
    <td>${esc(item.indexingState || '—')}</td>
    <td>${item.lastCrawlTime ? `<time datetime="${esc(item.lastCrawlTime)}">${esc(day(item.lastCrawlTime))}</time>` : '—'}</td>
    <td>${esc(item.pageFetchState || '—')}</td>
    <td>${esc(item.verdict || '—')}</td>
  </tr>`).join('');
  const queueRows = MANUAL_INDEXING_ROUTES.map((route) => {
    const item = urls.find((candidate) => candidate.url === route) || { url: route, coverageState: 'Not in this sample', indexingState: '', lastCrawlTime: '', pageFetchState: '', verdict: '' };
    return `<tr>
    <td><a href="${esc(item.url)}">${esc(item.url)}</a></td>
    <td><span class="coverage-pill ${coverageClass(item.coverageState)}">${esc(item.coverageState || 'No data')}</span></td>
    <td>${item.lastCrawlTime ? `<time datetime="${esc(item.lastCrawlTime)}">${esc(day(item.lastCrawlTime))}</time>` : '—'}</td>
    <td>${esc(item.verdict || '—')}</td>
  </tr>`;
  }).join('');
  const pageRows = (Array.isArray(gsc.pages) ? gsc.pages : []).map((item) => `<tr>
    <td><a href="${esc(item.page)}">${esc(item.page.replace(SITE, '/'))}</a></td>
    <td>${num(item.clicks)}</td><td>${num(item.impressions)}</td><td>${pct(item.ctr)}</td><td>${(Number(item.position) || 0).toFixed(1)}</td>
  </tr>`).join('');
  const sitemapRows = sitemaps.map((item) => `<tr>
    <td><a href="${esc(item.path)}">${esc(item.path)}</a></td>
    <td>${item.lastSubmitted ? esc(day(item.lastSubmitted)) : '—'}</td>
    <td>${item.isPending ? 'Pending' : 'Processed'}</td>
    <td>${num(item.errors)}</td><td>${num(item.warnings)}</td>
  </tr>`).join('');
  const bing = data.bing || {};
  const cloudflare = data.cloudflare || null;
  const cfTotals = (cloudflare && cloudflare.totals) || {};
  const cfTraffic = (cloudflare && cloudflare.traffic) || null;
  const cfWindow = (cloudflare && cloudflare.window) || null;
  const cfPages = cloudflare && Array.isArray(cloudflare.top_pages) ? cloudflare.top_pages : [];
  const cfCountries = cloudflare && Array.isArray(cloudflare.countries) ? cloudflare.countries : [];
  const cfVitals = cloudflare && Array.isArray(cloudflare.web_vitals) ? cloudflare.web_vitals : [];
  const mobileVitals = cfVitals.find((item) => /mobile/i.test(String(item.device || ''))) || null;
  const cfBreakdowns = (cloudflare && cloudflare.breakdowns) || {};
  const cfPathVitals = Array.isArray(cfBreakdowns.path)
    ? cfBreakdowns.path.slice().sort((a, b) => (b.samples || 0) - (a.samples || 0)).slice(0, 50) : [];
  const cfElementVitals = Array.isArray(cfBreakdowns.element) ? cfBreakdowns.element.slice(0, 20) : [];
  const cfInteractionVitals = Array.isArray(cfBreakdowns.interaction) ? cfBreakdowns.interaction.slice(0, 20) : [];
  const cfGate = (cloudflare && cloudflare.gate) || null;
  const bingCrawlRows = bing.crawlStats && Array.isArray(bing.crawlStats.last_7_days)
    ? bing.crawlStats.last_7_days
    : [];
  const bingLast = bingCrawlRows[bingCrawlRows.length - 1] || null;
  const bingInbound = bing.inboundLinks != null
    ? bing.inboundLinks
    : (bingLast && bingLast.in_links != null ? bingLast.in_links : null);
  const count = (value) => (value == null ? '—' : num(value));
  const ms = (value) => (value == null ? '—' : `${num(value)} ms`);
  const share = (value) => (value == null ? '—' : pct(value));
  const familySummary = intent.families.length
    ? intent.families.map((item) => `${item.family} ${count(item.google && item.google.indexed)}/${count(item.submitted)}`).join(' &middot; ')
    : 'Not captured';
  const officeQuerySource = intent.rows.length ? intent.rows : intent.examples;
  const officeQueryRows = officeQuerySource
    .filter((item) => pageFamily(item.page) === 'homepage' && OFFICE_QUERY.test(String(item.query || '')))
    .slice(0, 15)
    .map((item) => `<tr>
    <th scope="row">${esc(item.query)}</th>
    <td>${num(item.impressions)}</td><td>${num(item.clicks)}</td><td>${(Number(item.position) || 0).toFixed(1)}</td>
    <td><a href="${esc(item.page)}">${esc(item.page.replace(SITE, '/'))}</a></td>
  </tr>`).join('');
  const humanShare = (value) => (cfTraffic && cfTraffic.humanPageviews
    ? pct(Number(value || 0) / cfTraffic.humanPageviews)
    : '—');
  const cfPageRows = cfPages.map((item) => `<tr>
    <td><a href="${esc(item.path)}">${esc(item.path)}</a></td>
    <td>${num(item.pageviews)}</td><td>${num(item.visits)}</td>
  </tr>`).join('');
  const cfCountryRows = cfCountries.map((item) => `<tr>
    <th scope="row">${esc(item.country)}</th><td>${num(item.pageviews)}</td>
  </tr>`).join('');
  const cfVitalRows = cfVitals.map((item) => `<tr>
    <th scope="row">${esc(item.device)}</th>
    <td>${num(item.samples)}</td>
    <td>${ms(item.lcp_ms)}</td><td>${ms(item.lcp_p95_ms)}</td><td>${ms(item.lcp_p99_ms)}</td>
    <td>${ms(item.inp_ms)}</td><td>${ms(item.inp_p95_ms)}</td><td>${ms(item.inp_p99_ms)}</td>
    <td>${item.cls == null ? '—' : esc(item.cls)}</td><td>${item.cls_p95 == null ? '—' : esc(item.cls_p95)}</td><td>${item.cls_p99 == null ? '—' : esc(item.cls_p99)}</td>
    <td>${ms(item.fcp_ms)}</td><td>${ms(item.ttfb_ms)}</td>
  </tr>`).join('');
  const cfPathVitalRows = cfPathVitals.map((item) => `<tr>
    <th scope="row">${esc(item.path)}</th><td>${esc(item.device)}</td><td>${num(item.samples)}</td>
    <td>${ms(item.lcp_ms)}</td><td>${ms(item.lcp_p95_ms)}</td>
    <td>${ms(item.inp_ms)}</td><td>${ms(item.inp_p95_ms)}</td>
    <td>${item.cls == null ? '—' : esc(item.cls)}</td><td>${item.cls_p95 == null ? '—' : esc(item.cls_p95)}</td>
  </tr>`).join('');
  const cfElementRows = cfElementVitals.map((item) => `<tr>
    <th scope="row">${esc(item.element)}</th><td>${esc(item.device)}</td><td>${num(item.samples)}</td>
    <td>${ms(item.lcp_ms)}</td><td>${ms(item.lcp_p95_ms)}</td><td>${ms(item.lcp_p99_ms)}</td>
  </tr>`).join('');
  const cfInteractionRows = cfInteractionVitals.map((item) => `<tr>
    <th scope="row">${esc(item.interaction)}</th><td>${esc(item.device)}</td><td>${num(item.samples)}</td>
    <td>${ms(item.inp_ms)}</td><td>${ms(item.inp_p95_ms)}</td><td>${ms(item.inp_p99_ms)}</td>
  </tr>`).join('');
  const cloudflareSection = cloudflare ? `<section id="cloudflare-analytics">
      <h2>Cloudflare Web Analytics</h2>
      <p><strong>${esc(cloudflare.source || 'Cloudflare Web Analytics (RUM)')}</strong>${cfWindow ? `, ${esc(cfWindow.since)} to ${esc(cfWindow.until)} (${num(cfWindow.days)} days)` : ''}. These are sampled browser beacons, not server logs: visitors who block the beacon are missing, so read them as trends.</p>
      <div class="study-grid">
        <div class="study-stat"><span class="status-kicker">Pageviews</span><strong>${num(cfTotals.pageviews)}</strong><span>${num(cfTotals.visits)} visits</span></div>
        <div class="study-stat"><span class="status-kicker">Human pageviews</span><strong>${count(cfTraffic && cfTraffic.humanPageviews)}</strong><span>${count(cfTraffic && cfTraffic.botPageviews)} from bots</span></div>
        <div class="study-stat"><span class="status-kicker">Subpage share</span><strong>${humanShare(cfTraffic && cfTraffic.subpagePageviews)}</strong><span>${count(cfTraffic && cfTraffic.homepagePageviews)} homepage pageviews</span></div>
        <div class="study-stat"><span class="status-kicker">Mobile LCP (p75 / p95)</span><strong>${ms(mobileVitals && mobileVitals.lcp_ms)} / ${ms(mobileVitals && mobileVitals.lcp_p95_ms)}</strong><span>${count(mobileVitals && mobileVitals.samples)} samples</span></div>
        <div class="study-stat"><span class="status-kicker">Field gate (p75 + p95)</span><strong>${cfGate ? (cfGate.ok ? 'PASS' : 'FAIL') : '—'}</strong><span>${cfGate ? `${count((cfGate.failures || []).length)} failures · ${count(cfGate.paths_checked)} paths` : 'Not measured'}</span></div>
      </div>
      ${cfPageRows ? `<h3>Top pages</h3>
      <div class="table-wrap" role="region" aria-label="Cloudflare pageviews by path" tabindex="0">
        <table class="office-table stack-table">
          <caption>Pageviews and visits by path, RUM window</caption>
          <thead><tr><th scope="col">Path</th><th scope="col">Pageviews</th><th scope="col">Visits</th></tr></thead>
          <tbody>${cfPageRows}</tbody>
        </table>
      </div>` : '<p class="small-note">No top-page rows in this snapshot.</p>'}
      ${cfVitalRows ? `<h3>Core Web Vitals (p75 / p95 / p99, human traffic)</h3>
      <div class="table-wrap" role="region" aria-label="Cloudflare Core Web Vitals" tabindex="0">
        <table class="office-table stack-table">
          <caption>Field p75, p95 and p99 by device; — means too few samples</caption>
          <thead><tr><th scope="col">Device</th><th scope="col">Samples</th><th scope="col">LCP p75</th><th scope="col">LCP p95</th><th scope="col">LCP p99</th><th scope="col">INP p75</th><th scope="col">INP p95</th><th scope="col">INP p99</th><th scope="col">CLS p75</th><th scope="col">CLS p95</th><th scope="col">CLS p99</th><th scope="col">FCP p75</th><th scope="col">TTFB p75</th></tr></thead>
          <tbody>${cfVitalRows}</tbody>
        </table>
      </div>
      <p class="small-note">Google "good" thresholds: LCP &le; 2500 ms, INP &le; 200 ms, CLS &le; 0.1. The field gate requires p75 and p95 to be Good, per device and per path.</p>` : '<p class="small-note">No Web Vitals samples in this snapshot.</p>'}
      ${cfPathVitalRows ? `<h3>By path (p75 / p95)</h3>
      <div class="table-wrap" role="region" aria-label="Field Web Vitals by path" tabindex="0">
        <table class="office-table stack-table">
          <caption>Path and device field percentiles; rows under 50 sessions are shown but not gated</caption>
          <thead><tr><th scope="col">Path</th><th scope="col">Device</th><th scope="col">Samples</th><th scope="col">LCP p75</th><th scope="col">LCP p95</th><th scope="col">INP p75</th><th scope="col">INP p95</th><th scope="col">CLS p75</th><th scope="col">CLS p95</th></tr></thead>
          <tbody>${cfPathVitalRows}</tbody>
        </table>
      </div>` : ''}
      ${cfElementRows ? `<h3>LCP element (p75 / p95 / p99)</h3>
      <div class="table-wrap" role="region" aria-label="LCP element percentiles" tabindex="0">
        <table class="office-table stack-table">
          <caption>LCP element field percentiles; — means too few samples</caption>
          <thead><tr><th scope="col">Element</th><th scope="col">Device</th><th scope="col">Samples</th><th scope="col">LCP p75</th><th scope="col">LCP p95</th><th scope="col">LCP p99</th></tr></thead>
          <tbody>${cfElementRows}</tbody>
        </table>
      </div>` : ''}
      ${cfInteractionRows ? `<h3>INP target (p75 / p95 / p99)</h3>
      <div class="table-wrap" role="region" aria-label="INP interaction percentiles" tabindex="0">
        <table class="office-table stack-table">
          <caption>INP target field percentiles; — means too few samples</caption>
          <thead><tr><th scope="col">Target</th><th scope="col">Device</th><th scope="col">Samples</th><th scope="col">INP p75</th><th scope="col">INP p95</th><th scope="col">INP p99</th></tr></thead>
          <tbody>${cfInteractionRows}</tbody>
        </table>
      </div>` : ''}
      ${cfCountryRows ? `<h3>Top countries</h3>
      <div class="table-wrap" role="region" aria-label="Cloudflare pageviews by country" tabindex="0">
        <table class="office-table stack-table">
          <caption>Pageviews by country</caption>
          <thead><tr><th scope="col">Country</th><th scope="col">Pageviews</th></tr></thead>
          <tbody>${cfCountryRows}</tbody>
        </table>
      </div>` : ''}
    </section>` : `<section id="cloudflare-analytics">
      <h2>Cloudflare Web Analytics</h2>
      <p>No Cloudflare RUM section in this snapshot. Set <code>CLOUDFLARE_API_TOKEN</code> and <code>CLOUDFLARE_ACCOUNT_ID</code>, then run the refresh.</p>
    </section>`;
  const scorecard = data.indexing_scorecard || null;
  const scoreEngines = scorecard && Array.isArray(scorecard.engines) ? scorecard.engines : [];
  const scoreFamilies = scorecard && Array.isArray(scorecard.families) ? scorecard.families : [];
  const metric = (value) => value === 0 || value ? (typeof value === 'number' ? num(value) : esc(value)) : '—';
  const scoreEngineRows = scoreEngines.map((item) => `<tr>
    <th scope="row">${esc(item.engine)}</th>
    <td>${metric(item.submitted)}</td>
    <td>${metric(item.discovered)}</td>
    <td>${metric(item.crawled)}</td>
    <td>${metric(item.indexed)}</td>
    <td>${metric(item.excluded)}</td>
    <td>${item.last_crawl ? `<time datetime="${esc(item.last_crawl)}">${esc(day(item.last_crawl))}</time>` : '—'}</td>
    <td>${metric(item.sitemap_status)}</td>
  </tr>`).join('');
  const scoreFamilyRows = scoreFamilies.map((item) => {
    const google = item.google || {};
    const bingFamily = item.bing || {};
    return `<tr>
    <th scope="row">${esc(item.family)}</th>
    <td>${metric(item.submitted)}</td>
    <td>${metric(google.inspected)}</td>
    <td><span class="coverage-pill ${Number(google.indexed) ? 'coverage-good' : 'coverage-bad'}">${metric(google.indexed)}</span></td>
    <td><span class="coverage-pill ${Number(google.unknown) ? 'coverage-bad' : 'coverage-good'}">${metric(google.unknown)}</span></td>
    <td>${google.last_crawl ? `<time datetime="${esc(google.last_crawl)}">${esc(day(google.last_crawl))}</time>` : '—'}</td>
    <td>${metric(bingFamily.inspected)}</td>
    <td>${metric(bingFamily.discovered)}</td>
    <td>${metric(bingFamily.crawled)}</td>
    <td>${bingFamily.last_crawl ? `<time datetime="${esc(bingFamily.last_crawl)}">${esc(day(bingFamily.last_crawl))}</time>` : '—'}</td>
    <td>${metric(item.yandex)}</td>
  </tr>`;
  }).join('');
  const scorecardSection = scorecard ? `<section id="indexing-scorecard">
      <h2>Indexing scorecard by engine</h2>
      <p>Checked ${esc(day(scorecard.checked_at))}. ${esc(scorecard.sample_note || '')}</p>
      <div class="table-wrap" role="region" aria-label="Indexing scorecard by engine" tabindex="0">
        <table class="office-table stack-table">
          <caption>Submitted, discovered, crawled and indexed by search engine</caption>
          <thead><tr><th scope="col">Engine</th><th scope="col">Submitted</th><th scope="col">Discovered</th><th scope="col">Crawled</th><th scope="col">Indexed</th><th scope="col">Exclusions</th><th scope="col">Last crawl</th><th scope="col">Sitemap</th></tr></thead>
          <tbody>${scoreEngineRows}</tbody>
        </table>
      </div>
      <p class="small-note">${esc(scorecard.manual_note || '')}</p>
      ${scoreFamilyRows ? `<h3>By page family</h3>
      <div class="table-wrap" role="region" aria-label="Indexing scorecard by page family" tabindex="0">
        <table class="office-table stack-table">
          <caption>Representative URL inspections by page family</caption>
          <thead><tr><th scope="col">Family</th><th scope="col">Submitted</th><th scope="col">Google inspected</th><th scope="col">Google indexed</th><th scope="col">Google unknown</th><th scope="col">Google last crawl</th><th scope="col">Bing inspected</th><th scope="col">Bing discovered</th><th scope="col">Bing crawled</th><th scope="col">Bing last crawl</th><th scope="col">Yandex</th></tr></thead>
          <tbody>${scoreFamilyRows}</tbody>
        </table>
      </div>` : ''}
    </section>` : '';
  const body = `    <p class="page-kicker">Operations · noindex</p>
    <h1>Search coverage dashboard</h1>
    <p class="page-meta">Weekly snapshot &bull; ${esc(day(data.generated_at))} &bull; Source: ${esc(data.source || 'seed')} &bull; This page is not indexed.</p>
    <p class="page-lede">The dashboard answers one question: are the pages we published actually discoverable, and does anyone arrive? It separates Google Search Console indexing and query data from Bing/IndexNow crawl data and Cloudflare Web Analytics traffic, and records the measurement instead of relying on a screenshot or a memory of a dashboard.</p>

    <div class="study-grid">
      <div class="study-stat"><span class="status-kicker">Clicks (28d)</span><strong>${num(totals.clicks)}</strong><span>${num(totals.impressions)} impressions</span></div>
      <div class="study-stat"><span class="status-kicker">CTR</span><strong>${pct(totals.ctr)}</strong><span>Average position ${(Number(totals.position) || 0).toFixed(1)}</span></div>
      <div class="study-stat"><span class="status-kicker">Priority URLs indexed</span><strong>${indexed}/${urls.length}</strong><span>${unknown} unknown to Google</span></div>
      <div class="study-stat"><span class="status-kicker">Office-query pairs</span><strong>${intent.captured ? `${num(intent.officePairs)}/${num(intent.captured)}` : '—'}</strong><span>${intent.captured ? `${share(intent.officeShare)} land on an office page` : 'Query/page rows not captured'}</span></div>
      <div class="study-stat"><span class="status-kicker">Bing indexed</span><strong>${count(intent.bingIndexed)}</strong><span>${count(bingInbound)} inbound links</span></div>
      <div class="study-stat"><span class="status-kicker">Sitemap</span><strong>${pending ? 'Pending' : (sitemaps.length ? 'Processed' : 'None')}</strong><span>${sitemaps.length} submitted</span></div>
    </div>

    ${issues.length ? `<section class="callout"><h2>Refresh warnings</h2><ul>${issues.map((issue) => `<li>${esc(issue)}</li>`).join('')}</ul><p>The seed data is shown where a request failed. Fix the credential or quota and rerun; do not read a stale dashboard as fresh.</p></section>` : ''}

    <section>
      <h2>Priority URLs</h2>
      <p>The sample covers core pages, all six office hubs, report hubs, the newest report per office and the newest dated views. A page can be submitted without being discovered, crawled or indexed; the scorecard below keeps those states separate.</p>
      ${priorityRows ? `<div class="table-wrap" role="region" aria-label="Search Console URL inspection" tabindex="0">
        <table class="office-table stack-table">
          <caption>Search Console URL Inspection, one row per priority URL</caption>
          <thead><tr><th scope="col">URL</th><th scope="col">Coverage</th><th scope="col">Indexing</th><th scope="col">Last crawl</th><th scope="col">Fetch</th><th scope="col">Verdict</th></tr></thead>
          <tbody>${priorityRows}</tbody>
        </table>
      </div>` : '<p>No URL inspection rows. Run the refresh with Search Console credentials.</p>'}
    </section>

    <section id="indexing-queue">
      <h2>Manual indexing queue</h2>
      <p>These six URLs are the priority set for the 5 December recheck. Google's API can inspect a URL but cannot press <strong>Request indexing</strong>; do that signed in, one URL at a time, after confirming the live page returns 200.</p>
      <div class="table-wrap" role="region" aria-label="Manual indexing queue" tabindex="0">
        <table class="office-table stack-table">
          <caption>Priority URLs awaiting manual indexing</caption>
          <thead><tr><th scope="col">URL</th><th scope="col">Coverage</th><th scope="col">Last crawl</th><th scope="col">Verdict</th></tr></thead>
          <tbody>${queueRows}</tbody>
        </table>
      </div>
      <p class="small-note">Sitemap index resubmitted 28 November 2026 at 12:25 UTC. Pending is expected; judge progress after 5 December, not on submission day.</p>
    </section>

    ${scorecardSection}

    <section id="leading-indicators">
      <h2>Leading indicators</h2>
      <p>These are the weekly measures that move before clicks do. Query/page pairs come from the last 28 days of Search Console data; a pair is one query landing on one page, so a query can appear more than once.</p>
      <div class="table-wrap" role="region" aria-label="Weekly leading indicators" tabindex="0">
        <table class="office-table stack-table">
          <caption>Coverage and intent, current snapshot</caption>
          <thead><tr><th scope="col">Indicator</th><th scope="col">Reading</th><th scope="col">Context</th></tr></thead>
          <tbody>
            <tr><th scope="row">Query/page pairs on office pages</th><td>${intent.captured ? `${num(intent.officePairs)} of ${num(intent.captured)}` : 'Not captured'}</td><td>${intent.captured ? `${num(intent.homepagePairs)} on the homepage, ${num(intent.otherPairs)} elsewhere; ${share(intent.officeShare)} office share` : 'Run with Search Console credentials'}</td></tr>
            <tr><th scope="row">Branded / non-branded clicks</th><td>${intent.brandedClicks == null ? 'Not captured' : `${num(intent.brandedClicks)} / ${num(intent.nonBrandedClicks)}`}</td><td>${intent.brandedClicks == null ? 'No query breakdown in this snapshot' : `${num(intent.brandedImpressions)} / ${num(intent.nonBrandedImpressions)} impressions`}</td></tr>
            <tr><th scope="row">Google-indexed URLs by family</th><td>${familySummary}</td><td>Priority sample; full table above</td></tr>
            <tr><th scope="row">Bing indexed URLs</th><td>${count(intent.bingIndexed)}</td><td>${count(bingInbound)} inbound links; Bing remains a secondary channel</td></tr>
          </tbody>
        </table>
      </div>
      ${officeQueryRows ? `<h3>Office-intent queries landing on the homepage</h3>
      <div class="table-wrap" role="region" aria-label="Office-intent queries landing on the homepage" tabindex="0">
        <table class="office-table stack-table">
          <caption>Queries that should have an office page, 28-day window</caption>
          <thead><tr><th scope="col">Query</th><th scope="col">Impressions</th><th scope="col">Clicks</th><th scope="col">Position</th><th scope="col">Landing page</th></tr></thead>
          <tbody>${officeQueryRows}</tbody>
        </table>
      </div>` : '<p class="small-note">No office-intent query/page rows in this snapshot. The next Search Console refresh fills this table.</p>'}
    </section>

    <section>
      <h2>Queries and pages</h2>
      ${pageRows ? `<div class="table-wrap" role="region" aria-label="Search performance by page" tabindex="0">
        <table class="office-table stack-table">
          <caption>Search Analytics, ${esc(gsc.period ? `${gsc.period.start} to ${gsc.period.end}` : 'last 28 days')}</caption>
          <thead><tr><th scope="col">Page</th><th scope="col">Clicks</th><th scope="col">Impressions</th><th scope="col">CTR</th><th scope="col">Position</th></tr></thead>
          <tbody>${pageRows}</tbody>
        </table>
      </div>` : '<p>No Search Analytics rows in the snapshot.</p>'}
    </section>

    <section>
      <h2>Sitemap status</h2>
      ${sitemapRows ? `<div class="table-wrap" role="region" aria-label="Sitemap status" tabindex="0">
        <table class="office-table stack-table">
          <caption>Submitted sitemaps and their processing state</caption>
          <thead><tr><th scope="col">Sitemap</th><th scope="col">Last submitted</th><th scope="col">State</th><th scope="col">Errors</th><th scope="col">Warnings</th></tr></thead>
          <tbody>${sitemapRows}</tbody>
        </table>
      </div>` : '<p>No sitemap data. Submit /sitemap.xml in Search Console.</p>'}
    </section>

    <section>
      <h2>Bing and IndexNow</h2>
      <p><strong>Status:</strong> ${esc(bing.status || (bing.configured ? 'Connected' : 'Not configured'))}. IndexNow submits new report permalinks, monthly pages and date pages; Google does not consume IndexNow, so this is a complement, not a substitute.</p>
      ${bing.crawlStats ? `<pre class="coverage-json" tabindex="0" role="region" aria-label="Bing crawl statistics">${esc(JSON.stringify(bing.crawlStats, null, 2))}</pre>` : '<p class="small-note">No Bing crawl statistics in this snapshot.</p>'}
${bing.issues && bing.issues.error ? `<p class="small-note">Bing crawl issues request: ${esc(bing.issues.error)}</p>` : ''}
    </section>

    ${cloudflareSection}

    <section>
      <h2>Performance scorecard</h2>
      <p><strong>${esc(perf.profile || 'Lab profile not recorded')}</strong></p>
      <ul class="study-list">
        <li>Before: LCP ${perfBefore.lcp || '—'}s, CLS ${perfBefore.cls ?? '—'}.</li>
        <li>After: LCP ${perfAfter.lcp || '—'}s, CLS ${perfAfter.cls ?? '—'}.</li>
        <li>Mobile: LCP ${perf.mobile && perf.mobile.lcp ? `${perf.mobile.lcp}s` : '—'} on ${esc(perf.mobile && perf.mobile.profile || 'not recorded')}.</li>
        <li>${esc(perf.notes || '')}</li>
      </ul>
    </section>

    <section>
      <h2>What still needs a human</h2>
      <ul class="study-list">
        <li><strong>Request indexing</strong> is a signed-in Search Console action under URL Inspection. The API can inspect a URL; it cannot press the button.</li>
        <li><strong>Search Console sitemap processing</strong> can remain pending for days. Use the status column rather than assuming submission equals indexing.</li>
        <li><strong>Bing</strong> needs a verified site and API key. If that key is absent, the dashboard says so instead of showing an empty success.</li>
        <li><strong>Cloudflare RUM</strong> is sampled field data from browsers that load the beacon; it excludes visitors who block it, so use it for trends rather than absolute totals.</li>
        <li><strong>Core Web Vitals</strong> need field data; the lab number here is a regression guard, not a field measurement.</li>
      </ul>
    </section>

    <section>
      <h2>Refresh</h2>
      <p>Run <code>npm run coverage:dashboard</code> with the credentials listed in the script header, or restrict a run to the sources you have (<code>--sources=cloudflare</code>). Credentials are read from the environment, then from the gitignored <code>.dev.vars</code>/<code>.env</code>. A source without credentials keeps its seeded section and adds a warning above. The weekly workflow writes this dashboard to a run artifact and commits only the JSON snapshot; it is not part of the deployed site.</p>
      <p class="page-nav"><a href="/status">Data status</a> &middot; <a href="/all-pages">All pages</a> &middot; <a href="/reports">Report archive</a></p>
    </section>`;
  const descriptor = pageDescriptor('/search-coverage');
  return spliceChrome(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Search coverage dashboard | Irish Visa Decision Tracker</title>
  <meta name="description" content="Internal weekly Search Console, Bing and Core Web Vitals snapshot for the Irish Visa Decision Tracker.">
  <meta name="robots" content="noindex, follow">
  <link rel="manifest" href="/manifest.json">
  <link rel="icon" href="/icon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="/pages.css">
  <link rel="stylesheet" href="/site-chrome.css">
  <link rel="stylesheet" href="/styles/blueprint.css">
  <link rel="stylesheet" href="/styles/coverage.css">
</head>
<body>
  <!-- site-chrome:start -->
  <!-- site-chrome:end -->
  <main id="main-content" tabindex="-1" class="page">
${body.replace(/[ \t]+$/gm, '')}
  </main>
  <!-- site-footer:start -->
  <!-- site-footer:end -->
  <script src="/scripts/time-mode.js" defer></script>
  <script src="/site-chrome.js" defer></script>
</body>
</html>
`, descriptor);
}

export async function writeCoverageDashboard({ root = ROOT, htmlFile = '', ...options } = {}) {
  const data = await refreshCoverage({ root, ...options });
  const dataFile = path.join(root, 'data', 'search-coverage.json');
  fs.mkdirSync(path.dirname(dataFile), { recursive: true });
  writeJSONIfChanged(dataFile, data);
  // The dashboard is an operational view, not a public page. The monitor
  // workflow asks for it explicitly and uploads it as a run artifact, so the
  // styles are folded into the one file the artifact carries.
  if (htmlFile) {
    fs.mkdirSync(path.dirname(htmlFile), { recursive: true });
    writeFileIfChanged(htmlFile, inlineDashboardAssets(renderCoverageDashboard(data), root));
  }
  return data;
}

/** Fold the dashboard's stylesheets and its two behaviour scripts into one
 *  self-contained file, so a downloaded artifact renders without the site. */
function inlineDashboardAssets(html, root) {
  const sheets = [
    ['/pages.css', 'pages.css'],
    ['/site-chrome.css', 'site-chrome.css'],
    ['/styles/blueprint.css', 'styles/blueprint.css'],
    ['/styles/coverage.css', 'styles/coverage.css'],
  ];
  let out = html;
  for (const [href, file] of sheets) {
    const full = path.join(root, file);
    if (!fs.existsSync(full)) continue;
    const css = fs.readFileSync(full, 'utf8');
    out = out.replace(`<link rel="stylesheet" href="${href}">`, `<style>\n${css}\n</style>`);
  }
  // The artifact is read offline: no site script can run against it, and any
  // relative /scripts URL would 404 next to the downloaded file.
  out = out.replace(/<script src="\/[^"]+"[^>]*><\/script>\s*/g, '');
  return out;
}

function cliOptions(argv = process.argv.slice(2)) {
  const value = (name) => {
    const prefix = `--${name}=`;
    const found = argv.find((arg) => arg.startsWith(prefix));
    return found ? found.slice(prefix.length) : '';
  };
  const days = Math.max(1, Math.min(90, Number(value('days')) || 28));
  const sources = value('sources').split(',').map((name) => name.trim()).filter(Boolean);
  return { days, htmlFile: value('html'), ...(sources.length ? { sources } : {}) };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  writeCoverageDashboard(cliOptions()).then((data) => {
    console.log(`Coverage snapshot written: source=${data.source}, errors=${data.errors.length}.`);
    if (data.errors.length) for (const error of data.errors) console.warn(`Warning: ${error}`);
  }).catch((error) => {
    console.error('Coverage dashboard failed:', error.message);
    process.exit(1);
  });
}
