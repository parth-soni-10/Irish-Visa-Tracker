import assert from 'node:assert/strict';
import { test } from 'node:test';

import { allFeatureFlags, featureFlag } from '../functions/_lib/http/_flags.js';

test('a flag defaults on and can be switched off explicitly', () => {
  assert.equal(featureFlag({}, 'watchFirst'), true);
  assert.equal(featureFlag({ FLAG_WATCH_FIRST: '0' }, 'watchFirst'), false);
  assert.equal(featureFlag({ FLAG_WATCH_FIRST: 'false' }, 'watchFirst'), false);
  assert.equal(featureFlag({ FLAG_WATCH_FIRST: '1' }, 'watchFirst'), true);
  assert.equal(featureFlag({}, 'notAFlag'), false);
});

test('allFeatureFlags reports the shipped defaults', () => {
  assert.deepEqual(allFeatureFlags({}), {
    watchFirst: true,
    askTracker: true,
    communitySubmissions: true,
    publicRoadmap: true,
  });
  assert.equal(allFeatureFlags({ FLAG_ASK_TRACKER: '0' }).askTracker, false);
});
