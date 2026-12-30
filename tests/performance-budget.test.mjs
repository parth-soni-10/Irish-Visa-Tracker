import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);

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
