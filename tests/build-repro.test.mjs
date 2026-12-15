import assert from 'node:assert/strict';
import { test } from 'node:test';

import { checkReproducibility } from '../tools/qa/build-repro.mjs';

test('the generated data files are reproducible across two runs', () => {
  const report = checkReproducibility();
  const failures = report.results.filter((result) => !result.ok).map((result) => result.tool);
  assert.deepEqual(failures, [], `non-deterministic generator(s): ${failures.join(', ')}`);
});
