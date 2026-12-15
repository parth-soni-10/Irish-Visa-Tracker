import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

const bench = fs.readFileSync(new URL('../tools/search/bench-search.mjs', import.meta.url), 'utf8');

test('the search benchmark calls the search module, not the Worker route handler', () => {
  assert.match(bench, /from '\.\.\/\.\.\/functions\/_lib\/http\/_search\.js'/);
  assert.match(bench, /searchDecisions\(/);
  assert.doesNotMatch(bench, /onRequestPost/, 'the benchmark must not invoke the route handler');
});
