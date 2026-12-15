import test from 'node:test';
import assert from 'node:assert/strict';

import { buildStampOf, normalizeGenerated, ownerOf } from '../tools/build/generated-in-step.mjs';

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

test('the last-updated state masks only its own checked time', () => {
  const before = '"content_hash": "sha256:a",\n"checked": "2026-12-11T08:46:26.910Z"';
  const after = '"content_hash": "sha256:a",\n"checked": "2026-12-12T09:00:00.000Z"';
  const content = '"content_hash": "sha256:b",\n"checked": "2026-12-13T10:00:00.000Z"';

  assert.equal(
    normalizeGenerated(before, 'data/last-updated.json'),
    normalizeGenerated(after, 'data/last-updated.json'),
  );
  assert.notEqual(
    normalizeGenerated(before, 'data/last-updated.json'),
    normalizeGenerated(content, 'data/last-updated.json'),
  );
  assert.notEqual(
    normalizeGenerated('"checked": "2026-12-11"', 'data/processing-times.json'),
    normalizeGenerated('"checked": "2026-12-12"', 'data/processing-times.json'),
  );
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
  assert.equal(ownerOf('data/wikidata-proposal.json'), 'wikidata-proposal');
  assert.equal(ownerOf('data/last-updated.json'), 'last-updated');
  assert.equal(ownerOf('data/anomalies.json'), 'a data generator');
  assert.equal(ownerOf('new-delhi-visa-decisions.html'), 'office-pages');
  assert.equal(ownerOf('when-will-i-hear-new-delhi.html'), 'when-pages');
  assert.equal(ownerOf('monthly-report/2026-11.html'), 'monthly-pages');
  assert.equal(ownerOf('reports/dublin.html'), 'insight-pages');
  assert.equal(ownerOf('data-study.html'), 'insight-pages');
  assert.equal(ownerOf('functions/_lib/content/_content-dates.js'), 'deploy-pages');
  assert.equal(ownerOf('daily-summaries.html'), 'daily-recent');
  assert.equal(ownerOf('sitemap.xml'), 'sitemap-lastmod');
  assert.equal(ownerOf('irish-visa-decisions-today.html'), 'insight-pages');
  assert.equal(ownerOf('decisions/2026-11-13.html'), 'growth-pages');
});

test('the check regenerates as of the committed page build moment', () => {
  const html = '<strong>Page built:</strong> <time datetime="2026-12-06T19:12:22.927Z">6 December 2026 at 19:12</time> Dublin time';
  assert.equal(buildStampOf(html), '2026-12-06T19:12:22.927Z');
  assert.equal(buildStampOf('<p>no stamp</p>'), null);
  assert.equal(buildStampOf(''), null);
});
