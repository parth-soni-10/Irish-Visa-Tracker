import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

// /visa serves the lookup in the HTML, and its LCP element is the static
// #home-lookup-copy paragraph. Two things kept it from painting in the first
// frame: the #tab-body entry animation started the section transparent, and the
// core bundle was fetched by the parser, so the bundle, the data fetches and the
// hydration all completed before the paragraph did. The lab model charges that
// whole chain to the LCP at a 4x CPU slowdown (2,721 ms). Both are now guarded.
test('the served tab paints immediately and only a tab switch fades', () => {
  const css = read('styles/index.css');
  assert.match(css, /#visa-dash #tab-body\[data-static-tab\] \{ animation: none; \}/);
  const script = read('scripts/index.js');
  assert.match(script, /servedTab && tabId !== servedTab[\s\S]{0,40}removeAttribute\('data-static-tab'\)/);
});

test('the core bundle is requested after the first contentful paint', () => {
  const deploy = read('tools/build/deploy-assets.mjs');
  assert.match(deploy, /<script src="\/scripts\/index-bundle\.js" type="text\/plain" data-bundle-late>/);
  const loader = read('scripts/index-loader.js');
  assert.match(loader, /function startCore\(\)/);
  assert.match(loader, /script\[data-bundle-late\]/);
  assert.match(loader, /name === 'first-contentful-paint'/);
});

test('the built pages never fetch the core bundle before the first paint', () => {
  const dist = path.join(ROOT, '.pages-dist');
  if (!fs.existsSync(dist)) {
    // A local `node --test` before `npm run build` has nothing to inspect.
    return;
  }
  for (const page of ['index.html', 'visa.html']) {
    const html = fs.readFileSync(path.join(dist, page), 'utf8');
    assert.match(
      html,
      /<script src="\/scripts\/index-bundle\.js\?v=[a-f0-9]+" type="text\/plain" data-bundle-late>/,
      `${page} ships the core bundle as an inert data block`
    );
  }
});
