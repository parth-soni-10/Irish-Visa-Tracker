/**
 * Coverage regression alert tests.
 *
 *   node --test tests/coverage-alert.test.mjs
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { diffCoverage, formatAlerts, isIndexed, isUnknown } from '../tools/coverage-alert.mjs';

const snapshot = (urls, sitemaps = []) => ({
  gsc: {
    priorityUrls: urls.map(([url, coverageState]) => ({ url, coverageState })),
    sitemaps: sitemaps.map(([path, errors]) => ({ path, errors }))
  }
});

test('indexed to unknown is a regression; unknown to unknown is not', () => {
  const before = snapshot([
    ['/', 'Submitted and indexed'],
    ['/today', 'URL is unknown to Google'],
    ['/help', 'Submitted and indexed']
  ]);
  const after = snapshot([
    ['/', 'URL is unknown to Google'],
    ['/today', 'URL is unknown to Google'],
    ['/help', 'Submitted and indexed']
  ]);
  const alerts = diffCoverage(before, after);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].kind, 'index-regression');
  assert.equal(alerts[0].subject, '/');
  assert.match(formatAlerts(alerts), /Submitted and indexed → URL is unknown to Google/);
});

test('a sitemap that gains errors alerts; an unchanged or reduced count does not', () => {
  const before = snapshot([], [['/sitemap.xml', 0], ['/sitemap-reports.xml', 3]]);
  const after = snapshot([], [['/sitemap.xml', 2], ['/sitemap-reports.xml', 1]]);
  const alerts = diffCoverage(before, after);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].kind, 'sitemap-errors');
  assert.match(alerts[0].to, /2 errors/);
});

test('missing snapshots or missing sections produce no alerts', () => {
  assert.deepEqual(diffCoverage(null, null), []);
  assert.deepEqual(diffCoverage({}, snapshot([['/', 'Submitted and indexed']])), []);
  assert.equal(formatAlerts([]), '');
});

test('coverage state helpers do not confuse indexed with not indexed', () => {
  assert.equal(isIndexed('Submitted and indexed'), true);
  assert.equal(isIndexed('Crawled - currently not indexed'), false);
  assert.equal(isUnknown('URL is unknown to Google'), true);
  assert.equal(isUnknown('Submitted and indexed'), false);
});
