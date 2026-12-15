#!/usr/bin/env node
/**
 * Insight and archive pages.
 *
 * Builds the original data study, the publication-schedule explainer, the
 * official-report archive and permalinks, the press/citation kit, embeddable
 * latest-file badges and the privacy-safe community aggregate. Everything is
 * derived from the public JSON files that already ship with the site; nothing
 * here estimates an individual applicant's chance of approval.
 *
 *   node tools/build/insight-pages.mjs --write   # refresh checked-in pages/assets
 *   node tools/build/insight-pages.mjs           # build all outputs into .pages-dist
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PAGES, splice } from './site-chrome.mjs';
import { SITE_ORIGIN } from './site-config.mjs';
import { loadFreshness, SNAPSHOT_OFFICES, timeHTML } from '../data/freshness.mjs';
import { expectedAfter, expectedDate } from '../../shared/publication-schedule.js';
import { longDate } from '../../shared/dates.js';
import { freshnessFooterHTML, freshnessHistoryHTML } from './freshness-ui.mjs';
import { OFFICE_SERIES_KIND } from './office-analysis.mjs';
import { reportSource } from './report-sources.mjs';
import { breadcrumbNav } from './breadcrumbs.mjs';
import { fragmentBody } from './merge-pages.mjs';
import { distinctReports } from './report-entries.mjs';
import { OFFICE_SLUGS, WEEKLY_OFFICE_SLUGS } from '../../shared/offices.js';

import { ROOT, SITE, MONTHS, WEEKDAYS, OFFICE_ORDER, OFFICE_META, CONTENT_PAGES, CSV_HEADER, readJson, loadInsightData, canonicalFreshness, publicationDateCopy, officeEntries, reportHistory, latestStats, monthlyVolume, newDelhiFileGrowth, reportArchiveStats, pct, num, shortDate, weekdayDate, HTML_ESCAPES, esc, csvCell, csv, shell, svgBarChart, barList, wilsonInterval, approvalRows, approvalChart, approvalBars, volumeRows, volumeChart, volumeBars, firstMonthLabel } from './insight-data.mjs';
import { studyPage, dublinNow, todayOfficeAnchor, todayPage, schedulePage, dataPage, pressPage } from './insight-pages-core.mjs';
import { badgeAlt, embedSnippet, embedAllSnippet, embedPage, httpUrl, signed, reportTitle, reportsIndexPage, officeReportsPage, reportDetailPage, badgeStatus, badgeSvg, allBadgeSvg, officeSummaryCsv, monthlyVolumeCsv, newDelhiGrowthCsv, snapshotMetadata, citationCff, zenodoMetadata } from './insight-archive-pages.mjs';
export { latestStats, loadInsightData, monthlyVolume, newDelhiFileGrowth, officeEntries, publicationDateCopy, reportArchiveStats, reportHistory } from './insight-data.mjs';

function writeFile(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function sitemapPath(loc) {
  try {
    return new URL(loc).pathname.replace(/\/$/, '') || '/';
  } catch {
    return String(loc || '').replace(/\/$/, '') || '/';
  }
}

function appendSitemap(distDir, additions) {
  const file = path.join(distDir, 'sitemap.xml');
  if (!fs.existsSync(file)) return 0;
  let xml = fs.readFileSync(file, 'utf8');
  const present = new Set([...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => sitemapPath(match[1])));
  const blocks = additions
    .filter((item) => item && item.loc && !present.has(sitemapPath(item.loc)))
    .map((item) => `  <url>\n    <loc>${item.loc}</loc>\n${item.lastmod ? `    <lastmod>${item.lastmod}</lastmod>\n` : ''}  </url>`);
  if (!blocks.length) return 0;
  xml = xml.replace('</urlset>', `${blocks.join('\n')}\n</urlset>`);
  fs.writeFileSync(file, xml);
  return blocks.length;
}

/**
 * Write every generated insight page, report permalink, badge and data export.
 * `writeSource` refreshes the checked-in copies in the repository instead of a
 * build directory, which is how the pages stay previewable without a build.
 */
