import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { OFFICE_NAMES, OFFICE_SLUGS } from '../shared/offices.js';
import { datedMonths, loadMonthlyData } from '../tools/build/monthly-pages.mjs';
import { officeDecisionDates, officeReportDates } from '../tools/build/office-dates.mjs';
import { auditDiscovery } from '../tools/qa/audit-discovery.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const PAGES = path.resolve(ROOT, process.env.SITE_HTML_BASE || '.pages-dist');

async function page(name) {
  const file = path.join(PAGES, name);
  assert.ok(existsSync(file), `missing ${name} under ${PAGES}; run npm run build first`);
  return readFile(file, 'utf8');
}

test("office pages expose a visible breadcrumb and a related-pages path (+2 more)", async () => {
  await (async () => {
  for (const slug of OFFICE_SLUGS) {
    const html = await page(`${slug}-visa-decisions.html`);
    assert.match(html, /<nav class="breadcrumbs" aria-label="Breadcrumb">/, `${slug}: no visible breadcrumb`);
    assert.ok(html.includes('href="/"'), `${slug}: no home breadcrumb link`);    assert.ok(html.includes('aria-current="page"'), `${slug}: breadcrumb has no current page`);
    assert.ok(!html.includes('aria-label="Related pages"'), `${slug}: duplicated related-pages block`);
    assert.ok(html.includes(`href="/reports/${slug}"`), `${slug}: related pages do not link the report archive`);
    assert.ok(html.includes('"@type": "BreadcrumbList"'), `${slug}: missing BreadcrumbList schema`);
  }
})();
  await (async () => {
  const index = await page('reports/new-delhi.html');
  assert.match(index, /<nav class="breadcrumbs" aria-label="Breadcrumb">/);
  assert.ok(index.includes('href="/reports"'));
  assert.ok(index.includes('"@type": "BreadcrumbList"'));

  const report = await page('reports/new-delhi/2026-11-24.html');
  assert.match(report, /<nav class="breadcrumbs" aria-label="Breadcrumb">/);
  assert.match(report, /aria-label="Report navigation"/);
  assert.ok(report.includes('Newer report: 25 November 2026'));
  assert.ok(report.includes('Older report: 23 November 2026'));
  assert.ok(report.includes('href="/reports/new-delhi/2026-11-25"'));
  assert.ok(report.includes('href="/reports/new-delhi/2026-11-23"'));
  assert.ok(report.includes('aria-label="Related pages"'));
})();
  await (async () => {
  const date = await page('decisions/2026-11-24.html');
  assert.match(date, /<nav class="breadcrumbs" aria-label="Breadcrumb">/);
  assert.ok(date.includes('href="/decisions"'));

  const month = await page('monthly-report/2026-10.html');
  assert.match(month, /<nav class="breadcrumbs" aria-label="Breadcrumb">/);
  assert.ok(month.includes('href="/monthly-report"'));

  const latest = await page('monthly-report.html');
  assert.match(latest, /<nav class="breadcrumbs" aria-label="Breadcrumb">/);
})();
});

test("office breadcrumbs keep Home at / and point Visa offices at the office index", async () => {
  const names = OFFICE_NAMES;
  const site = 'https://irishvisaupdatetracker.pages.dev';
  for (const slug of OFFICE_SLUGS) {
    const html = await page(`${slug}-visa-decisions.html`);
    const nav = html.match(/<nav class="breadcrumbs" aria-label="Breadcrumb">[\s\S]*?<\/nav>/)?.[0] || '';
    assert.ok(nav.includes('<li><a href="/">Home</a></li>'), `${slug}: Home does not link to /`);
    assert.ok(nav.includes('<li><a href="/decisions-by-office">Visa offices</a></li>'), `${slug}: Visa offices does not link to the office index`);
    assert.ok(nav.includes('aria-current="page"'), `${slug}: breadcrumb has no current page`);
    const jsonLd = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
    const crumbs = jsonLd['@graph'].find((node) => node['@type'] === 'BreadcrumbList');
    assert.ok(crumbs, `${slug}: missing BreadcrumbList schema`);
    assert.deepEqual(crumbs.itemListElement, [
      { '@type': 'ListItem', position: 1, name: 'Tracker', item: `${site}/` },
      { '@type': 'ListItem', position: 2, name: 'Visa offices', item: `${site}/decisions-by-office` },
      { '@type': 'ListItem', position: 3, name: `${names[slug]} visa decisions`, item: `${site}/${slug}-visa-decisions` },
    ]);
  }
});

test("the rendered homepage keeps task-first links after hydration (+1 more)", async () => {
  await (async () => {
  const js = await page('scripts/index.js');
  assert.match(js, /class="home-task-strip"/);
  for (const href of [
    '/irish-visa-decisions-today',
    '/new-delhi-visa-decisions',
    '/help#check-status',
    '/reports',
    '/help',
  ]) {
    assert.ok(js.includes(`href="${href}"`), `homepage task strip is missing ${href}`);
  }
})();
  await (async () => {
  const result = auditDiscovery({ distDir: PAGES });
  assert.deepEqual(result.failures, []);
  assert.ok(result.maxDepth <= 3, `crawl depth is ${result.maxDepth}`);
  const sitemapSource = await readFile(path.join(ROOT, 'sitemap.xml'), 'utf8');
  const expectedSitemapUrls = [...sitemapSource.matchAll(/<loc>([^<]+)<\/loc>/g)].length;
  assert.equal(result.checked, expectedSitemapUrls, 'the audit did not read the full sitemap');
  let reportPages = 0;
  const decisionDates = new Set();
  for (const slug of OFFICE_SLUGS) {
    reportPages += officeReportDates(ROOT, slug).length;
    for (const date of officeDecisionDates(ROOT, slug)) decisionDates.add(date);
  }
  const monthlyArchives = datedMonths((await loadMonthlyData(ROOT)).rows).slice(1).length;
  assert.equal(result.reportPermalinks, reportPages, 'the audit did not read every report permalink in the data');
  assert.equal(
    result.datePages,
    reportPages + decisionDates.size + monthlyArchives,
    'the audit did not read every dated page in the data',
  );
})();
});
