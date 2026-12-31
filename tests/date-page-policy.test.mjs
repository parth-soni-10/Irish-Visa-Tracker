import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { OFFICE_SLUGS } from '../shared/offices.js';
import { DATE_PAGE_ROBOTS, datePageKind, isDatePage } from '../tools/build/date-page-policy.mjs';
import { datedMonths, loadMonthlyData } from '../tools/build/monthly-pages.mjs';
import { officeDateLinks, officeDecisionDates, officeReportDates } from '../tools/build/office-dates.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, '.pages-dist');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const readDist = (relative) => fs.readFileSync(path.join(DIST, relative), 'utf8');

function robotsContent(html) {
  const tag = (html.match(/<meta[^>]+name=["']robots["'][^>]*>/i) || [])[0] || '';
  return (tag.match(/content=["']([^"']*)["']/i) || [])[1] || '';
}

function sitemapRoutes(xml) {
  return [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)]
    .map((match) => match[1].trim())
    .filter((loc) => !loc.endsWith('.xml'))
    .map((loc) => {
      try { return new URL(loc).pathname.replace(/\/$/, '') || '/'; } catch { return loc; }
    });
}

function datedFiles() {
  const out = [];
  for (const name of fs.readdirSync(path.join(ROOT, 'decisions'))) {
    if (/^\d{4}-\d{2}-\d{2}\.html$/.test(name)) {
      const date = name.slice(0, -5);
      out.push([`/decisions/${date}`, `decisions/${name}`]);
    }
  }
  for (const slug of fs.readdirSync(path.join(ROOT, 'reports'), { withFileTypes: true })) {
    if (!slug.isDirectory()) continue;
    for (const name of fs.readdirSync(path.join(ROOT, 'reports', slug.name))) {
      if (!/^\d{4}-\d{2}-\d{2}\.html$/.test(name)) continue;
      const date = name.slice(0, -5);
      out.push([`/reports/${slug.name}/${date}`, `reports/${slug.name}/${name}`]);
    }
  }
  for (const name of fs.readdirSync(path.join(ROOT, 'monthly-report'))) {
    if (/^\d{4}-\d{2}\.html$/.test(name)) {
      const month = name.slice(0, -5);
      out.push([`/monthly-report/${month}`, `monthly-report/${name}`]);
    }
  }
  return out;
}

/** Every dated page the current data requires, from the same sources the build uses. */
async function expectedDatedPages() {
  const expected = new Map();
  for (const slug of OFFICE_SLUGS) {
    for (const date of officeReportDates(ROOT, slug)) {
      expected.set(`/reports/${slug}/${date}`, `reports/${slug}/${date}.html`);
    }
    for (const date of officeDecisionDates(ROOT, slug)) {
      expected.set(`/decisions/${date}`, `decisions/${date}.html`);
    }
  }
  const data = await loadMonthlyData(ROOT);
  // The newest month is the live /monthly-report page; older months are archived dated pages.
  for (const month of datedMonths(data.rows).slice(1)) {
    expected.set(`/monthly-report/${month}`, `monthly-report/${month}.html`);
  }
  return [...expected.entries()];
}

test('the date page policy covers the three dated page families only', () => {
  assert.equal(DATE_PAGE_ROBOTS, 'noindex, follow');
  assert.equal(datePageKind('/decisions/2026-11-23'), 'decision-date');
  assert.equal(datePageKind('/reports/new-delhi/2026-11-23'), 'report-date');
  assert.equal(datePageKind('/monthly-report/2026-10'), 'monthly-archive');
  for (const route of ['/', '/about', '/decisions', '/monthly-report', '/reports', '/reports/new-delhi', '/new-delhi-visa-decisions']) {
    assert.equal(isDatePage(route), false, `${route} is not a dated page`);
  }
});

test('the sitemap holds no dated page and the split index matches its URL set', () => {
  const rootRoutes = sitemapRoutes(read('sitemap.xml'));
  assert.ok(rootRoutes.length > 0, 'sitemap.xml URL count');
  assert.equal(new Set(rootRoutes).size, rootRoutes.length, 'sitemap.xml has duplicate URLs');
  for (const route of rootRoutes) {
    assert.equal(isDatePage(route), false, `${route} is a dated page in sitemap.xml`);
  }

  assert.ok(fs.existsSync(path.join(DIST, 'sitemap.xml')), 'run npm run build first');
  const index = readDist('sitemap.xml');
  assert.match(index, /<sitemapindex/);
  const children = [...index.matchAll(/<sitemap>\s*<loc>([^<]+)<\/loc>/g)]
    .map((match) => new URL(match[1]).pathname);
  assert.equal(children.length, 3, 'only the non-empty page families are in the index');
  assert.ok(!children.includes('/sitemap-reports.xml'), 'the empty reports sitemap is omitted');
  let total = 0;
  for (const child of children) {
    const file = child.replace(/^\//, '');
    assert.ok(fs.existsSync(path.join(DIST, file)), `${child} is missing`);
    const xml = readDist(file);
    assert.match(xml, /<urlset/);
    assert.doesNotMatch(xml, /<sitemapindex/);
    const routes = sitemapRoutes(xml);
    total += routes.length;
    for (const route of routes) {
      assert.equal(isDatePage(route), false, `${route} is a dated page in ${child}`);
    }
  }
  assert.equal(total, rootRoutes.length, 'sitemap index URL count');
});

test('every dated page exists, is reachable by a real link, and carries noindex, follow', async () => {
  const pages = datedFiles();
  const expected = await expectedDatedPages();
  assert.deepEqual(
    pages.map(([route]) => route).sort(),
    expected.map(([route]) => route).sort(),
    'dated page files must match the dated pages in the data',
  );
  assert.ok(fs.existsSync(DIST), 'run npm run build first');
  for (const [route, relative] of expected) {
    const html = read(relative);
    assert.equal(robotsContent(html), DATE_PAGE_ROBOTS, `${route} lacks noindex, follow`);
    assert.ok(fs.existsSync(path.join(DIST, relative)), `${route} is missing from the build`);
    assert.ok(fs.existsSync(path.join(DIST, relative.replace(/\.html$/, '.html'))), `${route} build file`);
    assert.equal(robotsContent(readDist(relative)), DATE_PAGE_ROBOTS, `${route} built copy lacks noindex, follow`);
  }
});

test('every office page has a date picker and links all its dated pages', () => {
  assert.ok(fs.existsSync(DIST), 'run npm run build first');
  const officeHtml = new Map();
  for (const slug of OFFICE_SLUGS) {
    const relative = `${slug}-visa-decisions.html`;
    const html = read(relative);
    officeHtml.set(slug, html);
    assert.match(html, new RegExp(`data-office-date-picker="${slug}"`), `${slug}: no date picker`);
    assert.match(html, /<input[^>]+type="date"/, `${slug}: no date input`);
    assert.match(html, /data-office-date-form/, `${slug}: no date form`);

    const links = officeDateLinks(ROOT, slug);
    assert.ok(links.length > 0, `${slug}: no dated reports`);
    let decisionLinks = 0;
    for (const link of links) {
      assert.ok(html.includes(`href="${link.reportRoute}"`), `${slug} does not link ${link.reportRoute}`);
      assert.ok(fs.existsSync(path.join(ROOT, 'reports', slug, `${link.date}.html`)), `${link.reportRoute} missing`);
      if (link.decisionRoute) {
        assert.ok(html.includes(`href="${link.decisionRoute}"`), `${slug} does not link ${link.decisionRoute}`);
        assert.ok(fs.existsSync(path.join(ROOT, 'decisions', `${link.date}.html`)), `${link.decisionRoute} missing`);
        decisionLinks += 1;
      }
    }

    const built = readDist(relative);
    assert.match(built, new RegExp(`data-office-date-picker="${slug}"`), `${slug}: built page has no date picker`);
    for (const link of links) {
      assert.ok(built.includes(`href="${link.reportRoute}"`), `${slug}: built page does not link ${link.reportRoute}`);
    }
  }
  const allOffice = [...officeHtml.values()].join('\n');
  for (const [route] of datedFiles()) {
    if (!route.startsWith('/decisions/')) continue;
    assert.ok(allOffice.includes(`href="${route}"`), `no office page links ${route}`);
  }
});

test('the dated pages have a referrer record from before the status change', () => {
  const record = JSON.parse(read('data/date-page-referrers.json'));
  const currentRoutes = new Set(datedFiles().map(([route]) => route));
  assert.equal(record.totals.pages, 125);
  const recorded = Object.entries(record.pages);
  assert.equal(recorded.length, record.totals.pages);
  // PR #542 added /decisions/2026-12-15, /reports/ankara/2026-12-13 and
  // /reports/beijing/2026-12-15, and PR #552 added
  // /reports/new-delhi/2026-12-15, after this baseline was recorded, so the
  // pre-change record covers only the 125 pages that existed before them.
  for (const [route, entry] of recorded) {
    assert.ok(currentRoutes.has(route), `${route} recorded before the status change no longer exists`);
    assert.equal(entry.in_sitemap, true, `${route} was not recorded as in the sitemap before the change`);
    assert.ok(entry.referring_urls.length > 0, `${route} has no recorded referring URL`);
  }
});
