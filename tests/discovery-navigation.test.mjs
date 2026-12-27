import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { auditDiscovery } from '../tools/qa/audit-discovery.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const PAGES = path.resolve(ROOT, process.env.SITE_HTML_BASE || '.pages-dist');
const OFFICES = ['new-delhi', 'beijing', 'abu-dhabi', 'abuja', 'ankara', 'dublin'];

async function page(name) {
  const file = path.join(PAGES, name);
  assert.ok(existsSync(file), `missing ${name} under ${PAGES}; run npm run build first`);
  return readFile(file, 'utf8');
}

test("office pages expose a visible breadcrumb and a related-pages path (+2 more)", async () => {
  await (async () => {
  for (const slug of OFFICES) {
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
  const names = {
    'new-delhi': 'New Delhi', beijing: 'Beijing', 'abu-dhabi': 'Abu Dhabi',
    abuja: 'Abuja', ankara: 'Ankara', dublin: 'Dublin',
  };
  const site = 'https://irishvisaupdatetracker.pages.dev';
  for (const slug of OFFICES) {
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
  assert.equal(result.checked, 58, 'the audit did not read the full sitemap');
  // PR #542 added three dated pages (/decisions/2026-12-15,
  // /reports/ankara/2026-12-13 and /reports/beijing/2026-12-15), PR #552
  // added /reports/new-delhi/2026-12-15, and PR #583 added
  // /decisions/2026-12-16 and /reports/new-delhi/2026-12-16.
  // Includes /reports/abuja/2026-12-13, the 13 December 2026 Abuja report,
  // and the 17 December 2026 New Delhi report and decision view. The 18
  // December 2026 office updates added three dated pages. The 20 December
  // 2026 New Delhi report, the 21 December 2026 Beijing report and its
  // decision view take the count from 137 to 140. The 21 December 2026 New
  // Delhi report takes the count from 140 to 141. The 22 December 2026
  // Dublin report and its decision view take the count from 141 to 143. The
  // 22 December 2026 New Delhi report takes the count from 143 to 144. The
  // 23 and 24 December 2026 decision views and the 23 December New Delhi and
  // 24 December Abu Dhabi reports take the count from 144 to 148. The 20
  // December 2026 Ankara report takes the count from 148 to 149. The 26
  // December 2026 Beijing report takes the count from 149 to 150.
  assert.equal(result.datePages, 150, 'the audit did not read every dated page');
})();
});
