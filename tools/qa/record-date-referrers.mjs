#!/usr/bin/env node
/**
 * Record the referring URLs of the dated pages before they change status.
 *
 * Item 182 puts the 125 dated pages behind noindex, follow and removes them
 * from the sitemap. Before that change, capture for every dated page the
 * in-site pages that link to it, whether it is in the sitemap, and any search
 * figures already written into the repository. A later check can then tell
 * which page sent a visit to a dated page, and where its search traffic came
 * from before the noindex change.
 *
 *   node tools/qa/record-date-referrers.mjs --write
 *   node tools/qa/record-date-referrers.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { SITE_ORIGIN } from '../build/site-config.mjs';
import { isDatePage, datePageKind } from '../build/date-page-policy.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT_FILE = path.join(ROOT, 'data', 'date-page-referrers.json');
const SITE_HOST = new URL(SITE_ORIGIN).origin;

const readJson = (file, fallback) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
};

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(file, out);
    else if (entry.name.endsWith('.html')) out.push(file);
  }
  return out;
}

function routeOfHtml(distDir, file) {
  const rel = path.relative(distDir, file).split(path.sep).join('/');
  if (rel === 'index.html') return '/';
  if (rel === '404.html' || rel === '404-internal.html') return `/${rel}`;
  return `/${rel.replace(/\.html$/, '').replace(/\/index$/, '')}`;
}

function normaliseHref(href) {
  const raw = String(href || '').trim();
  if (!raw || raw.startsWith('#') || /^(mailto:|tel:|javascript:)/i.test(raw)) return '';
  let url;
  try { url = new URL(raw, SITE_ORIGIN); } catch { return ''; }
  if (url.origin !== SITE_HOST) return '';
  let pathname = url.pathname || '/';
  try { pathname = decodeURIComponent(pathname); } catch { /* keep encoded */ }
  pathname = pathname.replace(/\/+$/, '') || '/';
  if (pathname.endsWith('.html')) pathname = pathname.slice(0, -5) || '/';
  return pathname;
}

/** Search figures already committed in the repository, keyed by route. */
function searchEvidence(root) {
  const evidence = new Map();
  const snapshot = readJson(path.join(root, 'data', 'search-console-baseline-2026-12-12.json'), null);
  if (snapshot && Array.isArray(snapshot.pages)) {
    for (const row of snapshot.pages) {
      if (!row || !row.url || row.impressions == null) continue;
      const route = normaliseHref(row.url);
      if (!route) continue;
      evidence.set(route, {
        source: 'data/search-console-baseline-2026-12-12.json',
        window: `${snapshot.window && snapshot.window.start} to ${snapshot.window && snapshot.window.end}`,
        clicks: row.clicks,
        impressions: row.impressions,
      });
    }
  }
  const baselineFile = path.join(root, 'docs', 'seo-baseline.md');
  if (fs.existsSync(baselineFile)) {
    const text = fs.readFileSync(baselineFile, 'utf8');
    for (const line of text.split(/\r?\n/)) {
      const match = line.match(/^\|\s*(\/[^|]*)\s*\|\s*([\d,]+)\s*\|\s*([\d,]+)\s*\|/);
      if (!match) continue;
      const route = normaliseHref(match[1].trim().split(',')[0]);
      if (!route || evidence.has(route)) continue;
      const clicks = Number(match[2].replace(/,/g, ''));
      const impressions = Number(match[3].replace(/,/g, ''));
      if (!Number.isFinite(clicks) || !Number.isFinite(impressions)) continue;
      evidence.set(route, {
        source: 'docs/seo-baseline.md',
        window: '12 September 2026 to 11 December 2026',
        clicks,
        impressions,
      });
    }
  }
  return evidence;
}

function sitemapRoutes(root) {
  const file = path.join(root, 'sitemap.xml');
  if (!fs.existsSync(file)) return new Set();
  const xml = fs.readFileSync(file, 'utf8');
  // A split tree names child sitemaps in the index; the committed root file is
  // a flat urlset, so read every <loc> that is a page on this host.
  return new Set([...xml.matchAll(/<loc>([^<]+)<\/loc>/g)]
    .map((match) => normaliseHref(match[1]))
    .filter((route) => route && !route.endsWith('.xml')));
}

export function collectDatePageReferrers({ distDir = path.join(ROOT, '.pages-dist'), root = ROOT } = {}) {
  const files = walk(distDir);
  const routeByFile = new Map(files.map((file) => [file, routeOfHtml(distDir, file)]));
  const datePages = [...routeByFile.values()].filter(isDatePage).sort();
  const referrers = new Map(datePages.map((route) => [route, new Set()]));
  for (const file of files) {
    const from = routeByFile.get(file);
    const html = fs.readFileSync(file, 'utf8');
    for (const match of html.matchAll(/\bhref="([^"]+)"/g)) {
      const to = normaliseHref(match[1]);
      if (!to || to === from || !referrers.has(to)) continue;
      referrers.get(to).add(from);
    }
  }
  const inSitemap = sitemapRoutes(root);
  const evidence = searchEvidence(root);
  const pages = {};
  for (const route of datePages) {
    const entry = {
      kind: datePageKind(route),
      in_sitemap: inSitemap.has(route),
      referring_urls: [...referrers.get(route)].sort(),
    };
    if (evidence.has(route)) entry.search = evidence.get(route);
    pages[route] = entry;
  }
  let commit = '';
  try {
    commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  } catch { /* not a git checkout */ }
  const counts = {
    pages: datePages.length,
    decisionDatePages: datePages.filter((route) => datePageKind(route) === 'decision-date').length,
    reportDatePages: datePages.filter((route) => datePageKind(route) === 'report-date').length,
    monthlyArchivePages: datePages.filter((route) => datePageKind(route) === 'monthly-archive').length,
  };
  return {
    version: 1,
    captured_at: new Date().toISOString().slice(0, 10),
    captured_commit: commit,
    reason: 'Recorded before the dated pages changed to noindex, follow and left the sitemap (item 182).',
    method: 'referring_urls lists every in-site page in the built tree that links the dated page with an <a href>. in_sitemap records the committed sitemap before the change. search holds Google Search Console page figures already committed in the repository; no per-URL referral log is committed, so external referrers beyond these search rows are not known.',
    totals: counts,
    pages,
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const distArg = process.argv.find((arg) => arg.startsWith('--dist='));
  const distDir = distArg ? path.resolve(distArg.slice('--dist='.length)) : path.join(ROOT, '.pages-dist');
  const record = collectDatePageReferrers({ distDir, root: ROOT });
  if (process.argv.includes('--write')) {
    fs.writeFileSync(OUT_FILE, `${JSON.stringify(record, null, 2)}\n`);
    console.log(`Date page referrers written: ${record.totals.pages} page(s) (${record.totals.decisionDatePages} decision date, ${record.totals.reportDatePages} report date, ${record.totals.monthlyArchivePages} monthly archive).`);
  } else {
    console.log(`Date page referrers: ${record.totals.pages} page(s), ${Object.values(record.pages).filter((page) => page.in_sitemap).length} in sitemap.`);
  }
}
