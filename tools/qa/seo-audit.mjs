#!/usr/bin/env node
/**
 * SEO and content audit for the built tree.
 *
 * It fails on the things a search engine will punish and a reader will notice:
 * duplicate titles/descriptions, a missing canonical, an image without alt text,
 * hreflang duplicates, and a noindex page still listed in the sitemap. Thin
 * copy, title length and description length are warnings for a human review,
 * not build failures.
 *
 *   node tools/qa/seo-audit.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(file, out);
    else if (entry.name.endsWith('.html')) out.push(file);
  }
  return out;
}

const textOf = (html) => html
  .replace(/<script\b[\s\S]*?<\/script[^>]*>/gi, ' ')
  .replace(/<style\b[\s\S]*?<\/style[^>]*>/gi, ' ')
  .replace(/<[^>]+>/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

// A page can promise recency ("today", "this month") or carry a fixed date,
// but not both: the date is frozen when the page is built and disagrees with
// the promise as soon as the index serves the page a day later. This is the
// homepage regression: "Today" in the title, a file date in the description.
// Full names first, then abbreviations, each anchored to the whole token: a
// prefix match would read "decisions" as "Dec" and treat "Decisions 2026" as
// a date.
const MONTH = '(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\\.?';
const FIXED_DATE = new RegExp(
  `\\b\\d{1,2}\\s+${MONTH}\\s+\\d{4}\\b|\\b${MONTH}\\s+\\d{4}\\b|\\b\\d{4}-\\d{2}-\\d{2}\\b`,
  'i',
);
const RECENCY = /\b(today|tonight|this month|this week|right now|currently|current)\b/i;

// Compare snippet wording, not its data: two offices can legitimately share a
// reporting period or a count, so month names and numbers are dropped before a
// shared run is measured. What is left is the sentence the page reuses.
const DATE_WORD = /^(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)$/;
const wordsOf = (value) => value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ')
  .filter(Boolean)
  // Keep a break where a count or month was: deleting the token would join the
  // words on either side into a run the page never wrote.
  .map((word) => (/^\d+$/.test(word) || DATE_WORD.test(word) ? null : word));

/** Longest run of consecutive words two snippets share, and the shared words. */
function sharedRun(a, b) {
  let best = 0;
  let end = 0;
  const row = new Array(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = b.length; j >= 1; j -= 1) {
      row[j] = a[i - 1] && a[i - 1] === b[j - 1] ? row[j - 1] + 1 : 0;
      if (row[j] > best) { best = row[j]; end = i; }
    }
  }
  return { length: best, phrase: a.slice(end - best, end).filter(Boolean).join(' ') };
}

/** The longest run across every description variant a page carries. */
function maxSharedRun(a, b) {
  let best = { length: 0, phrase: '' };
  for (const left of a) {
    for (const right of b) {
      const run = sharedRun(left, right);
      if (run.length > best.length) best = run;
    }
  }
  return best;
}

// Date-permalink pages are deliberately templated (one page per report date),
// so they are not near-duplicates of each other for this check.
const isArchivePage = (file) => /^(?:decisions|monthly-report)\/[^/]+\.html$/.test(file)
  || /^reports\/[^/]+\/\d{4}-\d{2}-\d{2}\.html$/.test(file);

