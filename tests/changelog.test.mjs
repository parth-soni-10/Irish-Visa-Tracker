import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildChangelog } from '../tools/data/changelog.mjs';

test('the changelog groups squash merges by month and keeps the PR link', () => {
  const { markdown, count } = buildChangelog([
    '2026-12-04T20:00:00+00:00\tfix: retire the duplicate surface (#95)',
    '2026-11-20T08:00:00+00:00\tfeat: add provenance (#91)',
    '2026-11-01T08:00:00+00:00\ta commit without a merge marker',
  ]);
  assert.equal(count, 2);
  assert.match(markdown, /^# Changelog/m);
  assert.match(markdown, /## 2026-12/);
  assert.match(markdown, /## 2026-11/);
  assert.match(markdown, /fix: retire the duplicate surface \(\[#95\]\(https:\/\/github\.com\/[^)]+\/pull\/95\)\)/);
  assert.ok(!markdown.includes('without a merge marker'));
});
