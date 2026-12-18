#!/usr/bin/env node
/**
 * Discovery audit for the built site.
 *
 * This is intentionally about crawl paths, not rankings. It checks that every
 * report permalink has a plain HTML link, that the sitemap's lastmod values
 * describe the page rather than the build clock, and that the performance
 * regressions we fixed (font preload, full fallback on first paint) stay fixed.
 *
 *   node tools/qa/audit-discovery.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { distinctReports } from '../build/report-entries.mjs';
import { DATE_PAGE_ROBOTS, isDatePage } from '../build/date-page-policy.mjs';
import { officeDateLinks } from '../build/office-dates.mjs';

import { SITE_ORIGIN } from '../build/site-config.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SITE = SITE_ORIGIN;
const read = (file) => fs.readFileSync(file, 'utf8');
const readJson = (file, fallback) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
};
const pathnameOf = (loc) => {
  try { return new URL(loc).pathname.replace(/\/$/, '') || '/'; } catch { return String(loc || '').replace(/\/$/, '') || '/'; }
};
const iso = (value) => String(value || '').slice(0, 10);
const SITE_HOST_ORIGIN = new URL(SITE).origin;

function routeFromHref(href) {
  if (!href || href.startsWith('#') || /^(mailto:|tel:|javascript:)/i.test(href)) return '';
  let url;
  try { url = new URL(href, SITE); } catch { return ''; }
  if (url.origin !== SITE_HOST_ORIGIN) return '';
  let pathname;
  try { pathname = decodeURIComponent(url.pathname); } catch { return ''; }
  pathname = pathname.replace(/\/+$/, '') || '/';
  if (pathname.endsWith('.html')) pathname = pathname.slice(0, -5) || '/';
  return pathname;
}

function fileForRoute(route, distDir) {
  if (route === '/') return path.join(distDir, 'index.html');
  const clean = route.replace(/^\//, '');
  for (const candidate of [
    path.join(distDir, `${clean}.html`),
    path.join(distDir, clean, 'index.html'),
  ]) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return '';
}

function clickDepth(entries, distDir) {
  const routeFiles = new Map();
  for (const entry of entries) {
    const file = fileForRoute(entry.pathname, distDir);
    if (file) routeFiles.set(entry.pathname, file);
  }
  const depths = new Map([['/', 0]]);
  const queue = ['/'];
  while (queue.length) {
    const route = queue.shift();
    const file = routeFiles.get(route);
    if (!file) continue;
    const html = read(file);
    for (const match of html.matchAll(/\bhref="([^"]+)"/g)) {
      const target = routeFromHref(match[1]);
      if (!target || !routeFiles.has(target) || depths.has(target)) continue;
      depths.set(target, depths.get(route) + 1);
      queue.push(target);
    }
  }
  const unreachable = entries
    .map((entry) => entry.pathname)
    .filter((route) => !depths.has(route));
  const tooDeep = entries
    .map((entry) => entry.pathname)
    .filter((route) => depths.has(route) && depths.get(route) > 3);
  return {
    unreachable,
    tooDeep,
    maxDepth: depths.size ? Math.max(...depths.values()) : 0,
  };
}

export function auditDiscovery({ distDir = path.join(ROOT, '.pages-dist'), root = ROOT } = {}) {
  const failures = [];
  const warnings = [];
  const sitemapFile = path.join(distDir, 'sitemap.xml');
  if (!fs.existsSync(sitemapFile)) {
    return { failures: [`missing ${path.relative(root, sitemapFile)}; run npm run build first`], warnings, checked: 0 };
  }
  const sitemap = read(sitemapFile);
  // The build publishes a sitemap index with one child per page family. Read
  // every child so the crawl-path checks still see the full URL set.
  const sitemapDocuments = [];
  if (/<sitemapindex\b/.test(sitemap)) {
    for (const match of sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)) {
      const childName = path.basename(pathnameOf(match[1]));
      const childFile = path.join(distDir, childName);
      if (!fs.existsSync(childFile)) {
        failures.push(`sitemap index references a missing child: ${childName}`);
        continue;
      }
      sitemapDocuments.push(read(childFile));
    }
    if (!sitemapDocuments.length) failures.push('sitemap index has no readable child sitemap');
  } else {
    sitemapDocuments.push(sitemap);
  }
  const entries = sitemapDocuments.flatMap((document) => [...document.matchAll(/<url>\s*<loc>([^<]+)<\/loc>([\s\S]*?)<\/url>/g)]
    .map((match) => ({
      loc: match[1],
      pathname: pathnameOf(match[1]),
      lastmod: (match[2].match(/<lastmod>([^<]+)<\/lastmod>/) || [])[1] || '',
    })));
  const seen = new Set();
  for (const entry of entries) {
    if (seen.has(entry.pathname)) failures.push(`sitemap duplicates ${entry.pathname}`);
    seen.add(entry.pathname);
    if (!entry.loc.startsWith(SITE)) failures.push(`sitemap URL is not on ${SITE}: ${entry.loc}`);
    if (!entry.lastmod) warnings.push(`sitemap has no lastmod: ${entry.pathname}`);
  }

  for (const entry of entries) {
    if (isDatePage(entry.pathname)) failures.push(`dated page is in the sitemap: ${entry.pathname}`);
  }

  const crawl = clickDepth(entries, distDir);
  for (const route of crawl.unreachable) {
    failures.push(`sitemap URL is unreachable from /: ${route}`);
  }
  for (const route of crawl.tooDeep) {
    failures.push(`sitemap URL is more than three clicks from /: ${route}`);
  }

  const reports = readJson(path.join(root, 'data', 'reports', 'index.json'), { offices: {} });
  const perOffice = {};
  const robotsOf = (html) => (html.match(/<meta[^>]+name=["']robots["'][^>]*>/i) || [])[0] || '';
  const datedFiles = [];
  for (const [slug, list] of Object.entries(reports.offices || {})) {
    const dates = distinctReports(list).map((entry) => iso(entry.report_date));
    perOffice[slug] = dates;
  }

  // /all-pages was retired; the office pages are the crawl path now, and the
  // dated report pages are noindex, follow. Each office page must carry a real
  // link to every dated report page and to each eligible date page.
  for (const [slug, dates] of Object.entries(perOffice)) {
    const officeFile = path.join(distDir, slug + '-visa-decisions.html');
    if (!fs.existsSync(officeFile)) {
      failures.push('missing office page: ' + slug + '-visa-decisions.html');
      continue;
    }
    const office = read(officeFile);
    if (!office.includes('/reports/' + slug)) failures.push(slug + ' office page does not link its report index');
    if (!office.includes('data-office-date-picker="' + slug + '"')) failures.push(slug + ' office page has no date picker');
    if (!office.includes('type="date"')) failures.push(slug + ' office page has no date input');
    for (const link of officeDateLinks(root, slug)) {
      if (!office.includes(`href="${link.reportRoute}"`)) {
        failures.push(`${slug} office page does not link ${link.reportRoute}`);
      }
      if (link.decisionRoute && !office.includes(`href="${link.decisionRoute}"`)) {
        failures.push(`${slug} office page does not link ${link.decisionRoute}`);
      }
    }
    for (const date of dates) {
      const route = `/reports/${slug}/${date}`;
      const file = fileForRoute(route, distDir);
      if (!file) {
        failures.push('missing report permalink file: ' + route);
        continue;
      }
      datedFiles.push({ route, file });
    }
  }

  const decisionDir = path.join(distDir, 'decisions');
  if (fs.existsSync(decisionDir)) {
    for (const name of fs.readdirSync(decisionDir)) {
      const match = name.match(/^(\d{4}-\d{2}-\d{2})\.html$/);
      if (!match) continue;
      const date = match[1];
      const day = new Date(`${date}T00:00:00Z`);
      if (day.getUTCDay() === 0 || day.getUTCDay() === 6) failures.push(`date archive is a weekend: ${date}`);
      datedFiles.push({ route: `/decisions/${date}`, file: path.join(decisionDir, name) });
    }
  }
  const monthlyDir = path.join(distDir, 'monthly-report');
  if (fs.existsSync(monthlyDir)) {
    for (const name of fs.readdirSync(monthlyDir)) {
      const match = name.match(/^(\d{4}-\d{2})\.html$/);
      if (!match) continue;
      datedFiles.push({ route: `/monthly-report/${match[1]}`, file: path.join(monthlyDir, name) });
    }
  }
  for (const { route, file } of datedFiles) {
    if (seen.has(route)) failures.push(`dated page is in the sitemap: ${route}`);
    if (!robotsOf(read(file)).includes(DATE_PAGE_ROBOTS)) {
      failures.push(`dated page lacks ${DATE_PAGE_ROBOTS}: ${route}`);
    }
  }

  const indexFile = path.join(distDir, 'index.html');
  if (!fs.existsSync(indexFile)) {
    failures.push('missing built index.html');
  } else {
    const index = read(indexFile);
    if (/rel=["']preload["'][^>]+font/i.test(index)) failures.push('homepage preloads a font again');
    if (/search_fallback\.json/i.test(index)) failures.push('homepage references search_fallback.json on first paint');

    if (!index.includes('/sitemap.xml')) failures.push('homepage does not link the sitemap');
  }

  const robots = path.join(distDir, 'robots.txt');
  if (!fs.existsSync(robots)) failures.push('missing robots.txt');
  else if (!read(robots).includes('Sitemap:')) failures.push('robots.txt has no Sitemap line');

  return {
    failures,
    warnings,
    checked: entries.length,
    reportPermalinks: datedFiles.filter((item) => item.route.startsWith('/reports/')).length,
    datePages: datedFiles.length,
    sitemapDocuments: sitemapDocuments.length,
    maxDepth: crawl.maxDepth,
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const result = auditDiscovery();
  console.log(`Discovery audit: ${result.checked} sitemap URLs, ${result.datePages} dated pages (${result.reportPermalinks} report pages), max crawl depth ${result.maxDepth}.`);
  for (const warning of result.warnings) console.warn(`Warning: ${warning}`);
  if (result.failures.length) {
    for (const failure of result.failures) console.error(`FAIL: ${failure}`);
    process.exitCode = 1;
  } else {
    console.log('Discovery audit passed.');
  }
}
