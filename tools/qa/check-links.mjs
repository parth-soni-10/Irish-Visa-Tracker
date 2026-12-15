#!/usr/bin/env node
/**
 * Internal link integrity check.
 *
 * Header and footer links are literal strings; a renamed route or a typo
 * currently ships silently. Crawl every page, collect internal hrefs, and
 * request each unique path from a local server (redirects followed).
 *
 *   node tools/qa/check-links.mjs --base http://127.0.0.1:8788
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as cheerio from 'cheerio';
import { PAGES } from '../build/site-chrome.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function argValue(name, fallback) {
  const index = process.argv.indexOf(name);
  return index !== -1 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

const BASE = argValue('--base', process.env.LINKS_BASE_URL || 'http://127.0.0.1:8788').replace(/\/+$/, '');
const CONCURRENCY = Math.max(1, Number(process.env.LINKS_CONCURRENCY || 8) || 8);

/** Run an async worker over every item, with at most `limit` in flight. The
 *  results keep the input order, so the failure list stays deterministic. */
export async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const index = next;
      next += 1;
      if (index >= items.length) return;
      results[index] = await worker(items[index], index);
    }
  });
  await Promise.all(runners);
  return results;
}

function internalTarget(href) {
  if (!href || !href.startsWith('/') || href.startsWith('//')) return null;
  const withoutHash = href.split('#')[0].split('?')[0];
  if (!withoutHash) return null;
  return withoutHash;
}

async function main() {
  const pages = PAGES.filter((page) => fs.existsSync(path.join(ROOT, page.file)));
  const links = new Map();

  for (const page of pages) {
    const html = fs.readFileSync(path.join(ROOT, page.file), 'utf8');
    const $ = cheerio.load(html);
    // injectHomeLatestReports rewrites this list from the report archive at
    // build time, so the checked-in copy is always one build behind and would
    // report yesterday's permalink as a broken link. It only links pages the
    // build actually emitted, so leave it out of the static crawl.
    $('ul[data-latest-official-list]').remove();
    $('a[href]').each((_, element) => {
      const target = internalTarget($(element).attr('href'));
      if (!target) return;
      if (!links.has(target)) links.set(target, new Set());
      links.get(target).add(page.file);
    });
  }

  const failures = [];
  const targets = [...links.keys()].sort();

  // Fetch in small batches instead of one at a time. The CI chrome gate is the
  // long pole before a data merge, and this check was 200+ serial requests.
  // Every target is still requested and every failure is still reported.
  const results = await mapLimit(targets, CONCURRENCY, async (target) => {
    try {
      const response = await fetch(BASE + target, { redirect: 'follow' });
      return response.status >= 400
        ? `${target}: HTTP ${response.status} (linked from ${[...links.get(target)].join(', ')})`
        : null;
    } catch (error) {
      return `${target}: request failed (${error.message})`;
    }
  });
  for (const failure of results) {
    if (failure) failures.push(failure);
  }

  // A skip link that points at a missing id is just as broken as a missing page.
  for (const page of pages) {
    const html = fs.readFileSync(path.join(ROOT, page.file), 'utf8');
    const $ = cheerio.load(html);
    $('a.skip-link').each((_, element) => {
      const href = $(element).attr('href') || '';
      if (!href.startsWith('#')) return;
      const id = href.slice(1);
      if (!$(`[id="${id}"]`).length) failures.push(`${page.file}: skip link targets #${id}, which does not exist`);
    });
  }

  if (failures.length) {
    console.error(failures.join('\n'));
    console.error(`${failures.length} internal link problem(s) found.`);
    process.exitCode = 1;
    return;
  }

  console.log(`Internal links OK: ${targets.length} unique target(s) across ${pages.length} page(s).`);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((error) => {
    console.error('Link check failed: ' + error.message);
    process.exitCode = 1;
  });
}
