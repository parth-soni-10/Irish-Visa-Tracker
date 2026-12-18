import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = 'https://irishvisaupdatetracker.pages.dev';
// Compare the parsed origin, never a string prefix: a lookalike host such as
// https://irishvisaupdatetracker.pages.dev.example.com must not pass.
const SITE_ORIGIN = new URL(SITE).origin;
const MAX_CLICKS = 3;

function isSiteUrl(value) {
  try {
    return new URL(value).origin === SITE_ORIGIN;
  } catch {
    return false;
  }
}

// Every page the sitemap publishes, as a path from the root.
function sitemapPaths() {
  const xml = fs.readFileSync(path.join(ROOT, 'sitemap.xml'), 'utf8');
  return [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)]
    .map((match) => match[1].trim())
    .filter(isSiteUrl)
    .map((loc) => new URL(loc).pathname.replace(/\/$/, '') || '/');
}

// The file a path is served from, if the repository holds it.
function fileFor(route) {
  const clean = route.split('?')[0].split('#')[0];
  const candidates = clean.endsWith('.html')
    ? [clean.slice(1)]
    : [`${clean.slice(1)}.html`, `${clean.slice(1)}/index.html`, clean.slice(1)];
  return candidates.find((candidate) => candidate && fs.existsSync(path.join(ROOT, candidate))) || null;
}

function linksIn(file) {
  const html = fs.readFileSync(path.join(ROOT, file), 'utf8');
  const found = new Set();
  for (const match of html.matchAll(/href=("|')([^"']+)\1/g)) {
    let href = match[2].trim();
    if (isSiteUrl(href)) href = new URL(href).pathname || '/';
    if (!href.startsWith('/') || href.startsWith('//')) continue;
    href = href.split('?')[0].split('#')[0];
    if (!href || href.startsWith('/data/') || /\.[a-z0-9]+$/i.test(href) && !href.endsWith('.html')) continue;
    const file = fileFor(href);
    if (file) found.add(file);
  }
  return found;
}

test(`every sitemap page is within ${MAX_CLICKS} clicks of the home page`, () => {
  const start = 'index.html';
  const depth = new Map([[start, 0]]);
  const queue = [start];
  while (queue.length) {
    const file = queue.shift();
    const next = depth.get(file) + 1;
    for (const linked of linksIn(file)) {
      if (depth.has(linked)) continue;
      depth.set(linked, next);
      queue.push(linked);
    }
  }

  const missing = [];
  let deepest = { route: '/', depth: 0 };
  for (const route of sitemapPaths()) {
    const file = fileFor(route);
    if (!file) continue;
    const clicks = depth.get(file);
    if (clicks === undefined) {
      missing.push(route);
      continue;
    }
    if (clicks > deepest.depth) deepest = { route, depth: clicks };
  }
  assert.deepEqual(missing, [], `unreachable from the home page: ${missing.join(', ')}`);
  assert.ok(deepest.depth <= MAX_CLICKS,
    `deepest page is ${deepest.route} at ${deepest.depth} clicks (limit ${MAX_CLICKS})`);
  console.log(`Deepest page from home: ${deepest.route} at ${deepest.depth} clicks.`);
});
