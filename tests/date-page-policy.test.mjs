import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { DATE_PAGE_ROBOTS, datePageKind, isDatePage } from '../tools/build/date-page-policy.mjs';
import { officeDateLinks } from '../tools/build/office-dates.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, '.pages-dist');
const OFFICES = ['new-delhi', 'beijing', 'abu-dhabi', 'abuja', 'ankara', 'dublin'];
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

test('the date page policy covers the three dated page families only', () => {
  assert.equal(DATE_PAGE_ROBOTS, 'noindex, follow');
  assert.equal(datePageKind('/decisions/2026-11-23'), 'decision-date');
  assert.equal(datePageKind('/reports/new-delhi/2026-11-23'), 'report-date');
  assert.equal(datePageKind('/monthly-report/2026-10'), 'monthly-archive');
  for (const route of ['/', '/about', '/decisions', '/monthly-report', '/reports', '/reports/new-delhi', '/new-delhi-visa-decisions']) {
    assert.equal(isDatePage(route), false, `${route} is not a dated page`);
  }
});

test('the sitemap holds no dated page and still lists the 58 real pages', () => {
  const rootRoutes = sitemapRoutes(read('sitemap.xml'));
  assert.equal(rootRoutes.length, 58, 'sitemap.xml URL count');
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
  assert.equal(total, 58, 'sitemap index URL count');
});

test('every dated page exists, is reachable by a real link, and carries noindex, follow', () => {
  const pages = datedFiles();
  // PR #542 added three dated pages on 16 December 2026
  // (/decisions/2026-12-15, /reports/ankara/2026-12-13 and
  // /reports/beijing/2026-12-15), taking the count from 125 to 128.
  // PR #552 added the 15 December 2026 New Delhi report
  // (/reports/new-delhi/2026-12-15), taking the count from 128 to 129.
  // PR #583 added the 16 December 2026 New Delhi report
  // (/reports/new-delhi/2026-12-16) and its decision view
  // (/decisions/2026-12-16), taking the count from 129 to 131.
  // The 13 December 2026 Abuja report (/reports/abuja/2026-12-13)
  // takes the count from 131 to 132. The 17 December 2026 New Delhi report
  // (/reports/new-delhi/2026-12-17) and its decision view
  // (/decisions/2026-12-17) take the count from 132 to 134.
  // The 18 December 2026 office updates added three dated pages, taking the
  // count from 134 to 137. The 20 December 2026 New Delhi report
  // (/reports/new-delhi/2026-12-20), the 21 December 2026 Beijing report
  // (/reports/beijing/2026-12-21) and its decision view
  // (/decisions/2026-12-21) take the count from 137 to 140. The 21 December
  // 2026 New Delhi report (/reports/new-delhi/2026-12-21) takes the count
  // from 140 to 141. The 22 December 2026 Dublin report
  // (/reports/dublin/2026-12-22) and its decision view
  // (/decisions/2026-12-22) take the count from 141 to 143. The 22 December
  // 2026 New Delhi report (/reports/new-delhi/2026-12-22) takes the count from
  // 143 to 144. The 23 and 24 December 2026 decision views
  // (/decisions/2026-12-23, /decisions/2026-12-24), the 23 December New Delhi
  // report (/reports/new-delhi/2026-12-23) and the 24 December Abu Dhabi
  // report (/reports/abu-dhabi/2026-12-24) take the count from 144 to 148.
  // The 20 December 2026 Ankara report (/reports/ankara/2026-12-20) takes the
  // count from 148 to 149. The 26 December 2026 Beijing report
  // (/reports/beijing/2026-12-26) takes the count from 149 to 150.
  assert.equal(pages.length, 150, 'dated page file count');
  assert.ok(fs.existsSync(DIST), 'run npm run build first');
  for (const [route, relative] of pages) {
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
  for (const slug of OFFICES) {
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
