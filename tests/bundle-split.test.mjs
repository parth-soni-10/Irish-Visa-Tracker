import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Item 58: the tracker used to ship one script that had to parse before the
// landing page could paint. The build now emits a small core bundle plus an
// optional bundle the loader fetches after `load`. The check runs on the built
// tree, which CI produces before the suite.
test('index ships a core bundle and a deferred bundle', () => {
  const dist = path.join(ROOT, '.pages-dist');
  if (!fs.existsSync(dist)) {
    // A local `node --test` before `npm run build` has nothing to inspect.
    return;
  }
  const scripts = path.join(dist, 'scripts');
  assert.ok(fs.existsSync(path.join(scripts, 'index-bundle.js')), 'core bundle is built');
  assert.ok(fs.existsSync(path.join(scripts, 'index-deferred.js')), 'deferred bundle is built');

  const html = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
  assert.match(html, /\/scripts\/index-loader\.js/, 'the loader stays outside the bundle');
  assert.match(html, /\/scripts\/index-bundle\.js/, 'the first paint reads the core bundle');
  assert.doesNotMatch(html, /\/scripts\/index-deferred\.js/, 'optional work is not in the document');
  assert.ok(
    fs.statSync(path.join(scripts, 'index-deferred.js')).size > 0,
    'the deferred bundle is not an empty placeholder'
  );
});

test('tab-excluded scripts stay in lazy chunks until their section is near', () => {
  const dist = path.join(ROOT, '.pages-dist');
  if (!fs.existsSync(dist)) return;
  const scripts = path.join(dist, 'scripts');
  const watchChunk = path.join(scripts, 'index-lazy-watch.js');
  const pinsChunk = path.join(scripts, 'index-lazy-pins.js');
  assert.ok(fs.existsSync(watchChunk), 'watch lazy chunk is built');
  assert.ok(fs.existsSync(pinsChunk), 'office pin lazy chunk is built');
  assert.ok(fs.statSync(watchChunk).size > 0);
  assert.ok(fs.statSync(pinsChunk).size > 0);

  const core = fs.readFileSync(path.join(scripts, 'index-bundle.js'), 'utf8');
  const watch = fs.readFileSync(watchChunk, 'utf8');
  const pins = fs.readFileSync(pinsChunk, 'utf8');
  assert.ok(watch.includes('visa-case-watch'), 'watch chunk carries case-watch.js');
  assert.ok(watch.includes('EstimateRule'), 'watch chunk carries estimate-rule.js');
  assert.ok(pins.includes('iv-pinned-offices-v1'), 'pins chunk carries office-pins.js');
  assert.ok(!core.includes('visa-case-watch'), 'core bundle does not carry case-watch.js');
  assert.ok(!core.includes('iv-pinned-offices-v1'), 'core bundle does not carry office-pins.js');

  const html = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
  assert.match(html, /<script src="\/scripts\/index-lazy-watch\.js\?v=[a-f0-9]+" type="text\/plain" data-bundle-lazy="watch">/);
  assert.match(html, /<script src="\/scripts\/index-lazy-pins\.js\?v=[a-f0-9]+" type="text\/plain" data-bundle-lazy="pins">/);
  const loader = fs.readFileSync(path.join(ROOT, 'scripts', 'index-loader.js'), 'utf8');
  assert.match(loader, /window\.__ivLoadLazy = loadLazy/);
  assert.match(loader, /data-bundle-lazy/);
});

test('the homepage preconnects only to the third-party origin fetched before load', () => {
  const dist = path.join(ROOT, '.pages-dist');
  if (!fs.existsSync(dist)) return;
  const html = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
  const hints = [...html.matchAll(/<link[^>]+rel="(preconnect|dns-prefetch|preload)"[^>]*>/gi)].map((match) => match[0]);
  assert.equal(hints.length, 1, 'one real hint, no speculative preloads');
  assert.match(hints[0], /rel="preconnect"[^>]*href="https:\/\/static\.cloudflareinsights\.com"/);
  assert.doesNotMatch(html, /preconnect[^>]+googletagmanager|preconnect[^>]+jsdelivr/);
});
