import assert from 'node:assert/strict';
import { test } from 'node:test';

import { mapLimit } from '../tools/qa/check-links.mjs';

test('the link check fetches every target and keeps the input order', async () => {
  const items = Array.from({ length: 23 }, (_, index) => index);
  let active = 0;
  let peak = 0;
  const results = await mapLimit(items, 5, async (value) => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, 2));
    active -= 1;
    return value * 2;
  });

  assert.deepEqual(results, items.map((value) => value * 2), 'every target must keep its place');
  assert.ok(peak <= 5, `at most 5 requests in flight, saw ${peak}`);
  assert.ok(peak > 1, 'the pool must actually run requests at the same time');
});

test('a small list still runs, and a limit above the list size is safe', async () => {
  assert.deepEqual(await mapLimit([], 8, async (value) => value), []);
  assert.deepEqual(await mapLimit(['a', 'b'], 8, async (value) => value.toUpperCase()), ['A', 'B']);
});
