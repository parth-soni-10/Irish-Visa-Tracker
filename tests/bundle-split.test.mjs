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
