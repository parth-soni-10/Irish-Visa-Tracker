#!/usr/bin/env node
/**
 * Build the plain HTML index at /all-pages.
 *
 * The page lists every URL in the sitemap, grouped by page family and labelled
 * with the page's own title. It is a crawl path for readers and search engines
 * that do not read XML, not a second copy of any content. The shell is a normal
 * registered page, so it carries the same header, footer and asset versions as
 * every other page.
 *
 *   node tools/build/html-index.mjs --write
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { SITE_ORIGIN } from './site-config.mjs';
import { sitemapFamily } from './sitemap-index.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const GROUPS = [
  ['offices', 'Office pages'],
  ['pages', 'Guides, data and status'],
  ['decisions', 'Date archive'],
  ['reports', 'Dated reports'],
];

const escapeHtml = (value) => String(value)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

function fileForRoute(distDir, pathname) {
  if (pathname === '/') return path.join(distDir, 'index.html');
  const clean = pathname.replace(/^\//, '');
  for (const candidate of [path.join(distDir, `${clean}.html`), path.join(distDir, clean, 'index.html')]) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return '';
}

function titleFor(distDir, pathname) {
  const file = fileForRoute(distDir, pathname);
  if (!file) return pathname;
  const html = fs.readFileSync(file, 'utf8');
  const title = (html.match(/<title>([^<]*)<\/title>/) || [])[1] || '';
  return title.split(' — ')[0].split(' | ')[0].trim() || pathname;
}

export function buildHtmlIndex({ root = ROOT, distDir }) {
  const shellFile = path.join(distDir, 'page-index.html');
  const sourceShell = fs.existsSync(shellFile) ? shellFile : path.join(root, 'page-index.html');
  if (!fs.existsSync(sourceShell)) return { listed: 0, reason: 'page-index.html is missing' };
  const sitemapFile = path.join(distDir, 'sitemap.xml');
  if (!fs.existsSync(sitemapFile)) return { listed: 0, reason: 'sitemap.xml is missing' };
  let sitemap = fs.readFileSync(sitemapFile, 'utf8');
  const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
  const seen = new Set();
  const groups = new Map(GROUPS.map(([key]) => [key, []]));
  for (const loc of locs) {
    let pathname;
    try { pathname = new URL(loc).pathname.replace(/\/+$/, '') || '/'; } catch { continue; }
    if (pathname === '/page-index' || seen.has(pathname)) continue;
    seen.add(pathname);
    groups.get(sitemapFamily(pathname))?.push({ pathname, title: titleFor(distDir, pathname) });
  }
  const sections = GROUPS.map(([key, label]) => {
    const items = groups.get(key) || [];
    if (!items.length) return '';
    items.sort((left, right) => left.title.localeCompare(right.title));
    const list = items
      .map((item) => `      <li><a href="${escapeHtml(item.pathname)}">${escapeHtml(item.title)}</a></li>`)
      .join('\n');
    return `    <section>\n      <h2>${escapeHtml(label)}</h2>\n      <ul class="all-pages-list">\n${list}\n      </ul>\n    </section>`;
  }).filter(Boolean).join('\n');
  const shell = fs.readFileSync(sourceShell, 'utf8');
  if (!/<!-- html-index:start -->[\s\S]*?<!-- html-index:end -->/.test(shell)) {
    throw new Error('page-index.html has no html-index markers');
  }
  const built = shell.replace(
    /<!-- html-index:start -->[\s\S]*?<!-- html-index:end -->/,
    `<!-- html-index:start -->\n${sections}\n    <!-- html-index:end -->`,
  );
  fs.writeFileSync(path.join(distDir, 'page-index.html'), built);

  const self = `${SITE_ORIGIN.replace(/\/+$/, '')}/page-index`;
  if (!locs.includes(self)) {
    const entry = `  <url>\n    <loc>${self}</loc>\n    <lastmod>${new Date().toISOString().slice(0, 10)}</lastmod>\n  </url>`;
    sitemap = sitemap.replace('</urlset>', `${entry}\n</urlset>`);
    fs.writeFileSync(sitemapFile, sitemap);
  }
  return { listed: seen.size };
}

if (path.resolve(process.argv[1] || '') === fileURLToPath(import.meta.url) && process.argv.includes('--write')) {
  const result = buildHtmlIndex({ distDir: path.resolve(ROOT, '.pages-dist') });
  console.log(`HTML index: ${result.listed} page(s)${result.reason ? ` (${result.reason})` : ''}.`);
}
