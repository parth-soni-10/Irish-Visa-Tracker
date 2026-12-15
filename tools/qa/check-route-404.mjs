#!/usr/bin/env node
/**
 * Canonical-URL 404 check.
 *
 * Reads the production sitemap index, every child sitemap, and fetches each
 * canonical URL once. A 404 or 5xx on a URL the sitemap advertises is a broken
 * promise to a search engine and to a reader, so it fails the monitor.
 *
 *   MONITOR_BASE_URL=https://irishvisaupdatetracker.pages.dev node tools/qa/check-route-404.mjs
 */

const BASE = String(process.env.MONITOR_BASE_URL || 'https://irishvisaupdatetracker.pages.dev')
  .replace(/\/+$/, '');
const CONCURRENCY = 8;
const TIMEOUT_MS = 15000;

function locs(xml) {
  return [...String(xml).matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1].trim());
}

async function fetchText(url) {
  const response = await fetch(url, {
    headers: { Accept: 'application/xml,text/xml,*/*' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`${url} -> HTTP ${response.status}`);
  return response.text();
}

async function collectCanonicalUrls() {
  const index = await fetchText(`${BASE}/sitemap.xml`);
  if (!/<sitemapindex\b/.test(index)) return locs(index);
  const urls = new Set();
  for (const child of locs(index)) {
    const xml = await fetchText(child);
    for (const loc of locs(xml)) urls.add(loc);
  }
  return [...urls];
}

async function check(url) {
  try {
    const response = await fetch(url, {
      redirect: 'follow',
      headers: { Accept: 'text/html,application/xml,*/*' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.status === 404 || response.status >= 500) {
      return { url, status: response.status, ok: false };
    }
    return { url, status: response.status, ok: true };
  } catch (error) {
    return { url, status: 0, ok: false, error: error.message };
  }
}

const urls = await collectCanonicalUrls();
if (!urls.length) {
  console.error('route-404: the sitemap has no URLs');
  process.exit(1);
}

const failures = [];
let checked = 0;
for (let index = 0; index < urls.length; index += CONCURRENCY) {
  const batch = urls.slice(index, index + CONCURRENCY);
  const results = await Promise.all(batch.map(check));
  checked += results.length;
  for (const result of results) {
    if (!result.ok) failures.push(result);
  }
}

console.log(JSON.stringify({ checked, failures: failures.length }));
for (const failure of failures.slice(0, 20)) {
  console.error(`route-404: ${failure.url} -> ${failure.status || failure.error}`);
}
if (failures.length) process.exit(1);
