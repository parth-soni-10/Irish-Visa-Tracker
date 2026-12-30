#!/usr/bin/env node
/**
 * Static monthly and weekly archive pages from stored dated decision rows.
 *
 * Every page is built from the three stored weekly office files (Abu Dhabi,
 * Abuja and Ankara). Only periods with at least one stored dated row get a
 * page. The generator removes stale archive pages when it runs, so a period
 * with no data cannot leave a page behind.
 *
 *   node tools/build/archive-pages.mjs --write   # refresh checked-in pages
 *   node tools/build/archive-pages.mjs           # build into .pages-dist
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { longDate } from '../../shared/dates.js';
import { breadcrumbNav } from './breadcrumbs.mjs';
import { esc, num, pct, shell, SITE } from './insight-data.mjs';
import { fitDescription } from './serp-fit.mjs';
import {
  ARCHIVE_INDEX_ROUTE,
  archiveFilePath,
  loadArchivePeriods,
  ROOT,
} from '../data/archive-periods.mjs';

const COVERAGE_NOTE = 'New Delhi, Beijing and Dublin publish cumulative lists or snapshots. Their rows are not dated to one month or one week and are not included in these totals.';
const NOT_RATE_NOTE = 'This is not an approval rate or a promise of an outcome.';

function joinWords(values) {
  const list = (values || []).filter(Boolean);
  if (list.length <= 1) return list[0] || '';
  if (list.length === 2) return `${list[0]} and ${list[1]}`;
  return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}

function dateLinks(dates) {
  const items = (dates || []).map((date) => `<time datetime="${esc(date)}">${esc(longDate(date))}</time>`);
  if (!items.length) return '&mdash;';
  if (items.length === 1) return items[0];
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

function coverageSentence(period) {
  const names = joinWords(period.offices.map((office) => office.name));
  const range = period.minDate === period.maxDate
    ? `report date ${longDate(period.minDate)}`
    : `report dates from ${longDate(period.minDate)} to ${longDate(period.maxDate)}`;
  return `These figures cover dated decisions from ${names}, with ${range}.`;
}

function periodIntro(period) {
  return period.kind === 'month'
    ? `In ${period.label}`
    : `In the week of ${period.label}`;
}

function periodSeo(period) {
  const description = fitDescription([
    `Ireland visa decisions ${period.label}: ${num(period.total)} dated decisions from Abu Dhabi, Abuja and Ankara, ${num(period.approved)} approved and ${num(period.refused)} refused. Not an approval rate.`,
    `Ireland visa decisions ${period.label}: ${num(period.total)} dated decisions, ${num(period.approved)} approved, ${num(period.refused)} refused. Not an approval rate.`,
    `Ireland visa decisions ${period.label}: ${num(period.total)} dated decisions. Not an approval rate.`,
  ]);
  return { title: period.title, description };
}

function periodSchema(period, title, description) {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebPage',
        '@id': `${SITE}${period.route}#webpage`,
        url: `${SITE}${period.route}`,
        name: title,
        description,
        inLanguage: 'en',
        dateModified: period.maxDate,
        isPartOf: { '@id': `${SITE}/#website` },
      },
      {
        '@type': 'BreadcrumbList',
        '@id': `${SITE}${period.route}#breadcrumb`,
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE}/` },
          { '@type': 'ListItem', position: 2, name: 'Visa decisions archive', item: `${SITE}${ARCHIVE_INDEX_ROUTE}` },
          { '@type': 'ListItem', position: 3, name: period.title, item: `${SITE}${period.route}` },
        ],
      },
    ],
  };
}

function officeRows(period) {
  return period.offices.map((office) => `<tr>
          <th scope="row"><a href="/${esc(office.slug)}-visa-decisions">${esc(office.name)}</a></th>
          <td class="num" data-label="Decisions">${num(office.decisions)}</td>
          <td class="num" data-label="Approved">${num(office.approved)}</td>
          <td class="num" data-label="Refused">${num(office.refused)}</td>
          <td class="num" data-label="Approval share">${pct(office.approved, office.decisions)}</td>
          <td data-label="Report dates">${dateLinks(office.dates)}</td>
        </tr>`).join('\n        ');
}

function periodPage(period, months, weeks) {
  const { title, description } = periodSeo(period);
  const siblings = period.kind === 'month' ? months : weeks;
  const index = siblings.findIndex((item) => item.key === period.key && item.kind === period.kind);
  const newer = index > 0 ? siblings[index - 1] : null;
  const older = index >= 0 && index < siblings.length - 1 ? siblings[index + 1] : null;
  const noun = period.kind === 'month' ? 'month' : 'week';
  const body = `    ${breadcrumbNav([
    { name: 'Home', href: '/' },
    { name: 'Visa decisions archive', href: ARCHIVE_INDEX_ROUTE },
    { name: period.label },
  ])}
    <h1>${esc(title)}</h1>
    <p class="page-meta">${esc(period.label)} &bull; Dated decisions from ${esc(joinWords(period.offices.map((office) => office.name)))} &bull; Not an approval rate</p>
    <p class="page-lede">${esc(periodIntro(period))}, the stored official files record <strong>${num(period.total)} decisions</strong>: <strong>${num(period.approved)} approved</strong> (${pct(period.approved, period.total)} approved share) and <strong>${num(period.refused)} refused</strong>. ${esc(coverageSentence(period))} ${NOT_RATE_NOTE}</p>
    <p class="small-note author-line">By <a href="/about">Parth Soni</a> in Dublin. Independent and unofficial: not an Irish government or visa service page.</p>

    <div class="study-grid">
      <div class="study-stat"><span class="status-kicker">Decisions</span><strong>${num(period.total)}</strong><span>Dated rows in this period</span></div>
      <div class="study-stat"><span class="status-kicker">Approved</span><strong>${num(period.approved)}</strong><span>${pct(period.approved, period.total)} approved share</span></div>
      <div class="study-stat"><span class="status-kicker">Refused</span><strong>${num(period.refused)}</strong><span>${pct(period.refused, period.total)} refused share</span></div>
      <div class="study-stat"><span class="status-kicker">Approval share</span><strong>${pct(period.approved, period.total)}</strong><span>Not an approval rate</span></div>
    </div>

    <section>
      <h2>Which offices and report dates this covers</h2>
      <p>${esc(coverageSentence(period))} The dates below are the report-period end dates printed in the stored weekly files. A decision in a weekly report may have been made earlier in that report period.</p>
      <p>${esc(COVERAGE_NOTE)}</p>
      <div class="table-wrap" role="region" aria-label="Office counts and report dates for ${esc(period.label)}" tabindex="0">
        <table class="office-table stack-table">
          <caption>Office counts and report dates for ${esc(period.label)}</caption>
          <thead><tr><th scope="col">Office</th><th scope="col">Decisions</th><th scope="col">Approved</th><th scope="col">Refused</th><th scope="col">Approval share</th><th scope="col">Report dates</th></tr></thead>
          <tbody>
        ${officeRows(period)}
          </tbody>
        </table>
      </div>
    </section>

    <section>
      <h2>What this page counts</h2>
      <p>Every figure on this page comes from stored rows dated in this period. No figure is estimated or copied from another page. The published decision files do not record nationality, so these are office counts, not counts for one country.</p>
      <p>Approval share is approved decisions divided by decisions with an outcome in the same stored rows. It describes the published file, not the chance that one person will be approved. ${NOT_RATE_NOTE}</p>
    </section>

    <p class="page-nav">
      <a href="${ARCHIVE_INDEX_ROUTE}">All months and weeks</a>
      ${newer ? `&middot; <a href="${newer.route}">Newer ${noun}: ${esc(newer.label)}</a>` : ''}
      ${older ? `&middot; <a href="${older.route}">Older ${noun}: ${esc(older.label)}</a>` : ''}
    </p>
    <p class="page-nav"><a href="/decisions">Decisions by date</a> &middot; <a href="/monthly-report">Monthly report</a> &middot; <a href="/reports">Official report archive</a> &middot; <a href="/data-study">Data study</a> &middot; <a href="/">All pages</a></p>`;

  return shell({
    route: period.route,
    title,
    description,
    body,
    jsonLd: periodSchema(period, title, description),
  });
}

function indexSeo(months, weeks) {
  const title = 'Ireland visa decisions archive';
  const description = fitDescription([
    `Ireland visa decisions by month and week from stored official files: ${months.length} months and ${weeks.length} weeks of dated counts from Abu Dhabi, Abuja and Ankara. Not an approval rate.`,
    `Ireland visa decisions archive: ${months.length} months and ${weeks.length} weeks of dated official counts. Not an approval rate.`,
    'Ireland visa decisions by month and week from stored official files. Not an approval rate.',
  ]);
  return { title, description };
}

function indexSchema(title, description, months, weeks) {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'CollectionPage',
        '@id': `${SITE}${ARCHIVE_INDEX_ROUTE}#webpage`,
        url: `${SITE}${ARCHIVE_INDEX_ROUTE}`,
        name: title,
        description,
        inLanguage: 'en',
        isPartOf: { '@id': `${SITE}/#website` },
        mainEntity: {
          '@type': 'ItemList',
          numberOfItems: months.length + weeks.length,
          itemListElement: [...months, ...weeks].map((period, position) => ({
            '@type': 'ListItem',
            position: position + 1,
            name: period.title,
            url: `${SITE}${period.route}`,
          })),
        },
      },
      {
        '@type': 'BreadcrumbList',
        '@id': `${SITE}${ARCHIVE_INDEX_ROUTE}#breadcrumb`,
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE}/` },
          { '@type': 'ListItem', position: 2, name: 'Visa decisions archive', item: `${SITE}${ARCHIVE_INDEX_ROUTE}` },
        ],
      },
    ],
  };
}

function indexPage(months, weeks) {
  const { title, description } = indexSeo(months, weeks);
  const monthLinks = months.map((period) => `<li><a href="${period.route}">${esc(period.label)}</a> &mdash; ${num(period.total)} decisions <span class="small-note">${num(period.approved)} approved, ${num(period.refused)} refused</span></li>`).join('\n        ');
  const weekLinks = weeks.map((period) => `<li><a href="${period.route}">${esc(period.label)}</a> &mdash; ${num(period.total)} decisions <span class="small-note">${num(period.approved)} approved, ${num(period.refused)} refused</span></li>`).join('\n        ');
  const body = `    ${breadcrumbNav([
    { name: 'Home', href: '/' },
    { name: 'Visa decisions archive' },
  ])}
    <h1>${esc(title)}</h1>
    <p class="page-meta">${months.length} months &bull; ${weeks.length} weeks &bull; Dated decisions from Abu Dhabi, Abuja and Ankara &bull; Not an approval rate</p>
    <p class="page-lede">Browse archived counts of dated Irish visa decisions by month and by week. Each page uses only the stored official files in the tracker and states the office and report dates behind the figures.</p>
    <p class="small-note author-line">By <a href="/about">Parth Soni</a> in Dublin. Independent and unofficial: not an Irish government or visa service page.</p>

    <p class="small-note"><strong>Coverage:</strong> These summaries count dated decisions from Abu Dhabi, Abuja and Ankara, using the report-period end dates printed in their stored weekly files. ${esc(COVERAGE_NOTE)} A page exists only when the stored files hold at least one dated row for that period. ${NOT_RATE_NOTE}</p>

    <section>
      <h2>Months</h2>
      <ul class="study-list">
        ${monthLinks || '<li>No month has stored dated decisions yet.</li>'}
      </ul>
    </section>

    <section>
      <h2>Weeks</h2>
      <ul class="study-list">
        ${weekLinks || '<li>No week has stored dated decisions yet.</li>'}
      </ul>
    </section>

    <p class="page-nav"><a href="/decisions">Decisions by date</a> &middot; <a href="/monthly-report">Monthly report</a> &middot; <a href="/reports">Official report archive</a> &middot; <a href="/data-study">Data study</a> &middot; <a href="/">All pages</a></p>`;

  return shell({
    route: ARCHIVE_INDEX_ROUTE,
    title,
    description,
    body,
    jsonLd: indexSchema(title, description, months, weeks),
  });
}

function writeFile(file, html) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, html);
}

/**
 * Generate the archive index and every period page into outDir. The archive
 * directory is replaced each run, so periods that no longer have data cannot
 * keep a stale page.
 */