export function buildInsightPages(options = {}) {
  const assetsRoot = path.resolve(options.assetsRootDir || ROOT);
  const sourceDir = path.resolve(options.writeSourceDir || assetsRoot);
  const distDir = path.resolve(options.distDir || path.join(ROOT, '.pages-dist'));
  const outDir = options.writeSource ? sourceDir : distDir;
  const data = loadInsightData(assetsRoot);
  const stats = latestStats(data);
  const asOf = stats.latestDate || String(data.meta.fileDate || '').slice(0, 10);
  const monthly = monthlyVolume(data);
  const growth = newDelhiFileGrowth(data);
  const archive = reportArchiveStats(data);

  const pages = {
    'irish-visa-decisions-today.html': todayPage(data),
    'data.html': dataPage(data),
    'data-study.html': studyPage(data),
    'when-are-visa-decisions-published.html': schedulePage(data),
    'embed.html': embedPage(data),
    'reports.html': reportsIndexPage(data),
  };
  const footer = freshnessFooterHTML(data.freshness);
  const todayFooter = freshnessFooterHTML(data.freshness, { includeTable: false, includeGlossary: false });
  const history = freshnessHistoryHTML(data.freshness);
  const withFooter = (html, includeHistory = false, footerHtml = footer) => {
    const extra = includeHistory && history
      ? `<section><h2>Observation history</h2>${history}</section>`
      : '';
    return html.replace('</main>', `${extra}${footerHtml}</main>`);
  };
  for (const [file, html] of Object.entries(pages)) {
    writeFile(path.join(outDir, file), withFooter(
      html,
      file === 'when-are-visa-decisions-published.html',
      file === 'irish-visa-decisions-today.html' ? todayFooter : footer,
    ));
  }
  // /press is retired and 301s to /about#press. Keep its body as a merge
  // source only; it must never be written as a standalone route again.
  const fragments = {
    'press.html': withFooter(pressPage(data)),
  };
  if (options.writeSource) {
    writeFile(path.join(sourceDir, 'content', 'merged', 'press.html'), `${fragmentBody(fragments['press.html'])}\n`);
  }

  let reportPages = 0;
  for (const office of data.offices) {
    const history = reportHistory(officeEntries(data, office.slug));
    writeFile(path.join(outDir, 'reports', `${office.slug}.html`), withFooter(officeReportsPage(data, office)));
    for (const { entry, prior, next } of history) {
      const date = String(entry.report_date).slice(0, 10);
      writeFile(path.join(outDir, 'reports', office.slug, `${date}.html`), withFooter(reportDetailPage(data, office, entry, prior, next)));
      reportPages += 1;
    }
  }

  for (const office of data.offices.filter((item) => Number(item.decisions) > 0)) {
    writeFile(path.join(outDir, 'badges', `${office.slug}.svg`), badgeSvg(office, data.freshness.bySlug[office.slug]));
  }
  writeFile(path.join(outDir, 'badges', 'all.svg'), allBadgeSvg(data));

  writeFile(path.join(outDir, 'data', 'study', 'office-summary.csv'), officeSummaryCsv(data));
  writeFile(path.join(outDir, 'data', 'study', 'monthly-volume.csv'), monthlyVolumeCsv(monthly));
  writeFile(path.join(outDir, 'data', 'study', 'new-delhi-file-growth.csv'), newDelhiGrowthCsv(growth));
  writeFile(path.join(outDir, 'data', 'study', 'approval-rates.svg'), approvalChart(data));
  writeFile(path.join(outDir, 'data', 'study', 'monthly-volume.svg'), volumeChart(monthly));

  if (asOf) {
    const snapshotDir = path.join(outDir, 'data', 'snapshots', asOf);
    writeFile(path.join(snapshotDir, 'office-summary.csv'), officeSummaryCsv(data));
    writeFile(path.join(snapshotDir, 'monthly-volume.csv'), monthlyVolumeCsv(monthly));
    writeFile(path.join(snapshotDir, 'metadata.json'), `${JSON.stringify(snapshotMetadata(data, asOf), null, 2)}\n`);
    writeFile(path.join(snapshotDir, 'CITATION.cff'), citationCff(data, asOf));
    writeFile(path.join(snapshotDir, 'zenodo.json'), zenodoMetadata(data, asOf));
  }

  let sitemapAdded = 0;
  if (!options.writeSource) {
    const additions = [
      ...CONTENT_PAGES
        .filter((page) => !page.retired)
        .map((page) => ({ loc: `${SITE}${page.route}`, lastmod: asOf })),
      { loc: `${SITE}/reports`, lastmod: archive.latest || asOf },
      ...data.offices.map((office) => ({ loc: `${SITE}/reports/${office.slug}`, lastmod: String(office.report_date || asOf).slice(0, 10) })),
      ...archive.rows.map(({ slug, entry }) => ({ loc: `${SITE}/reports/${slug}/${String(entry.report_date).slice(0, 10)}`, lastmod: String(entry.report_date).slice(0, 10) })),
    ];
    sitemapAdded = appendSitemap(distDir, additions);
  }

  return {
    outDir,
    pages: Object.keys(pages),
    fragments,
    reportPages,
    badges: data.offices.filter((office) => Number(office.decisions) > 0).length + 1,
    sitemapAdded,
    asOf,
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const writeSource = process.argv.includes('--write');
  const result = buildInsightPages({ writeSource });
  console.log(`Insight pages ${writeSource ? 'written' : 'built'}: ${result.pages.length} pages, ${result.reportPages} report permalinks, ${result.badges} badges` +
    (result.sitemapAdded ? `, ${result.sitemapAdded} sitemap entries` : '') + '.');
}
