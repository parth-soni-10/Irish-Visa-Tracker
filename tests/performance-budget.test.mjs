import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, '.pages-dist');

test('the content-page Lighthouse budget covers check, data study and a daily page', () => {
  const config = require('../lighthouserc.content.cjs');
  const collect = config.ci.collect;
  assert.equal(collect.numberOfRuns, 2);
  assert.equal(collect.settings.formFactor, 'mobile');
  assert.deepEqual(collect.settings.onlyCategories, ['performance']);
  assert.deepEqual(collect.url, [
    'http://localhost/check.html',
    'http://localhost/data-study.html',
    'http://localhost/decisions/2026-12-22.html',
  ]);
  const assertions = config.ci.assert.assertions;
  assert.equal(assertions['categories:performance'][1].minScore, 0.9);
  assert.equal(assertions['first-contentful-paint'][1].maxNumericValue, 2200);
  assert.equal(assertions['largest-contentful-paint'][1].maxNumericValue, 2200);
  assert.equal(assertions['total-blocking-time'][1].maxNumericValue, 200);
  assert.equal(assertions['cumulative-layout-shift'][1].maxNumericValue, 0.02);
  assert.equal(assertions['speed-index'][1].maxNumericValue, 2200);
  assert.equal(assertions['resource-summary:script:size'][1].maxNumericValue, 60000);
});

test('the homepage inline CSS stays under the 62 KiB first-screen budget', () => {
  assert.ok(fs.existsSync(DIST), 'run npm run build first');
  const html = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
  const styles = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)];
  assert.equal(styles.length, 1, 'the homepage should have exactly one inline style block');
  const bytes = Buffer.byteLength(styles[0][1]);
  assert.ok(
    bytes <= 62 * 1024,
    `homepage inline style is ${bytes} bytes; the budget is ${62 * 1024} bytes`
  );
  assert.match(styles[0][1], /:root\{/, 'design tokens stay inline');
  assert.match(styles[0][1], /html\[data-theme=dark\]\{/, 'dark theme tokens stay inline');
  assert.match(styles[0][1], /@font-face\{/, 'font faces stay inline');

  const late = html.match(/data-late-css="(\/styles\/index-extras-[a-f0-9]+\.css)"/);
  assert.ok(late, 'the homepage late sheet is hashed and versioned');
  const latePath = path.join(DIST, late[1].replace(/^\//, ''));
  assert.ok(fs.existsSync(latePath), 'the late stylesheet exists');
  assert.ok(fs.statSync(latePath).size > 180 * 1024, 'the late stylesheet carries the moved rules');
  assert.match(
    html,
    new RegExp(`<noscript><link rel="stylesheet" href="${late[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"></noscript>`),
    'the late sheet has a no-JavaScript fallback link'
  );
  assert.doesNotMatch(html, /<link\b[^>]*rel="stylesheet"[^>]*href="\/styles\/index-bundle\.css/i);
  const headers = fs.readFileSync(path.join(DIST, '_headers'), 'utf8');
  assert.match(headers, /\/styles\/\*\n\s+Cache-Control: public, max-age=31536000, immutable/);
});

test('the data study page loads Chart.js only when the chart section approaches the viewport', () => {
  const html = fs.readFileSync('data-study.html', 'utf8');
  const script = fs.readFileSync('scripts/data-study-charts.js', 'utf8');
  assert.match(html, /<script src="\/scripts\/data-study-charts\.js" defer><\/script>/);
  assert.doesNotMatch(html, /<script[^>]+src="\/scripts\/chartjs-4\.6\.4\.min\.js"/);
  assert.match(script, /IntersectionObserver/);
  assert.match(script, /rootMargin: '400px 0px'/);
  assert.match(script, /\/scripts\/chartjs-4\.6\.4\.min\.js/);
  assert.match(script, /whenChartsNear/);
});