export function auditSeo(distDir = path.join(ROOT, '.pages-dist')) {
  const failures = [];
  const warnings = [];
  const pages = walk(distDir).map((file) => {
    const html = fs.readFileSync(file, 'utf8');
    const route = `/${path.relative(distDir, file).split(path.sep).join('/')}`
      .replace(/\/index\.html$/, '/')
      .replace(/\.html$/, '');
    const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '';
    const description = (html.match(/<meta[^>]+name="description"[^>]+content="([^"]*)"/i) || [])[1] || '';
    const ogTitle = (html.match(/<meta[^>]+property="og:title"[^>]+content="([^"]*)"/i) || [])[1] || '';
    const ogDescription = (html.match(/<meta[^>]+property="og:description"[^>]+content="([^"]*)"/i) || [])[1] || '';
    const twitterTitle = (html.match(/<meta[^>]+name="twitter:title"[^>]+content="([^"]*)"/i) || [])[1] || '';
    const twitterDescription = (html.match(/<meta[^>]+name="twitter:description"[^>]+content="([^"]*)"/i) || [])[1] || '';
    const canonical = (html.match(/<link[^>]+rel="canonical"[^>]+href="([^"]*)"/i) || [])[1] || '';
    const robots = (html.match(/<meta[^>]+name="robots"[^>]+content="([^"]*)"/i) || [])[1] || '';
    const hreflang = [...html.matchAll(/<link[^>]+hreflang="([^"]+)"/gi)].map((match) => match[1]);
    const images = [...html.matchAll(/<img\b[^>]*>/gi)].map((match) => match[0]);
    const reviewed = (html.match(/Last reviewed:[^<]*<time[^>]+datetime="([^"]+)"/i) || [])[1] || '';
    const genericAnchors = [...html.matchAll(/<a\b[^>]*>([^<]{0,30})<\/a>/gi)]
      .filter((match) => /^(here|read more|click here|learn more|more)$/i.test(match[1].trim())).length;
    const rel = path.relative(distDir, file).split(path.sep).join('/');
    const archiveLinks = [...new Set([...html.matchAll(/href="(\/decisions\/\d{4}-\d{2}-\d{2}|\/reports\/[a-z0-9-]+\/\d{4}-\d{2}-\d{2})"/gi)].map((match) => match[1]))];
    const titleWords = wordsOf(title).slice(0, 5);
    return {
      file: rel,
      route,
      title: textOf(title),
      description,
      ogTitle,
      ogDescription,
      twitterTitle,
      twitterDescription,
      descriptionWords: [description, ogDescription, twitterDescription].map(wordsOf).filter((words) => words.length),
      titleKey: titleWords.length === 5 && titleWords.every(Boolean) ? titleWords.join(' ') : '',
      archiveLinks,
      archive: isArchivePage(rel),
      canonical,
      noindex: /noindex/i.test(robots),
      hreflang,
      images,
      reviewed,
      genericAnchors,
      textLength: textOf(html).length,
    };
  });

  const sitemapFile = path.join(distDir, 'sitemap.xml');
  const sitemap = fs.existsSync(sitemapFile) ? fs.readFileSync(sitemapFile, 'utf8') : '';
  const sitemapRoutes = new Set([...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => {
    try { return new URL(match[1]).pathname.replace(/\/$/, '') || '/'; } catch { return ''; }
  }));

  const titles = new Map();
  const descriptions = new Map();
  for (const page of pages) {
    const errorPage = /^404(?:-internal)?\.html$/.test(page.file);
    if (!page.title) failures.push(`${page.file}: missing title`);
    if (!page.description) failures.push(`${page.file}: missing description`);
    if (!errorPage && !page.canonical) failures.push(`${page.file}: missing canonical`);
    if (page.title && !errorPage) {
      const key = page.title.toLowerCase();
      if (titles.has(key)) failures.push(`${page.file}: duplicate title with ${titles.get(key)}`);
      else titles.set(key, page.file);
      if (page.title.length < 20 || page.title.length > 70) warnings.push(`${page.file}: title is ${page.title.length} chars`);
    }
    const snippets = [
      ['title', page.title],
      ['description', page.description],
      ['og:title', page.ogTitle],
      ['og:description', page.ogDescription],
      ['twitter:title', page.twitterTitle],
      ['twitter:description', page.twitterDescription],
    ].filter(([, value]) => value);
    const claim = snippets.find(([, value]) => RECENCY.test(value));
    if (claim) {
      const [claimField, claimText] = claim;
      const word = claimText.match(RECENCY)[0];
      for (const [field, value] of snippets) {
        const date = value.match(FIXED_DATE);
        if (date) failures.push(`${page.file}: ${claimField} promises "${word}" but ${field} carries the fixed date "${date[0]}"`);
      }
    }
    if (page.description && !errorPage) {
      const key = page.description.toLowerCase();
      if (descriptions.has(key)) failures.push(`${page.file}: duplicate description with ${descriptions.get(key)}`);
      else descriptions.set(key, page.file);
      if (page.description.length < 45 || page.description.length > 155) warnings.push(`${page.file}: description is ${page.description.length} chars`);
    }
    for (const image of page.images) {
      if (!/\balt=/.test(image)) failures.push(`${page.file}: image without alt`);
    }
    if (page.noindex && sitemapRoutes.has(page.route)) {
      failures.push(`${page.file}: noindex but listed in sitemap`);
    }
    if (page.hreflang.length) {
      const unique = new Set(page.hreflang);
      if (unique.size !== page.hreflang.length) failures.push(`${page.file}: duplicate hreflang value`);
      if (!unique.has('x-default')) warnings.push(`${page.file}: hreflang has no x-default`);
    }
    if (page.genericAnchors) warnings.push(`${page.file}: ${page.genericAnchors} generic anchor(s)`);
    if (page.reviewed) {
      const ageDays = (Date.now() - Date.parse(page.reviewed)) / 86400000;
      if (Number.isFinite(ageDays) && ageDays > 365) warnings.push(`${page.file}: last reviewed ${Math.round(ageDays)} days ago`);
    }
    if (page.textLength < 400) warnings.push(`${page.file}: thin page (${page.textLength} chars)`);
  }

  // Two pages that repeat the same sentence target one phrase with two URLs.
  // Counts and months are removed first, so sharing a reporting period is not
  // enough; a run of ten remaining words is a copied sentence, not vocabulary.
  // Every description variant counts: a copied OG or Twitter description is
  // the same problem as a copied meta description.
  const indexable = pages.filter((page) => !page.noindex && !page.archive && page.description);
  const titlePrefixes = new Map();
  for (const page of indexable) {
    if (!page.titleKey) continue;
    if (titlePrefixes.has(page.titleKey)) {
      failures.push(`${page.file}: title shares a five-word prefix with ${titlePrefixes.get(page.titleKey)}: "${page.titleKey}"`);
    } else titlePrefixes.set(page.titleKey, page.file);
  }
  // Two archive hubs that link the same leaves are one archive with two URLs.
  // Only pages whose title declares that job count: a study or a change edition
  // may cite the same report pages for a different question. Office archives
  // are allowed to hold a subset of the all-reports hub; only a near-complete
  // copy of the larger set fails.
  const archiveIntent = /(?:archive|index|by date|by month|reports by)/i;
  const hubs = indexable.filter((page) => page.archiveLinks.length >= 10 && archiveIntent.test(page.title));
  for (let i = 0; i < hubs.length; i += 1) {
    for (let j = i + 1; j < hubs.length; j += 1) {
      const other = new Set(hubs[j].archiveLinks);
      const shared = hubs[i].archiveLinks.filter((href) => other.has(href)).length;
      const ratio = shared / Math.max(hubs[i].archiveLinks.length, hubs[j].archiveLinks.length);
      if (ratio >= 0.8) {
        failures.push(`${hubs[i].file}: links ${shared} of ${hubs[i].archiveLinks.length} archived pages also linked by ${hubs[j].file}`);
      }
    }
  }
  const reported = new Set();
  for (let i = 0; i < indexable.length; i += 1) {
    for (let j = i + 1; j < indexable.length; j += 1) {
      if (reported.has(indexable[i].file)) break;
      const { length, phrase } = maxSharedRun(indexable[i].descriptionWords, indexable[j].descriptionWords);
      if (length >= 10) {
        reported.add(indexable[i].file);
        failures.push(`${indexable[i].file}: description shares ${length} words with ${indexable[j].file}: "${phrase}"`);
      }
    }
  }

  return { pages: pages.length, failures, warnings };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { pages, failures, warnings } = auditSeo();
  console.log(`SEO audit: ${pages} page(s), ${failures.length} failure(s), ${warnings.length} warning(s).`);
  for (const warning of warnings.slice(0, 30)) console.warn(`warn ${warning}`);
  for (const failure of failures) console.error(`FAIL ${failure}`);
  if (failures.length) process.exit(1);
}
