import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { buildGrowthPages } from '../tools/build/growth-pages.mjs';
import { LEGACY_REDIRECTS } from '../functions/_lib/core/_router-shared.js';
import { MIN_SAMPLE } from '../tools/data/decision-periods.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');

test('/my-place keeps historic counts and drops median and share-decided wording', () => {
  const html = read('my-place.html');
  const script = read('scripts/my-place.js');
  for (const source of [html, script]) {
    assert.doesNotMatch(source, /median/i);
    assert.doesNotMatch(source, /share decided/i);
    assert.doesNotMatch(source, /share of applications decided/i);
  }
  assert.match(html, /Approved share/);
  assert.match(html, /Not enough data for this period yet/);
  assert.match(html, new RegExp(`${MIN_SAMPLE} stored decision records`));
  assert.match(html, /not a prediction or advice/i);
  assert.match(html, /Historic/);
  assert.doesNotMatch(html, /href="\/decision-time-trends"/);
});

test('/decision-time-trends is retired and redirects to /monthly-report', () => {
  assert.equal(fs.existsSync(path.join(ROOT, 'decision-time-trends.html')), false);
  const sitemap = read('sitemap.xml');
  assert.doesNotMatch(sitemap, /decision-time-trends/);
  assert.doesNotMatch(read('index.html'), /href="\/decision-time-trends"/);
  assert.doesNotMatch(read('tools/build/site-chrome.mjs'), /decision-time-trends/);
  assert.doesNotMatch(read('tools/build/deploy-config.mjs'), /decision-time-trends/);
  assert.doesNotMatch(read('tools/build/sitemap-lastmod.mjs'), /decision-time-trends/);

  const redirects = read('_redirects');
  assert.match(redirects, /^\/decision-time-trends \/monthly-report 301$/m);
  assert.match(redirects, /^\/decision-time-trends\.html \/monthly-report 301$/m);
  assert.equal(LEGACY_REDIRECTS.get('/decision-time-trends'), '/monthly-report');
  assert.equal(LEGACY_REDIRECTS.get('/decision-time-trends.html'), '/monthly-report');
});

test('/decision-time-trends is not generated and /my-place has no retired links', async () => {
  const fsPromises = await import('node:fs/promises');
  const os = await import('node:os');
  const dist = await fsPromises.mkdtemp(path.join(os.tmpdir(), 'iv-cleanup-'));
  try {
    const result = buildGrowthPages({ assetsRootDir: ROOT, outDir: dist });
    assert.equal(result.pages.includes('decision-time-trends.html'), false);
    assert.equal(fs.existsSync(path.join(dist, 'decision-time-trends.html')), false);
    const myPlace = await fsPromises.readFile(path.join(dist, 'my-place.html'), 'utf8');
    assert.doesNotMatch(myPlace, /median/i);
    assert.doesNotMatch(myPlace, /share decided/i);
    assert.doesNotMatch(myPlace, /decision-time-trends/);
    const sitemap = await fsPromises.readFile(path.join(dist, 'sitemap.xml'), 'utf8').catch(() => '');
    assert.doesNotMatch(sitemap, /decision-time-trends/);
  } finally {
    await fsPromises.rm(dist, { recursive: true, force: true });
  }
});