export function buildArchivePages(options = {}) {
  const assetsRoot = path.resolve(options.assetsRootDir || ROOT);
  const writeSource = Boolean(options.writeSource);
  const outDir = writeSource ? assetsRoot : path.resolve(options.distDir || path.join(ROOT, '.pages-dist'));
  const periods = loadArchivePeriods(assetsRoot);
  const pages = [...periods.months, ...periods.weeks];
  fs.mkdirSync(outDir, { recursive: true });
  fs.rmSync(path.join(outDir, 'visa-decisions-archive'), { recursive: true, force: true });
  writeFile(path.join(outDir, 'visa-decisions-archive.html'), indexPage(periods.months, periods.weeks));
  for (const period of pages) {
    writeFile(path.join(outDir, archiveFilePath(period)), periodPage(period, periods.months, periods.weeks));
  }
  return {
    outDir,
    months: periods.months,
    weeks: periods.weeks,
    pages: pages.length,
    index: ARCHIVE_INDEX_ROUTE,
    latestDate: periods.latestDate,
    htmlFiles: [...pages.map((period) => period.route), ARCHIVE_INDEX_ROUTE],
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const writeSource = process.argv.includes('--write');
  const result = buildArchivePages({ writeSource });
  console.log(`Archive pages ${writeSource ? 'written' : 'built'}: ${result.pages} period page(s), ${result.months.length} month(s), ${result.weeks.length} week(s), plus 1 index.`);
}
