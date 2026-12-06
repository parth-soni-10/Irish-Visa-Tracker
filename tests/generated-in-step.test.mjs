import test from 'node:test';
import assert from 'node:assert/strict';

import { normalizeGenerated, ownerOf } from '../tools/generated-in-step.mjs';

const built = (stamp) =>
  '<strong>Page built:</strong> <time datetime="' + stamp + '">' + stamp + '</time> Dublin time';

test('the generated-artifact check ignores the two stamps that move between runs', () => {
  const before = [
    '"generated_at": "2026-12-06T16:51:02.754Z",',
    built('2026-12-06T19:12:22.927Z'),
  ].join('\n');
  const after = [
    '"generated_at": "2026-12-06T19:23:43.601Z",',
    built('2026-12-06T23:59:59.000Z'),
  ].join('\n');

  assert.equal(normalizeGenerated(before), normalizeGenerated(after));
});

test('the generated-artifact check still sees a real content change', () => {
  const before = '<a href="/all-pages">All pages</a>\n"total": 2';
  const after = '<a href="/">All pages</a>\n"total": 1';

  assert.notEqual(normalizeGenerated(before), normalizeGenerated(after));
});

test('a CRLF checkout is not reported as stale', () => {
  const lf = '<p>checked every weekday</p>\n';
  const crlf = '<p>checked every weekday</p>\r\n';

  assert.equal(normalizeGenerated(lf), normalizeGenerated(crlf));
});

test('a stale file names the generator that owns it', () => {
  assert.equal(ownerOf('README.md'), 'readme-facts');
  assert.equal(ownerOf('data/build-audit.json'), 'build-audit');
  assert.equal(ownerOf('data/anomalies.json'), 'a data generator');
  assert.equal(ownerOf('new-delhi-visa-decisions.html'), 'office-pages');
  assert.equal(ownerOf('monthly-report/2026-11.html'), 'monthly-pages');
  assert.equal(ownerOf('reports/dublin.html'), 'insight-pages');
  assert.equal(ownerOf('decisions/2026-11-13.html'), 'growth-pages');
});
