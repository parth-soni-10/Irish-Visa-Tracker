import assert from 'node:assert/strict';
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
  assert.equal(assertions['total-blocking-time'][1].maxNumericValue, 300);
  assert.equal(assertions['cumulative-layout-shift'][1].maxNumericValue, 0.02);
  assert.equal(assertions['speed-index'][1].maxNumericValue, 2200);
});
