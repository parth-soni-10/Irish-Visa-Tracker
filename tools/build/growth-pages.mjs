#!/usr/bin/env node
/**
 * Operational growth pages that sit on top of the existing tracker data.
 *
 * The pages are deliberately plain HTML with a small amount of progressive
 * JavaScript: the date archive is gated to weekdays with real published data,
 * and the guides are source-linked so a search visitor can move from a
 * decision to the right next step without creating thin pages or legal advice.
 * Retired guides are emitted as merge fragments under content/merged, never as
 * standalone routes.
 *
 *   node tools/build/growth-pages.mjs --write   # refresh checked-in source pages
 *   node tools/build/growth-pages.mjs           # build into .pages-dist
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { PAGES, splice } from './site-chrome.mjs';
import { SITE_ORIGIN } from './site-config.mjs';
import { DATE_PAGE_ROBOTS, isDatePage } from './date-page-policy.mjs';
import { SNAPSHOT_OFFICES, officeTopFreshness, timeHTML } from '../data/freshness.mjs';
import { reportSource } from './report-sources.mjs';
import { breadcrumbNav } from './breadcrumbs.mjs';
import { fragmentBody } from './merge-pages.mjs';
import { distinctReports } from './report-entries.mjs';
import { HISTORY_START, buildVisaTracking, weekCell, weekLabel } from '../data/visa-tracking.mjs';
import { OFFICE_BY_SLUG, OFFICE_SLUGS } from '../../shared/offices.js';
import { loadDecisionPeriods, buildMyPlaceDataset, MIN_SAMPLE, INSUFFICIENT_MESSAGE } from '../data/decision-periods.mjs';
import { fitDescription, fitTitle } from './serp-fit.mjs';
import { loadSearcherQueries, searcherWordingBlock } from './searcher-wording.mjs';
import { officeWaitingStateHTML } from './freshness-ui.mjs';
import { aiAnswersBlock } from './ai-answers.mjs';
import { decisionsPageDatasetNode } from './dataset-schema.mjs';
import { OFFICE_META as SCHEDULE_OFFICE_META } from './insight-data.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SITE = SITE_ORIGIN;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];
const EDITORIAL_DATE = '2026-11-24';
const OFFICES = OFFICE_SLUGS;
const OFFICE_COUNTRIES = {
  'new-delhi': 'India, Bangladesh, Nepal and Sri Lanka',
  beijing: 'China, Hong Kong, Macau and Mongolia',
  'abu-dhabi': 'UAE, Qatar, Gulf states and North Africa',
  abuja: 'Nigeria, Ghana, Côte d’Ivoire and Senegal',
  ankara: 'Türkiye, Azerbaijan and Saudi residents',
  dublin: 'Pakistan and applications transferred to Dublin',
};
const OFFICE_META = Object.fromEntries(OFFICE_SLUGS.map((slug) => {
  const shared = OFFICE_BY_SLUG[slug];
  return [slug, {
    name: shared.name,
    route: shared.route,
    countries: OFFICE_COUNTRIES[slug],
    source: shared.sourceUrl,
  }];
}));
const readJson = (file, fallback) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
};
const CONTENT_DATES = readJson(path.join(ROOT, 'data', 'content-dates.json'), { pages: {} });
const REVIEW_FALLBACK = '2026-11-28';
const reviewedDate = (route) => String(CONTENT_DATES.pages && CONTENT_DATES.pages[route] || REVIEW_FALLBACK).slice(0, 10);
function latestManifestReportDate(manifest) {
  const dates = (Array.isArray(manifest && manifest.offices) ? manifest.offices : [])
    .map((office) => iso(office && office.report_date))
    .filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date))
    .sort();
  return dates.at(-1) || '';
}
function checkReviewedDate(data) {
  return latestManifestReportDate(data && data.manifest) || iso(data && (data.latestPublication || data.asOf));
}
const BYLINE_ROUTES = new Set([
  '/after-approval',
  '/after-refusal',
  '/check',
  '/decisions',
  '/irish-visa-decision-dates-2026',
  '/how-to-read-irish-visa-decision-list',
  '/approved-or-refused',
  '/new-delhi-or-dublin',
  '/vfs-reference-vs-application-number',
  '/methodology',
]);
function pageByline(route, reviewed = '') {
  const date = route === '/check' ? reviewed : (reviewed || reviewedDate(route));
  if (!date) return '';
  return `<p class="page-meta page-byline">By <a href="/about">Parth Soni</a> &bull; Last reviewed: <time datetime="${date}">${longDate(date)}</time></p>`;
}
const esc = (value) => String(value == null ? '' : value)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const num = (value) => (Number(value) || 0).toLocaleString('en-IE');
const pct = (part, total) => (total ? `${((part / total) * 100).toFixed(1)}%` : '0.0%');
const iso = (value) => String(value || '').slice(0, 10);
const longDate = (value) => {
  const [year, month, day] = iso(value).split('-');
  const monthName = MONTHS[Number(month) - 1];
  return year && monthName && day ? `${Number(day)} ${monthName} ${year}` : '';
};
const httpUrl = (value) => {
  const raw = String(value || '').trim();
  if (!/^https?:\/\//i.test(raw)) return '';
  try { return new URL(raw).href; } catch { return ''; }
};
const weekday = (value) => {
  const date = new Date(`${iso(value)}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.getUTCDay() !== 0 && date.getUTCDay() !== 6;
};

function pageDescriptor(route) {
  const page = PAGES.find((candidate) => candidate.route === route);
  if (page) return page;
  // Date pages sit under the Decisions by date nav item, like the report
  // permalinks sit under the report archive.
  if (route.startsWith('/decisions/')) return { route, current: '/decisions', skip: 'content' };
  return { route, current: null, skip: 'content' };
}

// Routes that also answer Markdown at `<route>.md`. The alternate link lets a
// crawler or agent find the Markdown copy without guessing the URL.
const MARKDOWN_ROUTES = new Set([
  '/after-approval',
  '/after-refusal',
]);

function shell({ route, title, description, body, jsonLd, robots, extraHead = '', extraScripts = '', reviewed = '' }) {
  const ld = jsonLd
    ? `  <script type="application/ld+json">\n${JSON.stringify(jsonLd, null, 2)}\n  </script>\n`
    : '';
  const byline = pageByline(route, reviewed);
  const bodyWithByline = BYLINE_ROUTES.has(route) && byline
    ? body.replace(/(<h1\b[^>]*>[\s\S]*?<\/h1>)/, `$1\n    ${byline}`)
    : body;
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(description)}">
  <link rel="canonical" href="${SITE}${route}">
${MARKDOWN_ROUTES.has(route) ? `  <link rel="alternate" type="text/markdown" href="${route}.md">\n` : ''}
${robots ? `  <meta name="robots" content="${esc(robots)}">\n` : ''}  <link rel="manifest" href="/manifest.json">
  <link rel="describedby" href="/llms.txt" type="text/plain">
  <meta name="theme-color" content="#ffffff">
  <meta property="og:type" content="article">
  <meta property="og:title" content="${esc(title)}">
  <meta property="og:description" content="${esc(description)}">
  <meta property="og:url" content="${SITE}${route}">
  <meta property="og:image" content="${SITE}/og-image.png">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta name="twitter:card" content="summary_large_image">
  <link rel="icon" href="/icon.svg" type="image/svg+xml">
  <link rel="apple-touch-icon" href="/apple-touch-icon.png">
  <link rel="stylesheet" href="/pages.css">
  <link rel="stylesheet" href="/site-chrome.css">
  <link rel="stylesheet" href="/styles/blueprint.css">
${extraHead}${ld}</head>
<body>
  <!-- site-chrome:start -->
  <!-- site-chrome:end -->
  <main id="main-content" tabindex="-1" class="page">
${bodyWithByline}
  </main>
  <!-- site-footer:start -->
  <!-- site-footer:end -->
  <script src="/scripts/time-mode.js" defer></script>
  <script src="/site-chrome.js" defer></script>
${extraScripts}</body>
</html>
`;
  return splice(html, pageDescriptor(route));
}

function applicationNumberFormat(officeFile) {
  const rows = officeFile && Array.isArray(officeFile.decisions) ? officeFile.decisions : [];
  const numbers = rows
    .filter((row) => row && /^(approved|refused|accepted|rejected)$/i.test(String(row.decision || '').trim()))
    .map((row) => String(row.number || '').trim())
    .filter(Boolean);
  if (!numbers.length) return 'not published';
  const shapes = new Set(numbers.map((number) => {
    const digits = number.replace(/\D/g, '');
    if (!digits) return '';
    const prefix = number.replace(/[\s\d-]/g, '').toUpperCase();
    return prefix ? `${prefix} ${digits.length} digit` : `${digits.length} digit`;
  }).filter(Boolean));
  if (shapes.size === 1) {
    const shape = [...shapes][0];
    const match = /^(IRL )?(\d+) digit$/.exec(shape);
    if (match) return `${match[2]}-digit number`;
    return shape;
  }
  if (shapes.size > 1 && [...shapes].every((shape) => /^(IRL )?(\d+) digit$/.test(shape))) {
    const lengths = new Set([...shapes].map((shape) => shape.replace(/^IRL /, '')));
    if (lengths.size === 1) return `${[...lengths][0]}-digit number`;
  }
  return 'mixed number formats';
}

export function loadGrowthData(assetsRoot = ROOT) {
  const dataDir = path.join(assetsRoot, 'data');
  const manifest = readJson(path.join(dataDir, 'data_manifest.json'), { offices: [] });
  const reports = readJson(path.join(dataDir, 'reports', 'index.json'), { offices: {} });
  const freshness = readJson(path.join(dataDir, 'freshness.json'), { offices: [] });
  const meta = readJson(path.join(dataDir, 'visa_meta.json'), {});
  const figureHistory = readJson(path.join(dataDir, 'office-figure-history.json'), { version: 1, entries: [] });
  const officeFiles = {};
  for (const slug of OFFICES) {
    officeFiles[slug] = readJson(path.join(dataDir, `embassy-${slug}.json`), null);
  }
  const bySlug = new Map();
  for (const slug of OFFICES) {
    const record = (Array.isArray(manifest.offices) ? manifest.offices : [])
      .find((office) => office && office.slug === slug) || {};
    bySlug.set(slug, { ...OFFICE_META[slug], ...record, slug });
  }
  const freshBySlug = new Map();
  for (const office of Array.isArray(freshness.offices) ? freshness.offices : []) {
    if (office && office.slug) freshBySlug.set(office.slug, office);
  }
  const reportEntries = [];
  const generatedReportEntries = [];
  for (const slug of OFFICES) {
    const kept = [];
    for (const entry of distinctReports(reports && reports.offices && reports.offices[slug])) {
      const date = iso(entry && entry.report_date);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
      reportEntries.push({ slug, date, entry });
      // Match the report-page generator: repeated checks of an unchanged
      // list collapse to one permalink so the hub never links a 404.
      kept.push({ slug, date, entry });
    }
    generatedReportEntries.push(...kept);
  }
  const dates = reportEntries.map((item) => item.date).sort();
  const asOf = String(meta.fileDate || dates.at(-1) || '').slice(0, 10);
  // The hub describes all six offices, not only New Delhi. Track the newest
  // publication separately so its dateModified does not lag a newer Dublin or
  // weekly report that is already linked on the page.
  const latestPublication = [asOf, dates.at(-1) || '']
    .filter(Boolean)
    .sort()
    .at(-1) || '';
  const numberFormatBySlug = new Map(OFFICES.map((slug) => [slug, applicationNumberFormat(officeFiles[slug])]));
  return { manifest, reports, freshness, meta, figureHistory, bySlug, freshBySlug, officeFiles, numberFormatBySlug, reportEntries, generatedReportEntries, asOf, latestPublication };
}

function buildDateArchives(data) {
  const grouped = new Map();
  for (const item of data.generatedReportEntries) {
    if (!weekday(item.date)) continue;
    if (!grouped.has(item.date)) grouped.set(item.date, new Map());
    const byOffice = grouped.get(item.date);
    const decisions = Number(item.entry.decisions) || 0;
    if (!byOffice.has(item.slug) || decisions > (Number(byOffice.get(item.slug).entry.decisions) || 0)) {
      byOffice.set(item.slug, item);
    }
  }
  return [...grouped.entries()].map(([date, byOffice]) => {
    const reports = [...byOffice.values()];
    const total = reports.reduce((sum, item) => sum + (Number(item.entry.decisions) || 0), 0);
    const approved = reports.reduce((sum, item) => sum + (Number(item.entry.approved) || 0), 0);
    const refused = reports.reduce((sum, item) => sum + (Number(item.entry.refused) || 0), 0);
    return { date, reports, total, approved, refused };
  }).filter((archive) => archive.total >= 10)
    .sort((a, b) => b.date.localeCompare(a.date));
}

function archiveLead(archive, data) {
  const largest = archive.reports
    .slice()
    .sort((a, b) => (Number(b.entry.decisions) || 0) - (Number(a.entry.decisions) || 0))[0];
  const largestOffice = largest ? data.bySlug.get(largest.slug) : null;
  if (archive.reports.length === 1 && largestOffice) {
    return `${num(archive.total)} decisions in the ${esc(largestOffice.name)} report, ${pct(archive.approved, archive.total)} approved.`;
  }
  return `${num(archive.total)} decisions across ${archive.reports.length} offices, ${pct(archive.approved, archive.total)} approved` +
    (largestOffice ? `; ${esc(largestOffice.name)} led with ${num(Number(largest.entry.decisions) || 0)}` : '') + '.';
}

function monthLabel(key) {
  const [year, month] = String(key).split('-');
  return `${MONTHS[Number(month) - 1] || month} ${year}`;
}

export function decisionsIndexSeo(data, archives) {
  const realDate = iso(data.freshness && (data.freshness.as_of || data.freshness.generated_at))
    || (archives[0] ? archives[0].date : data.asOf || '');
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(realDate);
  const title = validDate
    ? fitTitle([
      `Ireland visa decisions by date — ${shortDate(realDate)} | Tracker`,
      `Ireland visa decisions by date — ${shortDate(realDate).replace(/ \d{4}$/, '')} | Tracker`,
      'Ireland visa decisions by date | Tracker',
    ])
    : 'Ireland visa decisions by date | Tracker';
  const description = validDate
    ? fitDescription([
      `Ireland visa decisions for ${longDate(realDate)}: weekday archive with office counts, source reports and links to the latest decisions. Not an approval rate.`,
      `Ireland visa decisions for ${longDate(realDate)}: weekday archive with office counts and source reports. Not an approval rate.`,
      `Ireland visa decisions by date: weekday archive with office counts and source reports. Not an approval rate.`,
    ])
    : 'Ireland visa decisions by date: weekday archive with office counts and source reports. Not an approval rate.';
  return { title, description, date: validDate ? realDate : '' };
}

function decisionsIndexPage(data, archives) {
  const seo = decisionsIndexSeo(data, archives);
  const currentDate = seo.date || EDITORIAL_DATE;
  const checked = data.freshness
    ? (data.freshness.generated_at || (data.freshness.offices || []).map((office) => office.last_attempt_at).filter(Boolean).sort().pop() || '')
    : '';
  const months = new Map();
  for (const archive of archives) {
    const key = archive.date.slice(0, 7);
    if (!months.has(key)) months.set(key, []);
    months.get(key).push(archive);
  }
  const monthSections = [...months.entries()].map(([key, list]) => {
    const items = list.map((archive) => `<li><a href="/decisions/${archive.date}">${esc(longDate(archive.date))}</a> — ${archiveLead(archive, data)}</li>`).join('\n');
    return `<section>
      <h2>${esc(monthLabel(key))}</h2>
      <p class="small-note">${list.length} date page${list.length === 1 ? '' : 's'}, newest ${esc(longDate(list[0].date))}.</p>
      <ul class="study-list row-link-list">${items}</ul>
    </section>`;
  }).join('\n    ');
  const body = `    ${breadcrumbNav([
    { name: 'Home', href: '/' },
    { name: 'Decisions by date' },
  ])}
    <h1>Ireland visa decisions today and by date — ${esc(longDate(currentDate))}</h1>
    <p class="page-meta">Weekdays only &bull; At least 10 published decisions &bull; Six offices</p>
    <p class="page-freshness small-note" data-page-updated><strong>Last updated:</strong> <time datetime="${esc(currentDate)}">${esc(longDate(currentDate))}</time>${checked ? ` &middot; <strong>Last checked:</strong> ${timeHTML(checked)}` : ''} &middot; <a href="/status">Office status</a></p>
    <p class="page-lede">Ireland visa decisions today, ${esc(longDate(currentDate))}: one page per weekday where the six offices' public files contain at least 10 decisions. Irish visa decisions by date is the archive view: it answers what was published on a given day, which offices published it, and how many of those decisions were approved or refused. Each date page links to the exact report page and the office's official file, so a count can be checked at source. Weekends and days with no publication are deliberately not generated; a date is the report's own publication date, not the date an individual application was decided. Use the month sections below to move from a date to the offices that published that day, or open an office page for its full report history and latest file.</p>
    ${monthSections || '<section><h2>Dates in the archive</h2><p>No date currently clears the minimum data threshold.</p></section>'}
    <section>
      <h2>Why some dates are missing</h2>
      <p>A date page is only published for a weekday with at least 10 decisions in the archived reports. That prevents thousands of thin pages for weekends, bank holidays and days when an office did not publish. The absence of a date page is not a statement about any application.</p>
      <p class="country-links">${COUNTRY_LINKS}</p>
      <p class="country-note">${COUNTRY_NOTE}</p>
      <p class="page-nav"><a href="/visa-decisions-archive">Monthly and weekly archive</a> &middot; <a href="/reports">Official report archive</a> &middot; <a href="/irish-visa-decision-dates-2026">Irish visa decision dates 2026</a> &middot; <a href="/daily-summaries">New Delhi daily decision counts</a> &middot; <a href="/how-to-read-irish-visa-decision-list">How to read the list</a> &middot; <a href="/methodology">Methodology</a> &middot; <a href="/">All pages</a></p>
    </section>`;
  return shell({
    route: '/decisions',
    title: seo.title,
    description: seo.description,
    body,
    jsonLd: {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'CollectionPage',
          url: `${SITE}/decisions`,
          name: 'Irish visa decisions by date',
          inLanguage: 'en',
          dateModified: archives[0] ? archives[0].date : data.asOf || EDITORIAL_DATE,
          isPartOf: { '@id': `${SITE}/#website` },
        },
        decisionsPageDatasetNode(data.manifest),
      ],
    },
  });
}

function irishVisaDecisionDates2026Page(data, archives) {
  const byMonth = new Map();
  const monthFor = (date) => {
    const key = String(date).slice(0, 7);
    if (!byMonth.has(key)) byMonth.set(key, { reports: [] });
    return byMonth.get(key);
  };
  for (const item of data.generatedReportEntries) {
    const date = iso(item.date);
    if (!date.startsWith('2026-')) continue;
    monthFor(date).reports.push(item);
  }
  const months = [...byMonth.keys()].sort().reverse();
  const officeColumns = OFFICES.map((slug) => ({ slug, name: data.bySlug.get(slug).name }));
  const dayOf = (date) => String(Number(date.slice(8, 10)));
  const shortDay = (date) => `${dayOf(date)} ${MONTHS[Number(date.slice(5, 7)) - 1].slice(0, 3)}`;
  const monthRows = months.map((key) => {
    const group = byMonth.get(key);
    const counts = officeColumns.map((office) => group.reports.filter((item) => item.slug === office.slug).length);
    const cells = counts.map((count, index) => `<td data-label="${esc(officeColumns[index].name)}">${count ? num(count) : '—'}</td>`).join('');
    const dates = group.reports.map((item) => iso(item.date)).sort();
    const span = dates.length === 1 ? dayOf(dates[0]) : `${dayOf(dates[0])}–${dayOf(dates[dates.length - 1])}`;
    return `<tr><th scope="row">${esc(monthLabel(key))}</th>${cells}<td data-label="Reports">${num(counts.reduce((sum, count) => sum + count, 0))}</td><td data-label="Report dates">${span}</td></tr>`;
  }).join('\n        ');
  const yearEntries = data.generatedReportEntries.filter((item) => iso(item.date).startsWith('2026-'));
  const officeTotals = officeColumns.map((office) => yearEntries.filter((item) => item.slug === office.slug).length);
  const reportCount = yearEntries.length;
  // Beijing and Dublin publish snapshot checks: the same list observed again is
  // not a new dated report, so the page states the split rather than calling
  // all 69 pages dated.
  const datedCount = yearEntries.filter((item) => !SNAPSHOT_OFFICES.has(item.slug)).length;
  const snapshotCount = reportCount - datedCount;
  const yearDates = yearEntries.map((item) => iso(item.date)).sort();
  const yearSpan = yearDates.length ? `${shortDay(yearDates[0])}–${shortDay(yearDates[yearDates.length - 1])}` : '—';
  const totalRow = `<tr><th scope="row">2026 total</th>${officeTotals.map((count) => `<td>${num(count)}</td>`).join('')}<td>${num(reportCount)}</td><td>${yearSpan}</td></tr>`;
  const body = `    ${breadcrumbNav([
    { name: 'Home', href: '/' },
    { name: 'Irish visa decision dates 2026' },
  ])}
    <h1>Irish visa decision dates 2026: reports by month and office</h1>
    <p class="page-meta">${num(reportCount)} report pages &bull; ${num(datedCount)} dated + ${num(snapshotCount)} snapshot checks &bull; ${yearSpan}</p>
    <p class="page-lede">Each month’s report pages by office — dated reports and snapshot checks — with the range of report dates and links to the <a href="/reports">report archive</a> and the <a href="/decisions">weekday archive</a>. A date is the report’s publication date or period end, not necessarily the day an individual application was decided. A missing date is a publication gap, not a refusal.</p>
    <div class="study-grid">
      <div class="study-stat"><span class="status-kicker">Report pages</span><strong>${num(reportCount)}</strong><span>${num(datedCount)} dated + ${num(snapshotCount)} snapshot checks</span></div>
      <div class="study-stat"><span class="status-kicker">Months</span><strong>${num(months.length)}</strong><span>With a report page</span></div>
      <div class="study-stat"><span class="status-kicker">Offices</span><strong>6</strong><span>With published decision files</span></div>
    </div>
    <section>
      <h2>Month by month</h2>
      <div class="table-wrap" role="region" aria-label="2026 report pages by month and office" tabindex="0">
        <table class="office-table stack-table">
          <caption>Report pages per office: dated reports plus snapshot checks; nothing is summed across files.</caption>
          <thead><tr><th scope="col">Month</th>${officeColumns.map((office) => `<th scope="col"><a href="/reports/${office.slug}">${esc(office.name)}</a></th>`).join('')}<th scope="col">Reports</th><th scope="col">Report dates</th></tr></thead>
          <tbody>
        ${monthRows || '<tr><td colspan="9">No report pages are archived for 2026 yet.</td></tr>'}
        ${monthRows ? totalRow : ''}
          </tbody>
        </table>
      </div>
      <p class="study-downloads">
        <a class="btn primary" href="/reports">Every dated report</a>
        <a class="btn" href="/decisions">Weekday date archive</a>
      </p>
    </section>
    <section>
      <h2>What the dates mean</h2>
      <ul class="study-list">
        <li><strong>This table</strong> counts the report pages the tracker holds for each office and month. It is a publication count, not a decision total: New Delhi’s file is cumulative, and a snapshot check can see the same list twice.</li>
        <li><strong>Dated reports and snapshot checks</strong> are linked one by one in the <a href="/reports">report archive</a>. New Delhi’s file date is the official-file date; weekly reports use their period-end date.</li>
        <li><strong>Date pages</strong> group reports whose own publication date matches the date, but only for weekdays with at least 10 decisions. They live in the <a href="/decisions">weekday archive</a>.</li>
        <li><strong>Decision date</strong> is the date attached to a published row when the office provides one. It can differ from the report date, especially for weekly reports.</li>
        <li><strong>A missing date</strong> means no report cleared the archive threshold or no file was published. It is not evidence that an application was refused.</li>
      </ul>
      <p class="page-nav"><a href="/decisions">Browse by date</a> &middot; <a href="/reports">Official report archive</a> &middot; <a href="/irish-visa-decisions-today">Newest files by office</a> &middot; <a href="/how-to-read-irish-visa-decision-list">How to read the list</a> &middot; <a href="/methodology">Methodology</a> &middot; <a href="/">All pages</a></p>
    </section>`;
  return shell({
    route: '/irish-visa-decision-dates-2026',
    title: 'Irish Visa Decision Dates 2026 — Reports by Month and Office',
    description: 'How many report pages each office published in each month of 2026 — dated reports and snapshot checks — with the report dates and links to both archives.',
    body,
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      url: `${SITE}/irish-visa-decision-dates-2026`,
      name: 'Irish visa decision dates 2026',
      inLanguage: 'en',
      dateModified: data.latestPublication || EDITORIAL_DATE,
      isPartOf: { '@id': `${SITE}/#website` },
    },
  });
}

export function dateArchiveSeo(archive) {
  const date = iso(archive.date);
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(date);
  const title = validDate
    ? fitTitle([
      `Irish visa decisions — ${longDate(date)} | Tracker`,
      `Irish visa decisions — ${shortDate(date)} | Tracker`,
      'Irish visa decisions by date | Tracker',
    ])
    : 'Irish visa decisions by date | Tracker';
  const description = validDate
    ? fitDescription([
      `${num(archive.total)} Irish visa decisions in official reports dated ${longDate(date)}: ${num(archive.approved)} approved and ${num(archive.refused)} refused.`,
      `${num(archive.total)} Irish visa decisions in official reports dated ${longDate(date)}: ${num(archive.approved)} approved, ${num(archive.refused)} refused.`,
      `${num(archive.total)} Irish visa decisions dated ${longDate(date)}.`,
      `Irish visa decisions dated ${longDate(date)}.`,
    ])
    : 'Irish visa decisions by date from official reports.';
  return { title, description };
}

function dateArchivePage(data, archive, archives) {
  const index = archives.findIndex((item) => item.date === archive.date);
  const newer = index > 0 ? archives[index - 1] : null;
  const older = index >= 0 && index < archives.length - 1 ? archives[index + 1] : null;
  const rows = OFFICES.map((slug) => {
    const item = archive.reports.find((report) => report.slug === slug);
    const office = data.bySlug.get(slug);
    if (!item) return `<tr><th scope="row">${esc(office.name)}</th><td>—</td><td>—</td><td>—</td><td>No dated report</td></tr>`;
    const entry = item.entry;
    const decisions = Number(entry.decisions) || 0;
    const approved = Number(entry.approved) || 0;
    const refused = Number(entry.refused) || 0;
    const resolved = reportSource(entry, office);
    const source = httpUrl(resolved.href);
    return `<tr>
      <th scope="row"><a href="/${slug}-visa-decisions">${esc(office.name)}</a></th>
      <td>${num(decisions)}</td>
      <td>${num(approved)}</td>
      <td>${num(refused)}</td>
      <td><a href="/reports/${slug}/${archive.date}">Report page</a>${source ? ` &middot; <a href="${esc(source)}" rel="noopener">${resolved.retired ? 'official page' : 'official file'}</a>` : ''}</td>
    </tr>`;
  }).join('\n');
  const body = `    ${breadcrumbNav([
    { name: 'Home', href: '/' },
    { name: 'Decisions by date', href: '/decisions' },
    { name: longDate(archive.date) },
  ])}
    <h1>Irish visa decisions published on ${esc(longDate(archive.date))}</h1>
    <p class="page-meta">${num(archive.total)} decisions &bull; ${num(archive.approved)} approved &bull; ${num(archive.refused)} refused &bull; ${esc(pct(archive.approved, archive.total))} approved share</p>
    <p class="page-lede"><strong>On ${esc(longDate(archive.date))}, ${archiveLead(archive, data)}</strong> This page groups the official reports whose own publication date is ${esc(longDate(archive.date))}. It exists because the date is a weekday with at least 10 published decisions. Counts are published rows, not applications received; a number that is absent from one file may be in another office's file or still awaiting publication.</p>
    <section>
      <h2>All office counts</h2>
      <div class="table-wrap" role="region" aria-label="Office counts for ${esc(longDate(archive.date))}" tabindex="0">
        <table class="office-table stack-table">
          <caption>Published rows by office; “No dated report” means no file dated that day, not zero applications</caption>
          <thead><tr><th scope="col">Office</th><th scope="col">Decisions</th><th scope="col">Approved</th><th scope="col">Refused</th><th scope="col">Source</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <p class="small-note">Official source links are in the Source column. Independent and unofficial; a missing row is not a refusal. <a href="/contact?report_date=${archive.date}#report-error">Report a correction for this date</a>.</p>
    </section>
    <section>
      <h2>What this date page can and cannot tell you</h2>
      <ul class="study-list">
        <li><strong>It can</strong> show which reports are dated that day and the counts printed in them.</li>
        <li><strong>It can</strong> link to the exact report page and the office's official file.</li>
        <li><strong>It cannot</strong> tell you that your application was decided on this date, or why a decision was made.</li>
        <li><strong>It cannot</strong> stand in for your decision letter. A missing number is not a refusal.</li>
      </ul>
      <p class="page-nav">
        ${newer ? `<a href="/decisions/${newer.date}">Newer: ${esc(longDate(newer.date))}</a>` : 'Newer date: none'}
        &middot; <a href="/decisions">All dates</a> &middot;
        ${older ? `<a href="/decisions/${older.date}">Older: ${esc(longDate(older.date))}</a>` : 'Older date: none'}
      </p>
      <p class="page-nav"><a href="/irish-visa-decisions-today">Newest file from every office</a> &middot; <a href="/visa-decisions-archive">Older periods: monthly and weekly archive</a> &middot; <a href="/reports">Official report archive</a> &middot; <a href="/monthly-report">Monthly report</a> &middot; <a href="/">All pages</a></p>
    </section>`;
  const seo = dateArchiveSeo(archive);
  return shell({
    route: `/decisions/${archive.date}`,
    title: seo.title,
    description: seo.description,
    body,
    robots: DATE_PAGE_ROBOTS,
    jsonLd: {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'Article',
          '@id': `${SITE}/decisions/${archive.date}#article`,
          headline: `Irish visa decisions published on ${longDate(archive.date)}`,
          description: `${num(archive.total)} decisions across ${archive.reports.length} official reports dated ${longDate(archive.date)}.`,
          url: `${SITE}/decisions/${archive.date}`,
          datePublished: archive.date,
          dateModified: archive.date,
          inLanguage: 'en',
          isPartOf: { '@id': `${SITE}/#website` },
        },
        {
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'Tracker', item: `${SITE}/` },
            { '@type': 'ListItem', position: 2, name: 'Decisions by date', item: `${SITE}/decisions` },
            { '@type': 'ListItem', position: 3, name: longDate(archive.date), item: `${SITE}/decisions/${archive.date}` },
          ],
        },
      ],
    },
  });
}

function afterApprovalPage(data) {
  const asOf = data.asOf || EDITORIAL_DATE;
  const body = `    <h1>Approved: what happens after an Irish visa decision</h1>
    <p class="page-meta">General information &bull; Not legal advice</p>
    <p class="page-lede">An approval in a published decision file means the visa office granted the application. It is not the same as a residence permission, and it does not guarantee entry at the border. The decision letter and the visa in your passport are the authoritative documents.</p>

    <section>
      <h2>1. Wait for the passport and the decision letter</h2>
      <p>The office or its visa application centre will tell you how to submit or collect your passport. Do not book non-refundable travel until your passport is back and you have checked the visa. A published decision can appear before the passport is returned.</p>
      <p>Keep the decision letter. It identifies the application, the visa type and any conditions. If the letter has not arrived, contact the office or VFS centre that handled the application, not the tracker.</p>
    </section>

    <section>
      <h2>2. Check the visa before you travel</h2>
      <ul class="study-list">
        <li><strong>Identity details</strong> — your name and passport number must match the passport you will travel on.</li>
        <li><strong>Validity</strong> — check the “from” and “until” dates and whether the visa is single or multiple entry.</li>
        <li><strong>Conditions</strong> — the visa may be tied to a course, employer, sponsor or purpose of travel.</li>
        <li><strong>Transit</strong> — a separate transit visa may be needed if you travel through another country.</li>
      </ul>
      <p>If anything is wrong, contact the issuing office before travelling. The tracker cannot change a visa or correct a decision.</p>
    </section>

    <section>
      <h2>3. Registration and arrival</h2>
      <p>Some visa types require registration or an appointment after arrival; others do not. The requirement depends on your permission and length of stay, so check the <a href="https://www.irishimmigration.ie/" rel="noopener">Immigration Service Delivery</a> guidance for your category. A visa permits you to seek entry; the border officer decides whether you may enter.</p>
      <p>Carry your decision letter, passport, insurance and the documents you used in the application. Do not rely on a screenshot of this tracker at the border.</p>
    </section>

    <section>
      <h2>Official sources</h2>
      <ul class="study-list">
        <li><a href="https://www.irishimmigration.ie/visa-decisions/" rel="noopener">ISD visa decisions</a> — what happens after an application is decided.</li>
        <li><a href="https://www.irishimmigration.ie/" rel="noopener">Immigration Service Delivery</a> — permission types, registration and arrival guidance.</li>
        <li><a href="https://visa.vfsglobal.com/" rel="noopener">VFS Global</a> — passport return and collection at the centre that handled the application.</li>
        <li><a href="/${data.offices ? '' : ''}status">Tracker data status</a> — last successful check for each office.</li>
      </ul>
      <p class="small-note">This page is general information, not immigration or legal advice. If your circumstances are complex, use a qualified adviser or the official office that issued the decision.</p>
      <p class="page-nav"><a href="/approved-or-refused">Approved or refused: comparison</a> &middot; <a href="/after-refusal">After a refusal</a> &middot; <a href="/how-to-read-irish-visa-decision-list">How to read the list</a> &middot; <a href="/find-my-office">Find my office</a> &middot; <a href="/missing-decision">Missing number</a> &middot; <a href="/methodology">Methodology</a> &middot; <a href="/">All pages</a></p>
    </section>`;
  return shell({
    route: '/after-approval',
    title: 'Approved: what happens after an Irish visa decision',
    description: 'What an approved Irish visa decision means, how passport return usually works, what to check on the visa, and which official sources to use before booking travel.',
    body,
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: [
        ['Does an approved decision mean I can enter Ireland?', 'No. A visa permits you to seek entry; the border officer decides whether you may enter. Check the visa and carry your decision letter and supporting documents.'],
        ['Can I book travel before my passport is returned?', 'Wait until your passport is back and you have checked the visa. A published decision can appear before passport return.'],
        ['Is the tracker my official decision?', 'No. The decision letter and the visa are authoritative. The tracker is an independent record of published decision files.'],
      ].map(([question, answer]) => ({
        '@type': 'Question',
        name: question,
        acceptedAnswer: { '@type': 'Answer', text: answer },
      })),
    },
  });
}

export function afterRefusalPage(data) {
  const asOf = data.asOf || EDITORIAL_DATE;
  const body = `    <h1>Refused: appeal, review or reapply for an Irish visa</h1>
    <p class="page-meta">General information &bull; Not legal advice</p>
    <p class="page-lede">A refusal is a decision on one application, not a permanent ban. The refusal letter should give the reasons and say whether you have a right of appeal. Read that letter first: appeal routes and deadlines depend on the visa type and the office that decided the application.</p>

    <section>
      <h2>1. Read the refusal letter before doing anything else</h2>
      <p>The letter identifies the reasons and any available remedy. Do not rely on a generic internet template, and do not assume that a missing application number in a published file is a refusal. The tracker records published decisions; it does not decide appeals or hold your file.</p>
      <p>If the letter has not arrived, contact the visa office or VFS centre that handled the application. Keep the envelope, email and any reference numbers.</p>
    </section>

    <section>
      <h2>2. Check whether an appeal is available</h2>
      <p><strong>Short-stay visas:</strong> from 1 June 2026, applicants can no longer appeal the refusal of a short-stay visa application, except where the application was made under the EU Free Movement Directive (2004/38/EC). Check the <a href="https://www.irishimmigration.ie/appeal-a-negative-decision/" rel="noopener">ISD appeal guidance</a> and your letter for the current rule.</p>
      <p><strong>Other visa categories:</strong> the letter will say whether an appeal is available and how to submit it. Appeal deadlines are strict. Address every reason given in the refusal; additional documents must usually be submitted with the appeal. An appeal is not a guarantee of a different outcome.</p>
      <p>Office-specific instructions can differ. Check the <a href="https://www.irishimmigration.ie/visa-offices/" rel="noopener">ISD visa offices</a> page and the office that issued the decision. If you are unsure about a deadline, contact that office rather than waiting.</p>
    </section>

    <section>
      <h2>3. Reapplying is a new application</h2>
      <p>If you reapply, you will usually need a new application, a new fee and a new decision. Address the reasons in the earlier refusal and provide the evidence that was missing or unclear. Do not submit false or altered documents. A new application does not automatically preserve an appeal right or a place in a queue.</p>
      <p>If your circumstances have changed, explain the change with evidence. The tracker cannot tell you whether a new application will succeed.</p>
    </section>

    <section>
      <h2>Office differences</h2>
      <p>Appeals and queries are handled by the office that decided the application. These pages link to each office's published decisions and official source:</p>
      <ul class="report-office-list">
        ${OFFICES.map((slug) => {
          const office = data.bySlug.get(slug);
          return `<li><a href="${office.route}">${esc(office.name)} visa decisions</a> <span class="small-note">${esc(office.countries)}</span></li>`;
        }).join('')}
      </ul>
    </section>

    <section>
      <h2>Official sources</h2>
      <ul class="study-list">
        <li><a href="https://www.irishimmigration.ie/appeal-a-negative-decision/" rel="noopener">ISD: appeal a negative decision</a> — who can appeal, how to submit and what happens next.</li>
        <li><a href="https://www.irishimmigration.ie/visa-decisions/" rel="noopener">ISD visa decisions</a> — processing and decision information.</li>
        <li><a href="https://www.irishimmigration.ie/visa-offices/" rel="noopener">ISD visa offices</a> - the office that handles your country or application.</li>
        <li><a href="https://www.ombudsman.ie/" rel="noopener">Office of the Ombudsman</a> - if you believe a public body handled an application unfairly. The Ombudsman does not decide visa appeals and cannot overturn a refusal.</li>
        <li><a href="https://www.irishimmigration.ie/" rel="noopener">ISD contact routes</a> - the official way to ask about a decision or a delay; use the office that issued the decision.</li>
        <li><a href="/visa-processing-times">Tracker processing times</a> — current published queues, with caveats.</li>
      </ul>
      <p class="small-note">This page is general information, not immigration or legal advice. Appeal deadlines and rights are set by the official decision and the applicable rules; confirm them with the issuing office.</p>
      <p class="page-nav"><a href="/approved-or-refused">Approved or refused: comparison</a> &middot; <a href="/after-approval">After approval</a> &middot; <a href="/how-to-read-irish-visa-decision-list">How to read the list</a> &middot; <a href="/missing-decision">Missing number</a> &middot; <a href="/find-my-office">Find my office</a> &middot; <a href="/methodology">Methodology</a> &middot; <a href="/">All pages</a></p>
    </section>`;
  return shell({
    route: '/after-refusal',
    title: 'Refused: appeal, review or reapply for an Irish visa',
    description: 'What to check after an Irish visa refusal: appeal rights and deadlines, the 2026 short-stay rule, and how to reapply with better evidence.',
    body,
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: [
        ['Can I appeal every Irish visa refusal?', 'No. Appeal rights depend on the visa type and the decision. From 1 June 2026, short-stay visa refusals no longer carry a right of appeal except for applications under the EU Free Movement Directive. The refusal letter states whether an appeal is available.'],
        ['How long do I have to appeal?', 'Deadlines are set by the applicable rules and the decision letter. They are strict, so check the letter and the official ISD guidance immediately. This page cannot give a deadline for your case.'],
        ['Does a refusal ban me from reapplying?', 'A refusal is a decision on one application, not automatically a permanent ban. A new application is a new decision with a new fee, and you must address the reasons for the earlier refusal.'],
      ].map(([question, answer]) => ({
        '@type': 'Question',
        name: question,
        acceptedAnswer: { '@type': 'Answer', text: answer },
      })),
    },
  });
}

/**
 * The one case-check page. Its five merged sections (saved cases, bulk check,
 * office figures, office finder and the missing-number guide) are appended by
 * tools/build/merge-pages.mjs from the retired tools, so their copy exists once.
 */
function checkPage(data) {
  const reviewed = checkReviewedDate(data);
  const body = `    <h1>Check your Irish visa case</h1>
    <p class="page-meta">Published decisions only &bull; Not a live status &bull; Not legal advice</p>
    <p class="page-meta"><a href="/visa-list-dates.ics">Next list dates calendar (.ics)</a> — one all-day event per office with a known schedule.</p>
    <p class="page-lede">Put in an application number, a date or a country name. The page gives one answer from the published files. It does not predict an outcome and it cannot see a live application.</p>

    <nav class="check-tabs no-print" aria-label="Case tools">
      <a href="#case">Check a case</a>
      <a href="#saved">Saved cases</a>
      <a href="#bulk">Bulk check</a>
      <a href="#offices">Office figures</a>
      <a href="#office">Find the office</a>
      <a href="#missing">Number missing</a>
    </nav>

    <section id="case" class="check-hero">
      <h2>One box, one answer</h2>
      <form class="check-form" action="/check" method="get" role="search">
        <label for="check-q">Application number, date or country</label>
        <span id="check-q-hint" class="visually-hidden">Enter an 8-digit application number, a date, or a country or office name.</span>
        <div class="check-row">
          <input id="check-q" name="q" type="search" maxlength="120" autocomplete="off" placeholder="e.g. 12345678, 10 December 2026, India" aria-describedby="check-q-hint" required>
          <button class="btn primary" type="submit">Check published decision</button>
        </div>
      </form>
      <div id="check-answer" data-check-answer role="status" aria-live="polite"><p class="check-empty">Enter an 8-digit application number, a date, or a country or office name.</p></div>
      <p class="small-note">The answer is in the page itself, so it works with JavaScript off. A number that is not in a list is not a refusal. Read <a href="#missing">what a missing number means</a>.</p>
    </section>

    ${aiAnswersBlock({ route: '/check', manifest: data.manifest, freshness: data.freshness })}

    <section>
      <h2>What the answer can and cannot say</h2>
      <p>A found number gives the published outcome and its decision date. A date gives the decision rows recorded on that day. A country or office name gives the office that covers it and the date of its latest file.</p>
      <p>The page reads published files only. It cannot see a live application, give a reason for a refusal or estimate your own decision date. A missing number is a publication gap, not a refusal.</p>
    </section>`;
  return shell({
    route: '/check',
    title: 'Check your Irish visa case | Irish Visa Decision Tracker',
    description: 'One box to check an Irish visa case: a number, a date or a country gives one answer from six office files. Works without JavaScript.',
    body,
    reviewed,
    extraHead: '  <link rel="stylesheet" href="/styles/bulk.css">\n',
    extraScripts: '  <script src="/scripts/my-case.js" defer></script>\n  <script src="/scripts/bulk.js" defer></script>\n  <script src="/scripts/find-office.js" defer></script>\n',
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'WebApplication',
      name: 'Check your Irish visa case',
      url: `${SITE}/check`,
      applicationCategory: 'UtilitiesApplication',
      operatingSystem: 'Any',
      isAccessibleForFree: true,
      description: 'One box to check an Irish visa application number, a decision date or a country against six published office files.',
      ...(reviewed ? { dateModified: reviewed } : {}),
    },
  });
}

function missingDecisionPage(data) {
  const body = `    <h1>My Irish visa number is missing or changed office</h1>
    <p class="page-meta">Published decisions only &bull; Not a status check &bull; Not legal advice</p>
    <p class="page-lede">A missing number in the tracker usually means the decision has not been published in a file the tracker holds, the application is with a different office, or the number was entered differently. It is <strong>not</strong> a refusal and it is <strong>not</strong> proof that no decision exists.</p>

    <section>
      <h2>1. Check the number format</h2>
      <ul class="study-list">
        <li>Use the <strong>8-digit application number</strong> on your receipt or decision email, usually prefixed with <strong>IRL</strong>.</li>
        <li>Do not use a VFS reference, passport number, transaction number or the number from a different application.</li>
        <li>Spaces, dashes and the IRL prefix are optional in the tracker search. Leading zeros are preserved.</li>
      </ul>
      <p><a href="/help#find-number">More help with finding the number</a> &middot; <a href="/vfs-reference-vs-application-number">VFS reference vs application number</a></p>
    </section>

    <section>
      <h2>2. Allow for publication lag</h2>
      <p>Offices publish on different schedules. A decision can be made before its file is published, and a file can be delayed, published late or corrected. Check the office's latest report date on <a href="/status">Data status</a> and the <a href="/when-are-visa-decisions-published">publication schedule</a>.</p>
    </section>

    <section>
      <h2>3. Check whether the file moved office</h2>
      <p>Some applications are transferred between visa offices. If your receipt names one office but the decision appears under another, search <strong>all six offices</strong> rather than only the one on the receipt. The <a href="https://www.irishimmigration.ie/visa-offices/" rel="noopener">ISD visa offices</a> page explains which office handles which countries, and <a href="/find-my-office">Find my office</a> can narrow the likely office from the country and category.</p>
      <p>If the office has changed, contact the office that now holds the file. The tracker cannot transfer a file or confirm where it is. Read <a href="/new-delhi-or-dublin">New Delhi or Dublin?</a> for the categories that may move.</p>
    </section>

    <section>
      <h2>4. If the official report has the number</h2>
      <p>Open the office page and its latest <a href="/reports">official report</a>. If the number is in the official file but not in the tracker's results, send a correction with the number, office and report date. Do not post the number publicly.</p>
      <p><a href="/contact#feedback">Send a correction</a></p>
    </section>

    <section>
      <h2>What not to conclude</h2>
      <ul class="study-list">
        <li><strong>Not a refusal.</strong> A missing number is not a decision outcome.</li>
        <li><strong>Not an official status check.</strong> The tracker only reads published files; it cannot see a live application.</li>
        <li><strong>Not a reason to miss a deadline.</strong> Use the official office or your decision letter for anything time-sensitive.</li>
      </ul>
      <p class="page-nav"><a href="/">Search all six offices</a> &middot; <a href="/find-my-office">Find my office</a> &middot; <a href="/new-delhi-or-dublin">New Delhi or Dublin?</a> &middot; <a href="/vfs-reference-vs-application-number">VFS reference vs application number</a> &middot; <a href="/how-to-read-irish-visa-decision-list">How to read the list</a> &middot; <a href="/help">Help</a> &middot; <a href="/">All pages</a></p>
    </section>`;
  return shell({
    route: '/missing-decision',
    title: 'My Irish visa number is missing or changed office',
    description: 'What to check when an Irish visa application number is not in the published decisions: number format, publication lag, office transfers and corrections.',
    body,
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: [
        ['Does a missing application number mean refusal?', 'No. It means the number is not in the published files the tracker could check. The decision may not be published yet, may be with another office, or the number may be formatted differently.'],
        ['Can an application move to another office?', 'Some applications are transferred between Irish visa offices. Search all six offices and check the office that now holds the file; the tracker cannot confirm a transfer.'],
        ['What if the official report lists my number?', 'Open the office report page and send a correction with the number, office and report date. Do not post the number publicly.'],
      ].map(([question, answer]) => ({
        '@type': 'Question',
        name: question,
        acceptedAnswer: { '@type': 'Answer', text: answer },
      })),
    },
  });
}

function findMyOfficePage(data) {
  const countryOptions = [
    ['india', 'India', 'new-delhi'], ['bangladesh', 'Bangladesh', 'dublin'],
    ['nepal', 'Nepal', 'new-delhi'], ['sri-lanka', 'Sri Lanka', 'new-delhi'],
    ['china', 'China', 'beijing'], ['hong-kong', 'Hong Kong', 'beijing'],
    ['macau', 'Macau', 'beijing'], ['mongolia', 'Mongolia', 'beijing'],
    ['uae', 'United Arab Emirates', 'abu-dhabi'], ['qatar', 'Qatar', 'abu-dhabi'],
    ['saudi-arabia', 'Saudi Arabia (residents)', 'ankara'],
    ['bahrain', 'Bahrain', 'abu-dhabi'], ['kuwait', 'Kuwait', 'abu-dhabi'],
    ['oman', 'Oman', 'abu-dhabi'], ['nigeria', 'Nigeria', 'abuja'],
    ['ghana', 'Ghana', 'abuja'], ['cote-divoire', 'Côte d’Ivoire', 'abuja'],
    ['senegal', 'Senegal', 'abuja'], ['turkiye', 'Türkiye', 'ankara'],
    ['azerbaijan', 'Azerbaijan', 'ankara'], ['pakistan', 'Pakistan', 'dublin'],
    ['other', 'Other / not listed', ''],
  ];
  const categories = [
    ['study', 'Study (Stamp 2 / 2A)'], ['work', 'Work (employment / critical skills)'],
    ['family', 'Join family / dependant'], ['visit', 'Short stay / visit'],
    ['transit', 'Transit'], ['other', 'Other or not sure'],
  ];
  const tableRows = OFFICES.map((slug) => {
    const office = data.bySlug.get(slug);
    const fresh = data.freshBySlug.get(slug);
    return `<tr><th scope="row"><a href="${office.route}">${esc(office.name)}</a></th><td>${esc(office.countries)}</td><td>${esc(fresh && fresh.report_date ? longDate(fresh.report_date) : 'Not recorded')}</td></tr>`;
  }).join('');
  const body = `    <h1>Find my Irish visa office</h1>
    <p class="page-meta">Country + category + application date &bull; Official links &bull; Not a prediction</p>
    <p class="page-lede">Irish visa applications are handled by different offices depending on the country and application type. This helper narrows the likely office and shows the latest published file. It does not know where your individual file is and cannot estimate your decision date.</p>

    <form id="office-finder" class="estimator-form">
      <div class="est-field"><label for="office-country">Country you applied from</label>
        <select id="office-country" name="country" required><option value="">Choose a country</option>${countryOptions.map(([value, label]) => `<option value="${value}">${esc(label)}</option>`).join('')}</select></div>
      <div class="est-field"><label for="office-category">Visa category</label>
        <select id="office-category" name="category" required><option value="">Choose a category</option>${categories.map(([value, label]) => `<option value="${value}">${esc(label)}</option>`).join('')}</select></div>
      <div class="est-field"><label for="office-applied">Application date <span class="small-note">(optional)</span></label>
        <input type="date" id="office-applied" name="applied" max="${esc(data.latestPublication || EDITORIAL_DATE)}"></div>
      <div class="est-submit"><button class="btn" type="submit">Show likely office</button></div>
    </form>
    <div id="office-finder-result" class="small-note" role="status" aria-live="polite"></div>
    <p class="result-actions"><button type="button" class="btn secondary result-dismiss" id="office-finder-result-dismiss" hidden>Dismiss result</button></p>

    <section>
      <h2>Likely office by country</h2>
      <div class="table-wrap" role="region" aria-label="Visa offices and countries" tabindex="0">
        <table class="office-table stack-table">
          <caption>Official office coverage; some applications are transferred, and the receipt is the final check</caption>
          <thead><tr><th scope="col">Office</th><th scope="col">Countries and applicants</th><th scope="col">Latest published file</th></tr></thead>
          <tbody>${tableRows}</tbody>
        </table>
      </div>
    </section>

    <section>
      <h2>What the public file can tell you about timing</h2>
      <p>The decision files list decisions already made. They do not publish an application-date queue for every office, so this page does not invent an expected decision date. Use the office's official processing page, the latest report date, and your receipt. The <a href="/visa-processing-times">processing-times page</a> explains the published queues and their limits.</p>
      <p class="small-note">Transfers happen: if the receipt names an office but no decision appears there, <a href="/missing-decision">search all six offices</a> before assuming anything. This is general information, not immigration advice.</p>
    </section>

    <section>
      <h2>Official sources</h2>
      <ul class="study-list">
        <li><a href="https://www.irishimmigration.ie/visa-offices/" rel="noopener">ISD visa offices</a> — which office handles which countries.</li>
        <li><a href="https://www.irishimmigration.ie/visa-decisions/" rel="noopener">ISD visa decisions</a> — processing dates and decision information.</li>
        <li><a href="/new-delhi-or-dublin">New Delhi or Dublin?</a> &middot; <a href="/how-to-read-irish-visa-decision-list">How to read a decision list</a> &middot; <a href="/methodology">Methodology</a> &middot; <a href="/">All tracker pages</a> — office pages, reports and data.</li>
      </ul>
    </section>`;
  return shell({
    route: '/find-my-office',
    title: 'Find my Irish visa office | Tracker',
    description: 'Use country, visa category and date to identify the Irish visa office that likely handles a file, with links to official processing and decision pages.',
    body,
    extraScripts: '  <script src="/scripts/find-office.js" defer></script>\n',
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'WebApplication',
      name: 'Find my Irish visa office',
      url: `${SITE}/find-my-office`,
      applicationCategory: 'UtilitiesApplication',
      operatingSystem: 'Any',
      isAccessibleForFree: true,
      description: 'A country-and-category helper that identifies the likely Irish visa office and links to official sources.',
    },
  });
}

function bulkToolsPage() {
  const body = `    <h1>Bulk application check</h1>
    <p class="page-meta">Up to 100 numbers &bull; Checked in this browser &bull; Nothing uploaded &bull; CSV export</p>
    <p class="page-lede">Paste application numbers from a spreadsheet or one per line. The page loads the compact fallback index only when you press check, matches each number across the six offices, and lets you filter and export the dated results. Application numbers are never sent to a server by this page.</p>

    <form id="bulk-form" class="bulk-form" novalidate>
      <div class="bulk-field">
        <label for="bulk-numbers">Application numbers <span class="small-note">(one per line; optional office after a comma)</span></label>
        <textarea id="bulk-numbers" name="numbers" rows="10" spellcheck="false" autocomplete="off" placeholder="IRL2026123456&#10;2026123457,new-delhi&#10;2026123458,beijing"></textarea>
      </div>
      <div class="bulk-actions">
        <button class="btn" type="submit" id="bulk-check">Check applications</button>
        <button class="btn secondary" type="button" id="bulk-clear">Clear</button>
        <span class="small-note" id="bulk-status" role="status" aria-live="polite">Nothing checked yet.</span>
      </div>
    </form>

    <section id="bulk-results-section" hidden>
      <h2>Results</h2>
      <div class="bulk-filters">
        <label>Office <select id="bulk-filter-office"><option value="all">All offices</option>${OFFICES.map((slug) => `<option value="${slug}">${esc(OFFICE_META[slug].name)}</option>`).join('')}</select></label>
        <label>Outcome <select id="bulk-filter-decision"><option value="all">All outcomes</option><option value="Approved">Approved</option><option value="Refused">Refused</option><option value="missing">Not found</option></select></label>
        <label>From <input type="date" id="bulk-filter-from"></label>
        <label>To <input type="date" id="bulk-filter-to"></label>
        <button class="btn secondary" type="button" id="bulk-export">Export CSV</button>
      </div>
      <div class="table-wrap" role="region" aria-label="Bulk application results" tabindex="0">
        <table class="office-table stack-table" id="bulk-results-table">
          <caption>Published decisions only; “Not found” is not a refusal</caption>
          <thead><tr><th scope="col">Application</th><th scope="col">Office</th><th scope="col">Outcome</th><th scope="col">Decision date</th><th scope="col">Report date</th><th scope="col">Source</th><th scope="col">Last checked</th></tr></thead>
          <tbody></tbody>
        </table>
      </div>
      <p class="small-note" id="bulk-summary" role="status" aria-live="polite"></p>
    </section>

    <section>
      <h2>How this works</h2>
      <ul class="study-list">
        <li><strong>On demand.</strong> The compact fallback index is fetched only after you press check; the homepage does not load it on first paint.</li>
        <li><strong>Local.</strong> The pasted list and results stay in this browser tab. No account, upload or public result page is created.</li>
        <li><strong>Limited.</strong> Up to 100 numbers per check. For more, split the list or use the <a href="/data">open data files</a>.</li>
        <li><strong>Not a status service.</strong> “Not found” means the number is not in the files this page could read; it is not a refusal.</li>
        <li><strong>CSV export</strong> includes the decision date and source report date so an adviser can keep a dated record.</li>
      </ul>
      <p class="page-nav"><a href="/">Tracker</a> &middot; <a href="/missing-decision">Missing number</a> &middot; <a href="/find-my-office">Find my office</a> &middot; <a href="/how-to-read-irish-visa-decision-list">How to read the list</a> &middot; <a href="/">All pages</a></p>
    </section>
    <noscript><p class="callout">This tool needs JavaScript to read the public index and match numbers. The <a href="/">main tracker</a> and the <a href="/reports">report archive</a> still work without it.</p></noscript>`;
  return shell({
    route: '/bulk-tools',
    title: 'Bulk application check for agents and advisers | Tracker',
    description: 'Check up to 100 Irish visa application numbers against the published decision files in one browser session, then export a dated CSV. Nothing is uploaded.',
    body,
    extraHead: '  <link rel="stylesheet" href="/styles/bulk.css">\n',
    extraScripts: '  <script src="/scripts/bulk.js" defer></script>\n',
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'WebApplication',
      name: 'Bulk Irish visa application check',
      url: `${SITE}/bulk-tools`,
      applicationCategory: 'BusinessApplication',
      operatingSystem: 'Any',
      isAccessibleForFree: true,
      description: 'A browser-only bulk check of published Irish visa decision files with CSV export.',
    },
  });
}

const COUNTRY_LINKS = '<strong>By country:</strong> <a href="/india-visa-decisions">India visa decisions</a> &middot; <a href="/bangladesh-visa-decisions">Bangladesh Irish visa decisions — Dublin office</a> &middot; <a href="/pakistan-visa-decisions">Pakistan Irish visa decisions — Dublin office</a> &middot; <a href="/nepal-visa-decisions">Nepal Irish visa decisions</a> &middot; <a href="/sri-lanka-visa-decisions">Sri Lanka Irish visa decisions</a> &middot; <a href="/nigeria-visa-decisions">Nigeria visa decisions</a> &middot; <a href="/beijing-visa-decisions">China Irish visa decisions — Beijing office</a> &middot; <a href="/south-africa-visa-decisions">South Africa Irish visa decisions</a> &middot; <a href="/approval-list">What an approval list means</a>';
const COUNTRY_NOTE = '<strong>Dublin:</strong> Applications from Pakistan and Bangladesh are decided at the Irish Embassy in Dublin. <a href="/dublin-visa-decisions">See the Dublin office file</a>.';

const shortDate = (value) => {
  const [year, month, day] = iso(value).split('-');
  const monthName = MONTHS[Number(month) - 1];
  return year && monthName && day ? `${Number(day)} ${monthName.slice(0, 3)} ${year}` : '';
};

export const COUNTRY_PAGES = [
  { file: 'india-visa-decisions.html', route: '/india-visa-decisions', country: 'India', office: 'new-delhi', officeName: 'New Delhi', officeRoute: '/new-delhi-visa-decisions', coverage: 'India, Bangladesh, Nepal and Sri Lanka', coverageCount: 4, note: 'New Delhi publishes a cumulative file. The file records outcomes, not reasons or passport return.' },
  { file: 'bangladesh-visa-decisions.html', route: '/bangladesh-visa-decisions', country: 'Bangladesh', office: 'dublin', officeName: 'Dublin', officeRoute: '/dublin-visa-decisions', coverage: 'Pakistan, Bangladesh and applications transferred to Dublin', coverageCount: 3, dublinLanding: true, note: 'Dublin publishes a snapshot of its newest rows. The file records outcomes, not nationality.' },
  { file: 'pakistan-visa-decisions.html', route: '/pakistan-visa-decisions', country: 'Pakistan', office: 'dublin', officeName: 'Dublin', officeRoute: '/dublin-visa-decisions', coverage: 'Pakistan, Bangladesh and applications transferred to Dublin', coverageCount: 3, dublinLanding: true, note: 'Dublin publishes a snapshot of its newest rows. The file records outcomes, not nationality.' },
  { file: 'nepal-visa-decisions.html', route: '/nepal-visa-decisions', country: 'Nepal', h1: 'New Delhi visa decisions for Nepal', office: 'new-delhi', officeName: 'New Delhi', officeRoute: '/new-delhi-visa-decisions', coverage: 'India, Bangladesh, Nepal and Sri Lanka', coverageCount: 4, officeFramed: true, note: 'New Delhi publishes a cumulative file. The file records outcomes, not reasons or passport return.' },
  { file: 'sri-lanka-visa-decisions.html', route: '/sri-lanka-visa-decisions', country: 'Sri Lanka', h1: 'New Delhi visa decisions for Sri Lanka', office: 'new-delhi', officeName: 'New Delhi', officeRoute: '/new-delhi-visa-decisions', coverage: 'India, Bangladesh, Nepal and Sri Lanka', coverageCount: 4, officeFramed: true, note: 'New Delhi publishes a cumulative file. The file records outcomes, not reasons or passport return.' },
  { file: 'nigeria-visa-decisions.html', route: '/nigeria-visa-decisions', country: 'Nigeria', office: 'abuja', officeName: 'Abuja', officeRoute: '/abuja-visa-decisions', coverage: 'Nigeria, Ghana, Côte d’Ivoire and Senegal', coverageCount: 4, weekly: true, note: 'Abuja publishes weekly decision reports. The file records outcomes, not nationality.' },
];

export function countrySeo(config, office = {}, options = {}) {
  const decisions = Number(office.decisions) || 0;
  const date = iso(office.report_date);
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(date);
  const countText = decisions.toLocaleString('en-IE');
  const dayWithYear = validDate ? shortDate(date) : '';
  const dayOnly = dayWithYear.replace(/ \d{4}$/, '');
  if (config.route === '/india-visa-decisions') {
    const titleCandidates = [];
    if (decisions > 0 && validDate) {
      titleCandidates.push(
        `Ireland visa decisions India: ${countText} ${config.officeName}, ${dayWithYear}`,
        `Ireland visa decisions India: ${countText} ${config.officeName}, ${dayOnly}`,
        `Ireland visa decisions India: ${countText} ${config.officeName}`,
      );
    }
    titleCandidates.push('Ireland visa decisions India: New Delhi office', 'Ireland visa decisions India');
    const descriptionCandidates = [];
    if (decisions > 0 && validDate) {
      const dateText = longDate(date);
      descriptionCandidates.push(
        `Ireland visa decision India list: ${countText} ${config.officeName} office decisions, ${dateText}. No count by nationality. Not an India count. Not an approval rate.`,
        `Ireland visa decision India list: ${countText} office decisions, ${dateText}. No count by nationality. Not an India count. Not an approval rate.`,
        `Ireland visa decision India: ${countText} office decisions, ${dateText}. No count by nationality. Not an India count. Not an approval rate.`,
      );
    }
    descriptionCandidates.push('Ireland visa decision India: New Delhi office. No count by nationality. Not an approval rate.');
    return { title: fitTitle(titleCandidates), description: fitDescription(descriptionCandidates) };
  }
  if (config.weekly) {
    const titleCandidates = [];
    if (decisions > 0 && validDate) {
      titleCandidates.push(
        `Ireland visa decisions Abuja: ${config.country}, ${countText} decisions, ${dayOnly}`,
        `Ireland visa decisions Abuja: ${config.country}, ${countText} decisions`,
        `Ireland visa decisions Abuja: ${countText} decisions, ${dayOnly}`,
        `Ireland visa decisions Abuja: ${countText} decisions`,
      );
    }
    titleCandidates.push(
      'Ireland visa decisions Abuja: Abuja office',
      'Ireland visa decisions Abuja',
    );
    const checkedRaw = String(options.checkedAt || office.last_attempt_at || office.last_success_at || office.checked_at || '').slice(0, 10);
    const checkedText = /^\d{4}-\d{2}-\d{2}$/.test(checkedRaw) ? shortDate(checkedRaw) : '';
    const checkedClause = checkedText ? ` Checked ${checkedText}.` : '';
    const descriptionCandidates = [];
    if (decisions > 0 && validDate) {
      const dateText = longDate(date);
      descriptionCandidates.push(
        `Visa decisions Ireland Abuja: ${countText} ${config.officeName} office decisions for ${config.country}, ${dateText}.${checkedClause} No count by nationality. Not an approval rate.`,
        `Visa decisions Ireland Abuja: ${countText} ${config.officeName} office decisions for ${config.country}, ${shortDate(date)}.${checkedClause} No count by nationality. Not an approval rate.`,
        `Visa decisions Ireland Abuja: ${countText} ${config.officeName} office decisions, ${dateText}.${checkedClause} No count by nationality. Not an approval rate.`,
        `Visa decisions Ireland Abuja: ${countText} decisions, ${dateText}.${checkedClause} No count by nationality. Not an approval rate.`,
      );
    }
    descriptionCandidates.push(
      'Visa decisions Ireland Abuja: Abuja office. No count by nationality. Not an approval rate.',
      'Visa decisions Ireland Abuja: Abuja office. Not an approval rate.',
    );
    return {
      title: fitTitle(titleCandidates),
      description: fitDescription(descriptionCandidates),
    };
  }
  const titleCandidates = [];
  if (decisions > 0 && validDate) {
    titleCandidates.push(
      `${config.country} Irish visa decisions: ${countText} ${config.officeName}, ${dayWithYear}`,
      `${config.country} Irish visa decisions: ${countText} ${config.officeName}, ${dayOnly}`,
      `${config.country} Irish visa decisions: ${countText} ${config.officeName}`,
      `${config.country} Irish visa decisions: ${countText}`,
    );
  }
  titleCandidates.push(
    `${config.country} Irish visa decisions: ${config.officeName} office`,
    `${config.country} Irish visa decisions: ${config.officeName}`,
    `${config.country} Irish visa decisions`,
  );
  const title = fitTitle(titleCandidates);
  const article = /^[aeiou]/i.test(config.country) ? 'an' : 'a';
  const descriptionCandidates = [];
  if (decisions > 0 && validDate) {
    const dateText = longDate(date);
    descriptionCandidates.push(
      `${config.country} uses the ${config.officeName} office: ${countText} decisions in the ${dateText} file. No count by nationality. Not ${article} ${config.country} count. Not an approval rate.`,
      `${config.country} uses ${config.officeName} office: ${countText} decisions in the ${dateText} file. No count by nationality. Not ${article} ${config.country} count. Not an approval rate.`,
      `${config.country} uses the ${config.officeName} office: ${countText} decisions, ${dateText}. No count by nationality. Not ${article} ${config.country} count. Not an approval rate.`,
      `${config.country} uses the ${config.officeName} office: ${countText} decisions. No count by nationality. Not ${article} ${config.country} count. Not an approval rate.`,
      `${config.country} uses ${config.officeName} office: ${countText} decisions, ${dateText}. No count by nationality. Not an approval rate.`,
    );
  }
  descriptionCandidates.push(
    `${config.country} uses the ${config.officeName} office. No count by nationality. Not ${article} ${config.country} count. Not an approval rate.`,
    `${config.country} uses ${config.officeName} office. No count by nationality. Not an approval rate.`,
    `${config.country} uses the ${config.officeName} office. Not an approval rate.`,
  );
  const description = fitDescription(descriptionCandidates);
  return { title, description };
}

function countryDecisionPage(config, data) {
  const office = data.bySlug.get(config.office) || {};
  const decisions = Number(office.decisions) || 0;
  const approved = Number(office.approved) || 0;
  const refused = Number(office.refused) || 0;
  const date = iso(office.report_date);
  const fresh = data.freshBySlug && data.freshBySlug.get(config.office);
  const checkedAt = fresh && (fresh.last_attempt_at || fresh.last_success_at || fresh.checked_at);
  const readAt = fresh && (fresh.last_success_at || fresh.checked_at || fresh.last_attempt_at);
  const checkedLabel = fresh && (fresh.last_attempt_label || fresh.last_success_label || fresh.checked_label)
    || (checkedAt ? longDate(iso(checkedAt)) : '');
  const readLabel = fresh && (fresh.last_success_label || fresh.checked_label || fresh.last_attempt_label)
    || (readAt ? longDate(iso(readAt)) : checkedLabel);
  const sourceFile = httpUrl(office.source_file);
  const sourceUrl = httpUrl(office.source_url);
  // The files do not record nationality, so the title must not promise a
  // country count. The title and description name the office whose figure the
  // files actually publish, with its real date and count.
  const countText = decisions.toLocaleString('en-IE');
  const heading = config.h1 || `${config.country} visa decisions`;
  const countryArticle = /^[aeiou]/i.test(config.country) ? 'an' : 'a';
  const seo = countrySeo(config, office, { checkedAt });
  const title = seo.title;
  const description = seo.description;
  const indiaLanding = config.route === '/india-visa-decisions';
  const nigeriaLanding = config.route === '/nigeria-visa-decisions';
  const dublinLanding = config.office === 'dublin';
  const landing = indiaLanding || nigeriaLanding || dublinLanding;
  const topFreshness = dublinLanding && fresh ? officeTopFreshness(fresh, new Date(), { allowToday: false }) : '';
  const listLabel = dublinLanding ? 'Newest stored list' : 'Latest official file';
  const listName = dublinLanding ? `newest stored ${config.officeName} list` : `${config.officeName} latest official file`;
  const scope = config.officeFramed
    ? `    <p class="country-office-scope">This page is about the ${esc(config.officeName)} office, which serves ${esc(config.country)}. It is not a count of applicants from ${esc(config.country)}.</p>\n`
    : '';
  const statusCards = `    <div class="status-grid">
      <div class="status-card"><span class="status-kicker">Report date</span><strong>${longDate(date)}</strong><span>${listLabel}</span></div>
      <div class="status-card"><span class="status-kicker">Decisions</span><strong>${decisions.toLocaleString('en-IE')}</strong><span>In that file</span></div>
      <div class="status-card"><span class="status-kicker">Approved</span><strong>${approved.toLocaleString('en-IE')}</strong><span>Published rows</span></div>
      <div class="status-card"><span class="status-kicker">Refused</span><strong>${refused.toLocaleString('en-IE')}</strong><span>Published rows</span></div>
    </div>`;
  const dublinHandled = dublinLanding
    ? `    <p class="country-handled"><strong>Applications from ${esc(config.country)} are decided at the Irish Embassy in Dublin, not in a local office.</strong> <a href="/dublin-visa-decisions">Dublin office page — latest file and counts</a>.</p>\n`
    : '';
  const waiting = nigeriaLanding
    ? officeWaitingStateHTML({
      name: config.officeName,
      reportDate: date,
      overdue: Boolean(fresh && fresh.overdue),
      sourceUrl: office.source_url,
    })
    : '';
  const trustLine = dublinLanding
    ? `<p class="small-note country-trust">Source: <a href="${esc(sourceFile || sourceUrl)}" target="_blank" rel="noopener noreferrer">official Dublin Visa Office decision list</a>. Office file read ${esc(readLabel)}; last checked ${esc(checkedLabel)}. The counts are published rows in the newest stored Dublin list. They are not a count for ${esc(config.country)} alone and not an approval rate.</p>`
    : nigeriaLanding
      ? `<p class="small-note country-trust">Source file: <a href="${esc(sourceFile || sourceUrl)}" target="_blank" rel="noopener noreferrer">official Abuja decision report for ${longDate(date)}</a>. Office file read ${esc(readLabel)}; last checked ${esc(checkedLabel)}. The counts are published rows in the Abuja office file. They are not a count for Nigeria alone and not an approval rate.</p>`
      : '';
  const searcher = config.route === '/nigeria-visa-decisions'
    ? searcherWordingBlock({
      route: config.route,
      rows: loadSearcherQueries().rows,
      count: decisions,
      reportDate: date,
      checkedDate: iso(checkedAt),
    })
    : '';
  const body = `    <!-- first-paint:start -->
    <h1>${esc(heading)}</h1>
    <p class="page-meta">${landing ? `${esc(config.officeName)} office &bull; ` : ''}Published decisions only &bull; Not an approval rate &bull; Not legal advice</p>
${scope}    <section class="page-answer page-answer-top">
      <p class="answer-figure"><strong>${decisions.toLocaleString('en-IE')} decisions</strong> in the ${dublinLanding ? `newest stored ${esc(config.officeName)} list` : `${esc(config.officeName)} file`} dated <time datetime="${date}">${longDate(date)}</time>.</p>
${landing
    ? `${dublinHandled}      ${statusCards.trim()}\n${nigeriaLanding ? `      <div data-country-waiting="${config.office}">${waiting}</div>\n` : ''}${dublinLanding && topFreshness ? `      <p class="office-top-freshness" data-country-top-freshness="${config.office}" data-top-date="${date}">The newest stored Dublin list is the source of these figures. ${esc(topFreshness)}</p>\n` : ''}      <p class="country-intro">${indiaLanding
      ? `This India visa decision list shows the latest New Delhi office file for Ireland visa decisions India. New Delhi covers ${esc(config.coverage)}. The file gives the report date, decision count, and approved and refused rows. The file does not record nationality, so ${decisions.toLocaleString('en-IE')} is the New Delhi office count, not a count for India alone.`
      : nigeriaLanding
        ? `This page shows the latest official Abuja office file for Ireland visa decisions for Nigeria. Abuja covers ${esc(config.coverage)}. The file gives the report date, decision count, and approved and refused rows. The file does not record nationality, so ${decisions.toLocaleString('en-IE')} is the Abuja office count, not a count for Nigeria alone.`
        : `This page shows the newest stored Dublin office file for Ireland visa decisions for ${esc(config.country)}. Applications from ${esc(config.country)} are decided at the Irish Embassy in Dublin, not in a local office. Dublin covers ${esc(config.coverage)}. The file gives the report date, decision count, and approved and refused rows. The file does not record nationality, so ${decisions.toLocaleString('en-IE')} is the Dublin office count, not a count for ${esc(config.country)} alone.`}</p>${trustLine ? `\n      ${trustLine}` : ''}`
    : `      <p>${esc(config.officeName)} covers ${esc(config.coverage)}. Each published row has an application number and one outcome. The file does not record nationality or country. So ${decisions.toLocaleString('en-IE')} is the office's published count, not a count for ${esc(config.country)} alone.</p>`}
      <p>This is not an approval rate or a promise of an outcome.</p>
      <p class="answer-links"><a href="${config.officeRoute}">${esc(config.officeName)} office page — latest file and counts</a> <a href="/approval-list">What an approval list means</a></p>
    </section>
${searcher ? `${searcher}\n` : ''}    <section>
      <h2>What the data does and does not say</h2>
      <p>The published files do not record nationality. They do not say how many people from ${esc(config.country)} were approved or refused.</p>
      ${dublinLanding
        ? `<p>Applications from ${esc(config.country)} are decided at the Irish Embassy in Dublin, not in a local office. The newest stored Dublin list is dated ${longDate(date)} and has ${decisions.toLocaleString('en-IE')} decisions. That is the office's count, not ${countryArticle} ${esc(config.country)} count.</p>`
        : `<p>Applications from ${esc(config.country)} are handled by the ${esc(config.officeName)} office. The latest ${esc(config.officeName)} file is dated ${longDate(date)} and has ${decisions.toLocaleString('en-IE')} decisions. That is the office's count, not ${countryArticle} ${esc(config.country)} count.</p>`}
      <p>The file shows outcomes for the office. It does not show the applicant's country, visa type or a reason for the decision.</p>
    </section>
    <!-- first-paint:end -->
${landing ? '' : `${statusCards}\n`}    <section>
      <h2>What the file shows</h2>
      <p>${esc(config.note)} ${dublinLanding ? `The figures below are from the newest stored Dublin list, not a count for ${esc(config.country)} alone.` : `The figures below are the office's latest published file, not a count for ${esc(config.country)} alone.`}</p>
      <div class="table-wrap" role="region" aria-label="${esc(listName)}" tabindex="0">
        <table class="office-table">
          <caption>${esc(listName)}</caption>
          <thead><tr><th scope="col">Measure</th><th scope="col">Value</th></tr></thead>
          <tbody>
            <tr><th scope="row">Report date</th><td>${longDate(date)}</td></tr>
            <tr><th scope="row">Decisions</th><td>${decisions.toLocaleString('en-IE')}</td></tr>
            <tr><th scope="row">Approved</th><td>${approved.toLocaleString('en-IE')}</td></tr>
            <tr><th scope="row">Refused</th><td>${refused.toLocaleString('en-IE')}</td></tr>
            <tr><th scope="row">Source file</th><td>${sourceFile ? `<a href="${esc(sourceFile)}" target="_blank" rel="noopener noreferrer">Open the official file</a>` : 'Source link unavailable'}</td></tr>
          </tbody>
        </table>
      </div>
      ${sourceUrl ? `<p class="small-note">Source: <a href="${esc(sourceUrl)}" target="_blank" rel="noopener noreferrer">${esc(office.source_name || config.officeName)}</a>.</p>` : ''}
    </section>
    <section>
      <h2>What the file cannot show</h2>
      <p>It cannot show how many applicants from ${esc(config.country)} were approved or refused. It does not record nationality, visa category or a reason. A published row is a decision record, not a live application status. A missing number is not a refusal.</p>
      <p><a href="/how-to-read-irish-visa-decision-list">How to read the decision list</a> &middot; <a href="/visa?tab=search">Search all six offices</a> &middot; <a href="/missing-decision">My number is missing</a></p>
      <p class="page-freshness small-note" data-page-updated><strong>Last updated:</strong> <time datetime="${date}">${longDate(date)}</time>${checkedAt ? ` &middot; <strong>Last checked:</strong> ${timeHTML(checkedAt)}` : ''} &middot; <a href="/status">Office status</a></p>
      <p class="country-links">${COUNTRY_LINKS}</p>
      <p class="country-note">${COUNTRY_NOTE}</p>
    </section>`;
  return shell({ route: config.route, title, description, body, jsonLd: {
    '@context': 'https://schema.org', '@type': 'Article', headline: heading,
    description, url: `${SITE}${config.route}`, datePublished: '2026-12-12', dateModified: date,
    inLanguage: 'en', author: { '@type': 'Person', name: 'Parth Soni', url: `${SITE}/about` },
    publisher: { '@type': 'Organization', name: 'Irish Visa Decision Tracker', url: `${SITE}/` },
  } });
}

function southAfricaPage() {
  const route = '/south-africa-visa-decisions';
  const title = 'South Africa visa decisions: no count or file';
  const description = 'No office file names South Africa, and the files do not record nationality. There is no country count or file date. Not an approval rate.';
  const body = `    <!-- first-paint:start -->
    <h1>South Africa visa decisions</h1>
    <p class="page-meta">Published decisions only &bull; Not an approval rate &bull; Not legal advice</p>
    <section class="page-answer page-answer-top">
      <p class="answer-figure"><strong>No country figure</strong> in the six published office files.</p>
      <p>No office page in this tracker names South Africa. The files do not record nationality, so the tracker cannot show a South Africa count or a South Africa file date.</p>
      <p>This is not an approval rate or a promise of an outcome.</p>
      <p class="answer-links"><a href="/find-my-office">Find the office for your application</a> <a href="/decisions-by-office">See all six office files and dates</a></p>
    </section>
    <!-- first-paint:end -->
    <section>
      <h2>What the files do show</h2>
      <p>Each office file records an application number and an outcome. None of the six files records the applicant's nationality or country. A page with a South Africa count would have to invent that field.</p>
      <p>The newest files are listed on the <a href="/decisions-by-office">decisions by office page</a> and the <a href="/new-delhi-visa-decisions">office pages</a>. They describe the offices that publish them, not the nationality of the applicants.</p>
    </section>
    <section>
      <h2>What to do next</h2>
      <p>Use the <a href="https://www.irishimmigration.ie/visa-offices/" target="_blank" rel="noopener noreferrer">official ISD visa offices page</a> to find the office for South Africa. Then search the application number in all six published files. A missing number is not a refusal.</p>
      <p><a href="/how-to-read-irish-visa-decision-list">How to read the decision list</a> &middot; <a href="/visa?tab=search">Search all six offices</a> &middot; <a href="/approval-list">What an approval list means</a></p>
    </section>`;
  return shell({ route, title, description, body, jsonLd: {
    '@context': 'https://schema.org', '@type': 'Article', headline: 'South Africa visa decisions',
    description, url: `${SITE}${route}`, datePublished: '2026-12-12', dateModified: '2026-12-12',
    inLanguage: 'en', author: { '@type': 'Person', name: 'Parth Soni', url: `${SITE}/about` },
    publisher: { '@type': 'Organization', name: 'Irish Visa Decision Tracker', url: `${SITE}/` },
  } });
}

export function approvalListSeo(office = {}) {
  const decisions = Number(office.decisions) || 0;
  const date = iso(office.report_date);
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(date);
  const countText = decisions.toLocaleString('en-IE');
  const titleCandidates = [];
  if (decisions > 0 && validDate) {
    const dayWithYear = shortDate(date);
    titleCandidates.push(
      `Ireland visa approval list: ${countText} New Delhi, ${dayWithYear}`,
      `Ireland visa approval list: ${countText} New Delhi, ${dayWithYear.replace(/ \d{4}$/, '')}`,
      `Ireland visa approval list: ${countText} New Delhi`,
    );
  }
  titleCandidates.push('Ireland visa approval list: New Delhi office', 'Ireland visa approval list | Tracker');
  const descriptionCandidates = [];
  if (decisions > 0 && validDate) {
    descriptionCandidates.push(
      `The latest New Delhi file has ${countText} published decisions, including approvals and refusals. It is not an approval rate.`,
      `The latest New Delhi file has ${countText} published decisions, including approvals and refusals. Not an approval rate.`,
      `New Delhi's latest file has ${countText} published decisions. Not an approval rate.`,
    );
  }
  descriptionCandidates.push('Published New Delhi decisions, including approvals and refusals. Not an approval rate.');
  return { title: fitTitle(titleCandidates), description: fitDescription(descriptionCandidates) };
}

function approvalListPage(data) {
  const office = data.bySlug.get('new-delhi') || {};
  const decisions = Number(office.decisions) || 0;
  const approved = Number(office.approved) || 0;
  const refused = Number(office.refused) || 0;
  const date = iso(office.report_date);
  const route = '/approval-list';
  const seo = approvalListSeo(office);
  const title = seo.title;
  const description = seo.description;
  const body = `    <!-- first-paint:start -->
    <h1>Ireland visa approval list</h1>
    <p class="page-meta">Published decisions only &bull; Not an approval rate &bull; Not legal advice</p>
    <section class="page-answer page-answer-top">
      <p class="answer-figure"><strong>${decisions.toLocaleString('en-IE')} decisions</strong> in New Delhi's latest file, dated <time datetime="${date}">${longDate(date)}</time>.</p>
      <p>An Ireland visa approval list is the published decision list, not a separate list of approved applicants. New Delhi's latest file has ${decisions.toLocaleString('en-IE')} decisions: ${approved.toLocaleString('en-IE')} approved and ${refused.toLocaleString('en-IE')} refused.</p>
      <p>This is a decision list, not an approval list. It is not an approval rate or a promise of an outcome.</p>
      <p class="answer-links"><a href="/new-delhi-visa-decisions">New Delhi office page — latest file and counts</a> <a href="/how-to-read-irish-visa-decision-list">How to read the decision list</a></p>
    </section>
    <!-- first-paint:end -->
    <div class="status-grid">
      <div class="status-card"><span class="status-kicker">Report date</span><strong>${longDate(date)}</strong><span>Latest official file</span></div>
      <div class="status-card"><span class="status-kicker">Decisions</span><strong>${decisions.toLocaleString('en-IE')}</strong><span>In that file</span></div>
      <div class="status-card"><span class="status-kicker">Approved</span><strong>${approved.toLocaleString('en-IE')}</strong><span>Published rows</span></div>
      <div class="status-card"><span class="status-kicker">Refused</span><strong>${refused.toLocaleString('en-IE')}</strong><span>Published rows</span></div>
    </div>
    <section>
      <h2>What the published list is</h2>
      <p>The list is a table of application numbers and outcomes. Each row records one decision: <strong>Approved</strong> or <strong>Refused</strong>. The approved rows are not a separate approved list, and the refused rows stay in the same file.</p>
      <p>The approved and refused figures describe the published rows. They do not tell you whether a particular application will be approved.</p>
    </section>
    <section>
      <h2>What an approval list is not</h2>
      <p>It is not a list of people who will get a visa. It is not a priority list, a queue position or an approval rate. Passport return and the visa itself come from the office or VFS, not from this tracker.</p>
      <p>This is not an approval rate or a promise of an outcome.</p>
    </section>
    <section>
      <h2>Why there is no country approval rate</h2>
      <p>The files do not record nationality, visa category or reasons. A country page can name the office and the file, but it cannot give a country-only count. Read the <a href="/india-visa-decisions">India</a>, <a href="/bangladesh-visa-decisions">Bangladesh</a>, <a href="/pakistan-visa-decisions">Pakistan</a>, <a href="/nepal-visa-decisions">Nepal</a>, <a href="/sri-lanka-visa-decisions">Sri Lanka</a>, <a href="/nigeria-visa-decisions">Nigeria</a> and <a href="/south-africa-visa-decisions">South Africa</a> pages for the office that covers each country.</p>
    </section>
    <section>
      <h2>Check a decision</h2>
      <p><a href="/visa?tab=search">Search an application number</a> across all six offices, or open the <a href="/decisions-by-office">decisions by office page</a>. A missing number is not a refusal.</p>
      <p><a href="/ireland-visa-decision-check">Ireland visa decision check</a> &middot; <a href="/ireland-visa-decision-list">Ireland visa decision list</a> &middot; <a href="/ireland-visa-tracking-india">Ireland visa tracking weekly decisions India</a></p>
    </section>`;
  return shell({ route, title, description, body, jsonLd: {
    '@context': 'https://schema.org',
    '@type': 'Article', headline: 'Ireland visa approval list',
    description, url: `${SITE}${route}`, datePublished: '2026-12-12', dateModified: date,
    inLanguage: 'en', author: { '@type': 'Person', name: 'Parth Soni', url: `${SITE}/about` },
    publisher: { '@type': 'Organization', name: 'Irish Visa Decision Tracker', url: `${SITE}/` },
  } });
}

function newestDelhi(data) {
  const office = data.bySlug.get('new-delhi') || {};
  return {
    office,
    decisions: Number(office.decisions) || 0,
    approved: Number(office.approved) || 0,
    refused: Number(office.refused) || 0,
    date: iso(office.report_date),
  };
}

function modifiedDate(route, date) {
  return [date, reviewedDate(route)].filter(Boolean).sort().at(-1) || reviewedDate(route);
}

function irelandVisaDecisionCheckPage(data) {
  const { decisions, date } = newestDelhi(data);
  const route = '/ireland-visa-decision-check';
  const title = fitTitle([
    'Ireland visa decision check: how to check | Tracker',
    'Ireland visa decision check | Tracker',
  ]);
  const description = fitDescription([
    'Check an Irish visa decision by 8-digit application number across six published office files. A missing number is not a refusal. Not an approval rate.',
    'Check an Irish visa decision across six published office files. A missing number is not a refusal. Not an approval rate.',
  ]);
  const body = `    <!-- first-paint:start -->
    <h1>Ireland visa decision check</h1>
    <p class="page-meta">Published decisions only &bull; Not a live status &bull; Not legal advice</p>
    <section class="page-answer page-answer-top">
      <p class="answer-figure"><strong>${num(decisions)} decisions</strong> in New Delhi's latest file, dated <time datetime="${date}">${longDate(date)}</time>.</p>
      <p>To check an Irish visa decision, search your 8-digit application number on the <a href="/check">Check a case page</a> or in all six published office files. A found number shows the published outcome; a missing number is not a refusal.</p>
      <p>This is a decision check against published files, not a live application status. It is not an approval rate or a promise of an outcome.</p>
      <p class="answer-links"><a href="/check">Check a case — search by application number</a> <a href="/visa?tab=search">Search all six office files</a></p>
    </section>
    <!-- first-paint:end -->
    <section>
      <h2>What a decision check can say</h2>
      <p>A found number gives the published outcome and the decision date the file records. A date gives the decision rows published on that day. A country or office name gives the office that covers it and the date of its latest file.</p>
      <p>The tracker reads published office files only. It cannot see a live application, give a reason for a refusal or estimate your own decision date.</p>
      <p>The published rows are not an approval rate or a promise of an outcome. Read the <a href="/how-to-read-irish-visa-decision-list">decision-list guide</a> for each column and date.</p>
    </section>
    <section>
      <h2>What to have ready</h2>
      <ul class="study-list">
        <li><strong>The 8-digit application number</strong> on your receipt or decision email, usually prefixed with IRL.</li>
        <li><strong>Not a VFS reference</strong>, passport number, payment reference or a number from a different application.</li>
      </ul>
      <p>Spaces, dashes and the IRL prefix are optional in the tracker search. Leading zeros are kept. <a href="/help#find-number">Help finding the application number</a> &middot; <a href="/check#missing">What a missing number means</a></p>
    </section>
    <section>
      <h2>Check all six office files</h2>
      <p>New Delhi's latest file is dated ${longDate(date)} and has ${num(decisions)} decisions. The other published offices are <a href="/beijing-visa-decisions">Beijing</a>, <a href="/abu-dhabi-visa-decisions">Abu Dhabi</a>, <a href="/abuja-visa-decisions">Abuja</a>, <a href="/ankara-visa-decisions">Ankara</a> and <a href="/dublin-visa-decisions">Dublin</a>.</p>
      <p class="page-nav"><a href="/decisions-by-office">All office files and dates</a> &middot; <a href="/reports">Official report archive</a> &middot; <a href="/visa-list-dates.ics">Next list dates calendar (.ics)</a> &middot; <a href="/how-to-read-irish-visa-decision-list">How to read the list</a></p>
    </section>`;
  return shell({ route, title, description, body, jsonLd: {
    '@context': 'https://schema.org', '@type': 'Article', headline: 'Ireland visa decision check',
    description, url: `${SITE}${route}`, datePublished: '2026-12-30', dateModified: modifiedDate(route, date),
    inLanguage: 'en', author: { '@type': 'Person', name: 'Parth Soni', url: `${SITE}/about` },
    publisher: { '@type': 'Organization', name: 'Irish Visa Decision Tracker', url: `${SITE}/` },
  } });
}

function irelandVisaDecisionListPage(data) {
  const { decisions, approved, refused, date } = newestDelhi(data);
  const route = '/ireland-visa-decision-list';
  const countText = num(decisions);
  const dayWithYear = shortDate(date);
  const title = fitTitle([
    `Ireland visa decision list: ${countText} New Delhi, ${dayWithYear}`,
    `Ireland visa decision list: ${countText} New Delhi, ${dayWithYear.replace(/ \d{4}$/, '')}`,
    `Ireland visa decision list: ${countText} New Delhi`,
    'Ireland visa decision list: New Delhi office',
    'Ireland visa decision list | Tracker',
  ]);
  const description = fitDescription([
    `An Ireland visa decision list is a published office file of application numbers and outcomes. Latest New Delhi file: ${countText} decisions, ${dayWithYear}. Not an approval rate.`,
    `Ireland visa decision list: published office files of application numbers and outcomes. Latest New Delhi file: ${countText} decisions. Not an approval rate.`,
    'Ireland visa decision list: published office files of application numbers and outcomes. Not an approval rate.',
  ]);
  const body = `    <!-- first-paint:start -->
    <h1>Ireland visa decision list</h1>
    <p class="page-meta">Published decisions only &bull; Not an approval rate &bull; Not legal advice</p>
    <section class="page-answer page-answer-top">
      <p class="answer-figure"><strong>${countText} decisions</strong> in New Delhi's latest file, dated <time datetime="${date}">${longDate(date)}</time>.</p>
      <p>An Ireland visa decision list is a table of application numbers and published outcomes, not a separate list of approved applicants. New Delhi's latest file, dated ${longDate(date)}, has ${countText} decisions: ${num(approved)} approved and ${num(refused)} refused.</p>
      <p>This is a decision list, not an approval list, and it is not an approval rate or a promise of an outcome.</p>
      <p class="answer-links"><a href="/new-delhi-visa-decisions">New Delhi office page — latest file and counts</a> <a href="/how-to-read-irish-visa-decision-list">How to read the decision list</a></p>
    </section>
    <!-- first-paint:end -->
    <div class="status-grid">
      <div class="status-card"><span class="status-kicker">Report date</span><strong>${longDate(date)}</strong><span>Latest official file</span></div>
      <div class="status-card"><span class="status-kicker">Decisions</span><strong>${countText}</strong><span>In that file</span></div>
      <div class="status-card"><span class="status-kicker">Approved</span><strong>${num(approved)}</strong><span>Published rows</span></div>
      <div class="status-card"><span class="status-kicker">Refused</span><strong>${num(refused)}</strong><span>Published rows</span></div>
    </div>
    <section>
      <h2>What the published list contains</h2>
      <p>Each row has an application number and one outcome: <strong>Approved</strong> or <strong>Refused</strong>. The files do not record nationality, visa category or a reason for the decision. A published row is not a live application status and not the decision letter.</p>
      <p>The approved and refused figures describe the published rows. They do not tell you whether a particular application will be approved. Read <a href="/approved-or-refused">what an approval or refusal means next</a> and the <a href="/how-to-read-irish-visa-decision-list">guide to reading the list</a>.</p>
    </section>
    <section>
      <h2>Which offices publish a decision list</h2>
      <p>The tracker reads six Irish visa office files: New Delhi, Beijing, Abu Dhabi, Abuja, Ankara and Dublin. New Delhi republishes a cumulative file; Abu Dhabi, Abuja and Ankara publish weekly periods; Beijing and Dublin publish snapshots.</p>
      <p class="page-nav"><a href="/decisions-by-office">All six office files and dates</a> &middot; <a href="/reports">Official report archive</a> &middot; <a href="/decisions">Decisions by date</a> &middot; <a href="/monthly-report">Monthly report</a></p>
    </section>
    <section>
      <h2>Check a number in the list</h2>
      <p>Use the 8-digit application number on the <a href="/check">Check a case page</a> or <a href="/visa?tab=search">search all six offices</a>. A missing number is not a refusal. For the office that covers India, read the <a href="/india-visa-decisions">India visa decisions page</a>.</p>
      <p class="page-nav"><a href="/approval-list">What an approval list means</a> &middot; <a href="/irish-visa-decision-dates-2026">Irish visa decision dates 2026</a> &middot; <a href="/how-to-read-irish-visa-decision-list">How to read the list</a></p>
    </section>`;
  return shell({ route, title, description, body, jsonLd: {
    '@context': 'https://schema.org', '@type': 'Article', headline: 'Ireland visa decision list',
    description, url: `${SITE}${route}`, datePublished: '2026-12-30', dateModified: modifiedDate(route, date),
    inLanguage: 'en', author: { '@type': 'Person', name: 'Parth Soni', url: `${SITE}/about` },
    publisher: { '@type': 'Organization', name: 'Irish Visa Decision Tracker', url: `${SITE}/` },
  } });
}

function irelandVisaTrackingIndiaPage(data) {
  const { decisions, approved, refused, date } = newestDelhi(data);
  const route = '/ireland-visa-tracking-india';
  const countText = num(decisions);
  const title = fitTitle([
    'Ireland visa tracking: weekly decisions India',
    'Ireland visa tracking India | Tracker',
  ]);
  const description = fitDescription([
    `Ireland visa tracking for India: New Delhi publishes a cumulative file, not a weekly report. Latest file: ${countText} decisions. Not an approval rate.`,
    'Ireland visa tracking for India: New Delhi publishes a cumulative decision file, not a weekly report. Not an approval rate.',
  ]);
  const body = `    <!-- first-paint:start -->
    <h1>Ireland visa tracking weekly decisions India</h1>
    <p class="page-meta">Published decisions only &bull; Not an approval rate &bull; New Delhi office</p>
    <section class="page-answer page-answer-top">
      <p class="answer-figure"><strong>${countText} decisions</strong> in New Delhi's latest file, dated <time datetime="${date}">${longDate(date)}</time>.</p>
      <p>New Delhi publishes a cumulative decision file, not a separate weekly report for India. The latest file, dated ${longDate(date)}, has ${countText} decisions: ${num(approved)} approved and ${num(refused)} refused.</p>
      <p>New Delhi covers India, Bangladesh, Nepal and Sri Lanka. The file does not record nationality, so ${countText} is the office count, not a count for India alone. It is not an approval rate or a promise of an outcome.</p>
      <p class="answer-links"><a href="/new-delhi-visa-decisions">New Delhi office page — latest file and counts</a> <a href="/india-visa-decisions">India visa decisions</a></p>
    </section>
    <!-- first-paint:end -->
    <div class="status-grid">
      <div class="status-card"><span class="status-kicker">Report date</span><strong>${longDate(date)}</strong><span>Latest official file</span></div>
      <div class="status-card"><span class="status-kicker">Decisions</span><strong>${countText}</strong><span>In that file</span></div>
      <div class="status-card"><span class="status-kicker">Approved</span><strong>${num(approved)}</strong><span>Published rows</span></div>
      <div class="status-card"><span class="status-kicker">Refused</span><strong>${num(refused)}</strong><span>Published rows</span></div>
    </div>
    <section>
      <h2>Why the search says weekly</h2>
      <p>New Delhi republishes a cumulative file. Abu Dhabi, Abuja and Ankara publish weekly periods, so their report date is the end of a period. Beijing and Dublin publish snapshots. A decision listed in a weekly report may have been made earlier in that period.</p>
      <p>Use the report date shown beside each office file. Read the <a href="/how-to-read-irish-visa-decision-list">decision-list guide</a> for the date meaning and why a missing number is not a refusal.</p>
    </section>
    <section>
      <h2>Track an application</h2>
      <p>Use the 8-digit application number on the <a href="/check">Check a case page</a> or <a href="/visa?tab=search">search all six office files</a>. A found number shows the published outcome. A missing number is not a refusal; read <a href="/check#missing">what a missing number means</a>.</p>
      <p>The tracker reads published files only. It is not a live application status and does not predict when a decision will be made.</p>
      <p class="page-nav"><a href="/decisions-by-office">All office files and dates</a> &middot; <a href="/decisions">Decisions by date</a> &middot; <a href="/reports">Official report archive</a> &middot; <a href="/visa-list-dates.ics">Next list dates calendar (.ics)</a> &middot; <a href="/approval-list">What an approval list means</a></p>
    </section>`;
  return shell({ route, title, description, body, jsonLd: {
    '@context': 'https://schema.org', '@type': 'Article', headline: 'Ireland visa tracking weekly decisions India',
    description, url: `${SITE}${route}`, datePublished: '2026-12-30', dateModified: modifiedDate(route, date),
    inLanguage: 'en', author: { '@type': 'Person', name: 'Parth Soni', url: `${SITE}/about` },
    publisher: { '@type': 'Organization', name: 'Irish Visa Decision Tracker', url: `${SITE}/` },
  } });
}

function visaTrackingPage(data) {
  const offices = OFFICES.map((slug) => data.bySlug.get(slug)).filter(Boolean);
  const tracking = buildVisaTracking({ history: data.figureHistory, offices });
  const currentLabel = weekLabel(tracking.current);
  const previousLabel = weekLabel(tracking.previous);
  const answer = tracking.currentCount === 0
    ? 'No weekly count yet.'
    : `Weekly counts for ${tracking.currentCount} of six offices.`;
  const answerText = tracking.currentCount === 0
    ? 'The six offices have a latest published figure, but the daily history has fewer than two recorded days. A week is not calculated from one day. Each office row shows its latest figure and newest report date until a comparison is possible.'
    : `The current week uses at least two recorded days in ${currentLabel}. Each office row also shows its latest published figure and newest report date.`;
  const coverage = tracking.coverage;
  const coverageLine = coverage.days === 0
    ? 'The history holds no days yet.'
    : coverage.days === 1
      ? `The history holds 1 day so far: ${longDate(coverage.first)}.`
      : `The history holds ${num(coverage.days)} days so far, from ${longDate(coverage.first)} to ${longDate(coverage.last)}.`;
  const rows = tracking.rows.map((row) => `      <article class="tracking-row">
        <h3><a href="${esc(row.route)}">${esc(row.name)}</a></h3>
        <p class="tracking-latest"><strong>${num(row.latest.decisions)} decisions</strong> in the latest published file, dated <time datetime="${esc(row.latest.reportDate)}">${longDate(row.latest.reportDate)}</time>.</p>
        <dl class="tracking-weeks">
          <div>
            <dt>This week<span class="tracking-window">${currentLabel}</span></dt>
            ${weekCell(row.currentWeek)}
          </div>
          <div>
            <dt>Week before<span class="tracking-window">${previousLabel}</span></dt>
            ${weekCell(row.previousWeek)}
          </div>
        </dl>
      </article>`).join('\n');
  const title = 'Ireland visa tracking: weekly decisions by office';
  const description = 'Latest published decision counts for six Irish visa offices, with a weekly comparison once two days are recorded. Not an approval rate.';
  const body = `    <!-- first-paint:start -->
    <h1>Ireland visa tracking</h1>
    <p class="page-meta">Decision counts only &bull; Not an approval rate &bull; Six offices</p>
    <section class="page-answer page-answer-top">
      <p class="answer-figure"><strong>${answer}</strong></p>
      <p>${answerText}</p>
      <p>The weekly comparison fills in as each day is recorded.</p>
      <p class="answer-links"><a href="#office-figures">Six office figures</a> <a href="/decisions-by-office">All office files and dates</a></p>
    </section>
    <!-- first-paint:end -->
    <section>
      <h2>What a decision count is</h2>
      <p>A decision count is the number of application decisions in a published office file. It counts decision rows, not applications approved. It is not an approval rate and it does not predict an outcome.</p>
      <p>The office files record an application number and an outcome. This page uses the office totals. It does not list applicants or decide a case.</p>
    </section>
    <section>
      <h2>What the week covers</h2>
      <p>A week runs Monday to Sunday. This week is <strong>${currentLabel}</strong>. The week before is <strong>${previousLabel}</strong>.</p>
      <p>A weekly count is the change between the first and last recorded office figures in that week. It needs at least two recorded days. One recorded day is not a week. The newest report date is the date on the office's latest published file; it can be older than the day it was recorded here.</p>
      <p class="small-note" id="history-coverage">The daily office history started on <time datetime="${HISTORY_START}">${longDate(HISTORY_START)}</time>. ${coverageLine} Weekly figures get more useful as days are added. A day is added only after the tracker records the published office figure.</p>
    </section>
    <section id="office-figures">
      <h2>Decisions by office</h2>
      <p>Each row links to the office page with the latest file, count and source. These are decision counts, not an approval rate.</p>
      <div class="tracking-list">
${rows}
      </div>
    </section>
    <section id="by-country">
      <h2>By country</h2>
      <p>The office files do not record nationality. These pages name the office that covers each country and explain what the file can and cannot show.</p>
      <p class="country-links">${COUNTRY_LINKS}</p>
      <p class="country-note">${COUNTRY_NOTE}</p>
    </section>
    <section>
      <h2>Check an application</h2>
      <p>Use the eight-digit application number to <a href="/visa?tab=search">search all six offices</a>. A missing number is not a refusal. The <a href="/how-to-read-irish-visa-decision-list">decision-list guide</a> explains the report date and the row.</p>
      <p class="page-nav"><a href="/decisions-by-office">All office files and dates</a> &middot; <a href="/how-to-read-irish-visa-decision-list">How to read the list</a> &middot; <a href="/approval-list">What an approval list means</a></p>
    </section>
    <p class="small-note">Source: the daily office figure history for recorded days and the latest published office files for the newest figures. Independent and unofficial. Not immigration advice.</p>`;
  const weeklyAnswer = tracking.currentCount === 0
    ? 'No weekly count yet. The six offices have a latest published figure, but the daily history has fewer than two recorded days.'
    : `${answer} ${answerText}`;
  return shell({ route: '/visa-tracking', title, description, body, jsonLd: {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Article', headline: 'Ireland visa tracking: weekly decisions by office',
        description, url: `${SITE}/visa-tracking`, datePublished: '2026-12-12', dateModified: '2026-12-12',
        inLanguage: 'en', author: { '@type': 'Person', name: 'Parth Soni', url: `${SITE}/about` },
        publisher: { '@type': 'Organization', name: 'Irish Visa Decision Tracker', url: `${SITE}/` },
      },
      {
        '@type': 'FAQPage',
        mainEntity: [
          ['How many decisions came out this week?', weeklyAnswer],
          ['What is a decision count?', 'A decision count is the number of application decisions in a published office file. It counts decision rows, not applications approved.'],
          ['What does the week cover?', 'A week runs Monday to Sunday.'],
          ['Why does a week need two recorded days?', 'A weekly count is the change between the first and last recorded office figures in that week. It needs at least two recorded days. One recorded day is not a week.'],
          ['How do I check an application?', 'Use the eight-digit application number to search all six offices.'],
        ].map(([question, answer]) => ({ '@type': 'Question', name: question, acceptedAnswer: { '@type': 'Answer', text: answer } })),
      },
    ],
  } });
}

function guideSourceCell(office) {
  const file = httpUrl(office.source_file);
  const page = httpUrl(office.source_url || office.source);
  const href = file || page;
  if (!href) return 'Source not recorded';
  let label = 'Official page';
  if (file) {
    if (/\.pdf(?:$|[?#])/i.test(file)) label = 'Official PDF file';
    else if (/\.(?:ods|xlsx?)(?:$|[?#])/i.test(file)) label = 'Official ODS file';
    else label = page && file === page ? 'Official page' : 'Official file';
  }
  let html = `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  if (page && page !== file) {
    html += ` &middot; <a href="${esc(page)}" target="_blank" rel="noopener noreferrer">Office page</a>`;
  }
  return html;
}

function guideNextExpected(fresh) {
  if (!fresh) return 'Next date not known';
  if (fresh.status === 'error' || fresh.operational_status === 'down') {
    const blocked = /HTTP 403/i.test(String(fresh.note || '')) ? ' (HTTP 403)' : '';
    return `Source unavailable${blocked}; next date not known`;
  }
  const rule = fresh.expected_rule || {};
  if (rule.kind === 'irregular') return 'No fixed date; snapshots are irregular';
  const next = iso(fresh.next_due_at);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(next)) return 'No fixed date; next date not known';
  return `<time datetime="${esc(next)}">${esc(longDate(next))}</time>`;
}

function officeListGuideTable(data) {
  const rows = OFFICES.map((slug) => {
    const office = data.bySlug.get(slug) || {};
    const fresh = data.freshBySlug.get(slug);
    const name = office.name || (OFFICE_META[slug] && OFFICE_META[slug].name) || slug;
    const cadence = (SCHEDULE_OFFICE_META[slug] && SCHEDULE_OFFICE_META[slug].cadence) || 'Cadence not recorded';
    const format = data.numberFormatBySlug.get(slug) || 'not published';
    return `            <tr data-guide-office="${esc(slug)}">
              <th scope="row"><a href="${esc(office.route || `/${slug}-visa-decisions`)}">${esc(name)}</a></th>
              <td data-label="Where the list is published">${guideSourceCell(office)}</td>
              <td data-label="How often it updates">${esc(cadence)}</td>
              <td data-label="The number you need">${esc(format)}</td>
              <td data-label="Next expected list date">${guideNextExpected(fresh)}</td>
            </tr>`;
  }).join('\n');
  return `<section id="office-list-guide" aria-labelledby="office-list-guide-title">
      <h2 id="office-list-guide-title">Where each office publishes its decision list</h2>
      <div class="table-wrap" role="region" aria-label="Where each office publishes its decision list" tabindex="0">
        <table class="office-table stack-table guide-offices-table">
          <caption>Office, official source, usual cadence, application number format and next expected list date. Expected dates are not guarantees.</caption>
          <thead><tr><th scope="col">Office</th><th scope="col">Where the list is published</th><th scope="col">How often it updates</th><th scope="col">The number you need</th><th scope="col">Next expected list date</th></tr></thead>
          <tbody>
${rows}
          </tbody>
        </table>
      </div>
      <p class="small-note">A missing number is not a refusal. The expected date comes from the latest stored report date and the office's usual rhythm; it is not a promise.</p>
    </section>`;
}

function howToReadPage(data) {
  const delhi = data.bySlug.get('new-delhi');
  const delhiDate = iso(delhi.report_date);
  const body = `    <h1>How to read the Irish visa decision list</h1>
    <p class="page-meta">Published decisions only &bull; Not a live status check &bull; Not legal advice</p>

    ${officeListGuideTable(data)}

    <section class="page-answer page-answer-top" aria-labelledby="page-answer-figure">
      <p class="answer-figure" id="page-answer-figure"><strong>${num(delhi.decisions)} decisions</strong> in New Delhi's latest published file, dated <time datetime="${esc(delhiDate)}">${esc(longDate(delhiDate))}</time>.</p>
      <p>The list records the office's published decisions. It does not show approval odds.</p>
      <p class="answer-links"><a href="/decisions-by-office">All six office pages — newest file date and decision count for each</a> <a href="/decisions">Latest decisions — browse by published date</a></p>
    </section>

    <p class="country-links">${COUNTRY_LINKS}</p>
    <p class="country-note">${COUNTRY_NOTE}</p>
    <p class="office-links"><strong>By office:</strong> <a href="/new-delhi-visa-decisions">New Delhi</a> &middot; <a href="/beijing-visa-decisions">Beijing</a> &middot; <a href="/abu-dhabi-visa-decisions">Abu Dhabi</a> &middot; <a href="/abuja-visa-decisions">Abuja</a> &middot; <a href="/ankara-visa-decisions">Ankara</a> &middot; <a href="/dublin-visa-decisions">Dublin</a></p>

    <p class="page-lede">An Irish visa decision list is a table of application numbers and outcomes published by a visa office. It is evidence that a decision was published, not a live case tracker and not the decision letter. This guide explains each column, the difference between a report date and a decision date, and what a missing row does and does not mean.</p>

    ${aiAnswersBlock({ route: '/how-to-read-irish-visa-decision-list', manifest: data.manifest, freshness: data.freshness })}

    <section>
      <h2>An annotated example</h2>
      <p>The table below is illustrative only. None of these numbers belongs to a real applicant.</p>
      <div class="table-wrap" role="region" aria-label="Illustrative visa decision list" tabindex="0">
        <table class="office-table compare-table">
          <caption>Illustrative example, not an official report</caption>
          <thead><tr><th scope="col">Application number</th><th scope="col">Decision</th><th scope="col">How to read it</th></tr></thead>
          <tbody>
            <tr><td><code>10000001</code></td><td>Approved</td><td>The published file records an approval. The visa, passport return and any conditions still come from the office and the decision letter.</td></tr>
            <tr><td><code>10000002</code></td><td>Refused</td><td>The published file records a refusal. The reason and any appeal or review right are in the decision letter, not in this table.</td></tr>
            <tr><td><code>10000003</code></td><td>Not listed</td><td>The number is not in the file the tracker checked. It may be unpublished, in another office, or written differently. This is not a refusal.</td></tr>
          </tbody>
        </table>
      </div>
      <p class="small-note">A published row is not a promise that a passport has been returned, that a visa has been issued, or that entry will be granted at the border.</p>
    </section>

    <section>
      <h2>Report date is not always decision date</h2>
      <p>New Delhi republishes a cumulative file; its report date is the day the file was published. Abu Dhabi, Abuja and Ankara publish weekly periods, so the report date is the end of a period. Beijing and Dublin publish snapshots. A decision listed in a weekly report may have been made earlier in that period.</p>
      <p>When a date is attached to the row itself, the tracker shows it as the decision date. When it is not, the report date is the only date the file supports. Do not treat either date as a promise about passport return.</p>
    </section>

    <section id="file-formats">
      <h2>What each office file contains</h2>
      <p>The six offices do not publish the same file format. Read the row and the date against the format the office actually publishes:</p>
      <div class="table-wrap" role="region" aria-label="Published file formats for the six offices" tabindex="0">
        <table class="office-table compare-table">
          <caption>File format, our row reading and the date the file supports, by office</caption>
          <thead><tr><th scope="col">Office</th><th scope="col">File format</th><th scope="col">What a row records</th><th scope="col">What the date means</th></tr></thead>
          <tbody>
            <tr><th scope="row"><a href="/new-delhi-visa-decisions">New Delhi</a></th><td>Cumulative ODS list, republished</td><td>Application number and Approved or Refused</td><td>The report date is the day the file was published; the tracker keeps the dated days it has seen.</td></tr>
            <tr><th scope="row"><a href="/beijing-visa-decisions">Beijing</a></th><td>Cumulative ODS snapshot</td><td>Application number and Approved or Refused</td><td>The snapshot date is the file date; a decision may not appear until the next snapshot.</td></tr>
            <tr><th scope="row"><a href="/abu-dhabi-visa-decisions">Abu Dhabi</a></th><td>Weekly PDF report</td><td>Application number and outcome for the reporting period</td><td>The report date is the end of the period, not the date of an individual decision.</td></tr>
            <tr><th scope="row"><a href="/abuja-visa-decisions">Abuja</a></th><td>Weekly PDF report</td><td>Application number and outcome for the reporting period</td><td>The report date is the end of the period, not the date of an individual decision.</td></tr>
            <tr><th scope="row"><a href="/ankara-visa-decisions">Ankara</a></th><td>Weekly PDF report, some scanned</td><td>Application number and outcome for the reporting period; OCR can introduce a row error</td><td>The report date is the end of the period. Verify a row against the official PDF.</td></tr>
            <tr><th scope="row"><a href="/dublin-visa-decisions">Dublin</a></th><td>Official HTML snapshot, newest rows</td><td>Application number and outcome in the newest published table</td><td>The snapshot date is the published list date; a decision may appear on a later Tuesday.</td></tr>
          </tbody>
        </table>
      </div>
      <p class="small-note">Sources and current file links are in the table above. A row is evidence of a published decision, not the decision letter and not a live application status.</p>
    </section>

    <section>
      <h2>Why a number may be missing</h2>
      <ul class="study-list">
        <li><strong>Not published yet.</strong> A decision can be made before the next report is published.</li>
        <li><strong>Another office.</strong> Some applications are transferred, including specified New Delhi cases decided by Dublin.</li>
        <li><strong>Another reference.</strong> A VFS reference, payment reference or passport number is not the application number.</li>
        <li><strong>A file gap.</strong> A late, missing or corrected report is a publication gap, not a refusal.</li>
      </ul>
      <p><a href="/missing-decision">What to check when a number is missing</a> &middot; <a href="/new-delhi-or-dublin">New Delhi or Dublin?</a> &middot; <a href="/vfs-reference-vs-application-number">VFS reference vs application number</a></p>
    </section>

    <section>
      <h2>How to check a row against the source</h2>
      <ol class="study-list">
        <li>Open the office page for the country or application type on your receipt.</li>
        <li>Open the latest report or the dated report named in the result.</li>
        <li>Compare the application number and outcome with the official file linked beside the table.</li>
        <li>If the official file has the row but the tracker does not, <a href="/contact#report-error">report a correction</a> with the office, report date and source URL.</li>
      </ol>
      <p class="page-nav"><a href="/">Search an application number</a> &middot; <a href="/reports">Official report archive</a> &middot; <a href="/approved-or-refused">Approved or refused: what next</a> &middot; <a href="/methodology">Methodology</a> &middot; <a href="/">All pages</a></p>
    </section>

    <section>
      <h2>Common questions</h2>
      <h3>Does “Approved” mean my visa is ready?</h3>
      <p>No. It means the published report records an approval. Wait for the office or VFS to return your passport and check the visa before travelling.</p>
      <h3>Is a missing number a refusal?</h3>
      <p>No. It means the tracker did not find the number in the files it could check. Read <a href="/missing-decision">the missing-number guide</a> before drawing a conclusion.</p>
      <h3>Can the tracker change a decision?</h3>
      <p>No. It is an independent record of published files. Only the visa office can change or explain a decision.</p>
    </section>`;
  const route = '/how-to-read-irish-visa-decision-list';
  return shell({
    route,
    title: 'How to read an Irish visa decision list | Tracker',
    description: 'What the columns and dates in an Irish visa decision list mean, why a missing number is not a refusal, and how to check a row against the official source.',
    body,
    jsonLd: {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'Article',
          headline: 'How to read the Irish visa decision list',
          description: 'A guide to the columns, dates and limits of the six Irish visa offices\' published decision lists.',
          url: `${SITE}${route}`,
          datePublished: '2026-11-28',
          dateModified: reviewedDate(route),
          inLanguage: 'en',
          author: { '@type': 'Person', name: 'Parth Soni', url: `${SITE}/about` },
          publisher: { '@type': 'Organization', name: 'Irish Visa Decision Tracker', url: `${SITE}/` },
          isPartOf: { '@id': `${SITE}/#website` },
        },
        {
          '@type': 'FAQPage',
          mainEntity: [
            ['Does “Approved” mean my visa is ready?', 'No. It means the published report records an approval. Wait for the office or VFS to return your passport and check the visa before travelling.'],
            ['Is a missing number a refusal?', 'No. It means the tracker did not find the number in the files it could check. Read the missing-number guide before drawing a conclusion.'],
            ['Can the tracker change a decision?', 'No. It is an independent record of published files. Only the visa office can change or explain a decision.'],
          ].map(([question, answer]) => ({ '@type': 'Question', name: question, acceptedAnswer: { '@type': 'Answer', text: answer } })),
        },
      ],
    },
  });
}

function approvedOrRefusedPage(data) {
  const body = `    <h1>Approved or refused: what next for an Irish visa</h1>
    <p class="page-meta">General information &bull; Not legal advice &bull; Read your decision letter</p>
    <p class="page-lede">An approval and a refusal lead to different next steps, different documents and different deadlines. This page puts them side by side so you can move from a published outcome to the right official source without guessing.</p>

    <section>
      <h2>Side-by-side comparison</h2>
      <div class="table-wrap" role="region" aria-label="Approved and refused Irish visa decisions compared" tabindex="0">
        <table class="office-table compare-table">
          <caption>What an approval and a refusal mean; the decision letter remains the authority</caption>
          <thead><tr><th scope="col">Question</th><th scope="col">Approved</th><th scope="col">Refused</th></tr></thead>
          <tbody>
            <tr><th scope="row">What the published file records</th><td>The office granted the application.</td><td>The office refused the application.</td></tr>
            <tr><th scope="row">What to read first</th><td>Your decision letter and the visa in your passport.</td><td>Your refusal letter, including the reasons and any appeal or review information.</td></tr>
            <tr><th scope="row">Passport</th><td>Wait for the office or VFS to tell you how to submit or collect it. A published approval can appear before the passport is returned.</td><td>The passport return process is set by the office or VFS. Ask them if the letter does not explain it.</td></tr>
            <tr><th scope="row">Travel</th><td>Do not book non-refundable travel until the passport is back and the visa details are checked. A visa permits you to seek entry; the border officer decides entry.</td><td>Do not travel on the refused application. Check the letter before making a new application or appeal.</td></tr>
            <tr><th scope="row">Appeal or review</th><td>Not applicable to the approval.</td><td>Rights depend on the visa type and the letter. From 1 June 2026, short-stay refusals no longer carry a general appeal right except under the EU Free Movement Directive.</td></tr>
            <tr><th scope="row">Reapplying</th><td>Not applicable unless you need a different permission.</td><td>A new application is a new decision with a new fee. Address the reasons in the earlier refusal with evidence.</td></tr>
            <tr><th scope="row">Can the tracker change it?</th><td>No.</td><td>No. The tracker records published outcomes and cannot decide an appeal.</td></tr>
          </tbody>
        </table>
      </div>
      <p class="small-note">Official sources: <a href="https://www.irishimmigration.ie/visa-decisions/" rel="noopener">ISD visa decisions</a> and <a href="https://www.irishimmigration.ie/appeal-a-negative-decision/" rel="noopener">ISD appeal guidance</a>. Independent and unofficial; not immigration advice.</p>
    </section>

    <section>
      <h2>Go to the detailed guide</h2>
      <ul class="study-list">
        <li><a href="/after-approval">Approved: passport, visa checks and arrival</a> — what to do after an approval.</li>
        <li><a href="/after-refusal">Refused: appeal, review or reapply</a> — how to read the letter and find the right route.</li>
        <li><a href="/missing-decision">Number missing from the list</a> — why “not found” is not a refusal.</li>
      </ul>
      <p class="page-nav"><a href="/how-to-read-irish-visa-decision-list">How to read the list</a> &middot; <a href="/reports">Official reports</a> &middot; <a href="/methodology">Methodology</a> &middot; <a href="/">All pages</a></p>
    </section>`;
  const route = '/approved-or-refused';
  const description = 'Compare what an approved or refused Irish visa decision means, what to do about the passport, and when an appeal or new application is possible.';
  return shell({
    route,
    title: 'Approved or Refused: What Next for an Irish Visa',
    description,
    body,
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'Article',
      headline: 'Approved or refused: what next for an Irish visa',
      description,
      url: `${SITE}${route}`,
      datePublished: '2026-11-28',
      dateModified: reviewedDate(route),
      inLanguage: 'en',
      author: { '@type': 'Person', name: 'Parth Soni', url: `${SITE}/about` },
      publisher: { '@type': 'Organization', name: 'Irish Visa Decision Tracker', url: `${SITE}/` },
      isPartOf: { '@id': `${SITE}/#website` },
    },
  });
}

function newDelhiOrDublinPage(data) {
  const delhi = data.bySlug.get('new-delhi');
  const dublin = data.bySlug.get('dublin');
  const body = `    <h1>New Delhi or Dublin? Where to check a visa decision</h1>
    <p class="page-meta">Receipt first &bull; Search all six offices &bull; Not a prediction</p>
    <p class="page-lede">The office named on your receipt is the best starting point, but it is not always the office that publishes the decision. Some applications are transferred to Dublin, and a VFS centre is not a visa office. Search both published files before concluding that a number is missing.</p>

    <section>
      <h2>Applications that may move to Dublin</h2>
      <p>New Delhi’s published scope names several categories that are transferred to Dublin: EU Free Movement family applications; Join Family applications for an Irish national de facto partner, a CSEP or HA de facto partner, or a UK national; Minister of Religion; and Volunteer. The receipt or acknowledgement is the final check for an individual file.</p>
      <div class="table-wrap" role="region" aria-label="New Delhi and Dublin decision files" tabindex="0">
        <table class="office-table compare-table">
          <caption>Where to look and what each office currently publishes</caption>
          <thead><tr><th scope="col">Office</th><th scope="col">Typical scope</th><th scope="col">Latest file</th><th scope="col">Official source</th></tr></thead>
          <tbody>
            <tr><th scope="row"><a href="${delhi.route}">New Delhi</a></th><td>India, Bangladesh, Nepal and Sri Lanka; most applications lodged in the region.</td><td>${esc(longDate(delhi.report_date))}${delhi.decisions ? ` &middot; ${num(delhi.decisions)} rows` : ''}</td><td><a href="${esc(delhi.source_url)}" rel="noopener">Embassy of Ireland, New Delhi</a></td></tr>
            <tr><th scope="row"><a href="${dublin.route}">Dublin</a></th><td>Pakistan and applications transferred to Dublin, including specified family, religion and volunteer categories.</td><td>${esc(longDate(dublin.report_date))}${dublin.decisions ? ` &middot; ${num(dublin.decisions)} rows` : ''}</td><td><a href="${esc(dublin.source_url)}" rel="noopener">ISD visa decisions</a></td></tr>
          </tbody>
        </table>
      </div>
      <p class="small-note">Independent and unofficial. The official file for each office is the authority; a missing row is not a refusal.</p>
    </section>

    <section>
      <h2>How to check both</h2>
      <ol class="study-list">
        <li>Search the 8-digit application number across <a href="/visa?tab=search">all six offices</a>.</li>
        <li>If you restricted the search, open <a href="${delhi.route}">New Delhi</a> and <a href="${dublin.route}">Dublin</a> and check their latest report pages.</li>
        <li>Compare the number, outcome and report date with the official file linked from each report.</li>
        <li>Allow for publication lag. A transfer does not create a new application number or a guaranteed publication date.</li>
      </ol>
      <p class="page-nav"><a href="/missing-decision">Missing-number guide</a> &middot; <a href="/find-my-office">Find my office</a> &middot; <a href="/vfs-reference-vs-application-number">VFS reference vs application number</a> &middot; <a href="/how-to-read-irish-visa-decision-list">How to read the list</a> &middot; <a href="/">All pages</a></p>
    </section>`;
  const route = '/new-delhi-or-dublin';
  return shell({
    route,
    title: 'New Delhi or Dublin? Where to Check a Visa Decision',
    description: 'Which Irish visa applications may be transferred to Dublin, how to search New Delhi and Dublin, and what to check before calling a number missing.',
    body,
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: [
        ['How do I know whether New Delhi or Dublin has my file?', 'Start with the office named on your receipt or acknowledgement. Some categories are transferred to Dublin; search both published files if the number is missing.'],
        ['Does a transfer change my application number?', 'A transfer does not create a new application number. Use the number on your receipt and search all six offices.'],
        ['Is a missing Dublin row a refusal?', 'No. The decision may not be published yet, the file may be elsewhere, or the number may be written differently.'],
      ].map(([question, answer]) => ({ '@type': 'Question', name: question, acceptedAnswer: { '@type': 'Answer', text: answer } })),
    },
  });
}

function vfsReferencePage() {
  const body = `    <h1>VFS reference vs Irish visa application number</h1>
    <p class="page-meta">Two different references &bull; No VFS login &bull; Not a status check</p>
    <p class="page-lede">A VFS reference tracks a visa application centre transaction. The Irish visa application number is the eight-digit number the visa office uses in its published decision list. The tracker searches the application number; a VFS reference will not match a decision row.</p>

    <section>
      <h2>Which reference do I have?</h2>
      <div class="table-wrap" role="region" aria-label="VFS reference and Irish visa application number compared" tabindex="0">
        <table class="office-table compare-table">
          <caption>Where each reference usually appears and what it can do</caption>
          <thead><tr><th scope="col">Reference</th><th scope="col">Where to find it</th><th scope="col">What it is for</th><th scope="col">Matches a decision row?</th></tr></thead>
          <tbody>
            <tr><th scope="row">Irish visa application number</th><td>Receipt, acknowledgement or decision email from the visa office; usually eight digits, often with an IRL prefix.</td><td>The identity used in the published decision file.</td><td><strong>Yes.</strong> Enter the eight digits; an IRL prefix, spaces and dashes are optional.</td></tr>
            <tr><th scope="row">VFS reference</th><td>VFS appointment, receipt, tracking page or SMS.</td><td>The visa application centre’s own transaction or tracking reference.</td><td><strong>No.</strong> It is not the number printed in the office’s decision list.</td></tr>
            <tr><th scope="row">Passport or payment reference</th><td>Passport, bank record or payment receipt.</td><td>Identity or payment reconciliation, not the decision file.</td><td><strong>No.</strong> Do not enter it as an application number.</td></tr>
          </tbody>
        </table>
      </div>
      <p class="small-note">The exact layout of a receipt varies by centre. Use the number labelled as the application number or application ID, not the VFS tracking number.</p>
    </section>

    <section>
      <h2>If you only have a VFS reference</h2>
      <ol class="study-list">
        <li>Open the VFS confirmation or tracking page that gave you the reference.</li>
        <li>Look for a separate application number or application ID, usually eight digits.</li>
        <li>If the receipt only shows the VFS reference, contact the visa application centre that handled the application and ask which number the visa office uses.</li>
        <li>Once you have the application number, <a href="/visa?tab=search">search all six offices</a>.</li>
      </ol>
      <p class="page-nav"><a href="/vfs-tracking">VFS tracking handoff</a> &middot; <a href="/help#find-number">Where to find the application number</a> &middot; <a href="/missing-decision">Number missing</a> &middot; <a href="/how-to-read-irish-visa-decision-list">How to read the list</a> &middot; <a href="/">All pages</a></p>
    </section>`;
  const route = '/vfs-reference-vs-application-number';
  return shell({
    route,
    title: 'VFS Reference vs Irish Visa Application Number',
    description: 'The difference between a VFS tracking reference and the eight-digit Irish visa application number used in published decision lists.',
    body,
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: [
        ['Can I search the tracker with a VFS reference?', 'No. The tracker searches the Irish visa application number printed in the decision file, usually eight digits. A VFS reference is a separate centre reference.'],
        ['Where do I find the application number?', 'Check the visa office receipt, acknowledgement or decision email for the application number or application ID.'],
        ['Does the VFS reference show my decision?', 'It may show centre tracking, not the published decision. Use the application number with the tracker or the official office file.'],
      ].map(([question, answer]) => ({ '@type': 'Question', name: question, acceptedAnswer: { '@type': 'Answer', text: answer } })),
    },
  });
}

const REVISION_LOG = [
  ['2026-11-28', 'Added the decision-list guide, approved/refused comparison, New Delhi/Dublin transfer guide, VFS reference guide, monthly report navigation, visible review bylines and correction links on report and date pages.'],
  ['2026-11-27', 'Published the 2026 decision-date archive and linked every quality-gated date page and dated report by month and office.'],
  ['2026-11-24', 'Added country-specific FAQ blocks to the six office pages and linked each office’s latest file to its official source.'],
  ['2026-11-12', 'Removed Sentry monitoring. Structured Pages logs, /api/health and the external uptime check are the supported monitoring path.'],
];

function methodologyPage(data) {
  const sourceRows = OFFICES.map((slug) => {
    const office = data.bySlug.get(slug);
    const href = httpUrl(office.source_url);
    const file = httpUrl(office.source_file);
    return `<tr><th scope="row"><a href="${office.route}">${esc(office.name)}</a></th><td>${href ? `<a href="${esc(href)}" rel="noopener">Official page</a>` : 'Official page not recorded'}</td><td>${esc(office.countries)}</td><td>${esc(longDate(office.report_date))}</td><td>${file ? `<a href="${esc(file)}" rel="noopener">Latest source file</a>` : '—'}</td></tr>`;
  }).join('\n');
  const revisionRows = REVISION_LOG.map(([date, change]) => `<tr><th scope="row"><time datetime="${date}">${esc(longDate(date))}</time></th><td>${esc(change)}</td></tr>`).join('\n');
  const body = `    <h1>Methodology and revision log</h1>
    <p class="page-meta">Independent and unofficial &bull; Source-linked &bull; Not immigration advice</p>
    <p class="page-lede">This page records how the tracker reads the six offices’ public files, what it refuses to infer, and the dated changes made to the public method and page structure. The underlying decision files remain the authority.</p>
    <p class="small-note author-line">By <a href="/about">Parth Soni</a> in Dublin. Independent and unofficial: not an Irish government or visa service page.</p>

    <section>
      <h2>Sources</h2>
      <p>Each office has one official page and, where available, one latest source file. The tracker records the report date the office publishes, not the date the tracker fetched it. A missing report is a gap, not zero decisions.</p>
      <div class="table-wrap" role="region" aria-label="Official sources used by the tracker" tabindex="0">
        <table class="office-table compare-table">
          <caption>Official source pages, coverage and latest report date</caption>
          <thead><tr><th scope="col">Office</th><th scope="col">Official page</th><th scope="col">Coverage</th><th scope="col">Latest report</th><th scope="col">Latest file</th></tr></thead>
          <tbody>${sourceRows}</tbody>
        </table>
      </div>
      <p class="small-note">The latest file link points at the office’s own document. For a retired New Delhi cumulative file, the report page links the live official page instead of a dead file URL.</p>
    </section>

    <section>
      <h2>Extraction and checks</h2>
      <ul class="study-list">
        <li><strong>Published rows only.</strong> The tracker imports application numbers and outcomes printed in an official file. It does not invent a row, estimate a missing decision or backfill a gap.</li>
        <li><strong>Checksums.</strong> Archived reports retain the checksum recorded when the tracker read the file. A checksum identifies the copy that was checked; it is not a signature from the office.</li>
        <li><strong>OCR.</strong> Some Ankara reports are scanned. OCR makes them searchable, but the official PDF remains the authority when a row is unclear.</li>
        <li><strong>Dates.</strong> New Delhi publishes a cumulative file; Abu Dhabi, Abuja and Ankara publish periods; Beijing and Dublin publish snapshots. Report date and decision date are kept distinct.</li>
        <li><strong>Missing values.</strong> A number not found in a file is not a refusal. It may be unpublished, in another office, or written differently.</li>
        <li><strong>Corrections.</strong> Detected file differences are published in the <a href="/corrections">correction ledger</a>. Reader reports are handled through <a href="/contact#report-error">contact and corrections</a> and never published with personal details.</li>
      </ul>
    </section>

    <section>
      <h2>Revision log</h2>
      <p>This log records changes to the public method, sources and page structure. It is editorial, not a substitute for the source files.</p>
      <div class="table-wrap" role="region" aria-label="Revision log" tabindex="0">
        <table class="office-table compare-table">
          <caption>Dated changes to the public method and pages</caption>
          <thead><tr><th scope="col">Date</th><th scope="col">Change</th></tr></thead>
          <tbody>${revisionRows}</tbody>
        </table>
      </div>
      <p class="page-nav"><a href="/about#method">About the project</a> &middot; <a href="/corrections">Correction ledger</a> &middot; <a href="/data">Open data</a> &middot; <a href="/how-to-read-irish-visa-decision-list">How to read the list</a> &middot; <a href="/">All pages</a></p>
    </section>`;
  const route = '/methodology';
  return shell({
    route,
    title: 'Methodology and Revision Log | Irish Visa Tracker',
    description: 'How the Irish Visa Decision Tracker reads official decision files, checks rows and records methodology changes in a dated revision log.',
    body,
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'Article',
      headline: 'Methodology and revision log',
      description: 'Sources, extraction checks, limits and dated revisions for the Irish Visa Decision Tracker.',
      url: `${SITE}${route}`,
      datePublished: '2026-11-28',
      dateModified: reviewedDate(route),
      inLanguage: 'en',
      author: { '@type': 'Person', name: 'Parth Soni', url: `${SITE}/about` },
      publisher: { '@type': 'Organization', name: 'Irish Visa Decision Tracker', url: `${SITE}/` },
      isPartOf: { '@id': `${SITE}/#website` },
    },
  });
}

function storedPeriodRows(periods) {
  const byOffice = new Map(periods.map((office) => [office.slug, office]));
  return OFFICES.map((slug) => byOffice.get(slug)).filter(Boolean).map((office) => {
    const meta = OFFICE_META[office.slug] || {};
    const dates = Object.keys(office.exact || {});
    const range = dates.length === 1
      ? longDate(dates[0])
      : dates.length > 1 ? `${longDate(dates[0])} to ${longDate(dates[dates.length - 1])}` : 'No dated rows';
    return `<tr><th scope="row"><a href="${esc(meta.route || `/${office.slug}-visa-decisions`)}">${esc(office.name)}</a></th><td class="num">${num(office.rows)}</td><td>${esc(range)}</td><td>${esc(office.dateBasisLabel)}</td></tr>`;
  }).join('\n');
}

function myPlacePage(periods) {
  const dataset = buildMyPlaceDataset(periods);
  const embedded = JSON.stringify(dataset).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  const options = periods.map((office) => `<option value="${esc(office.slug)}">${esc(office.name)}</option>`).join('');
  const first = periods[0] || { minDate: '', maxDate: '', name: '' };
  const body = `    <h1>My place: decisions recorded by office and period</h1>
    <p class="page-meta">Historic data from official published decision files &bull; Not a prediction or advice</p>
    <p class="page-lede">Choose a visa office and a date, then pick an exact day, the week containing that date, or the month containing that date. The result counts the decision records the stored official files place in that period.</p>

    <section id="lookup" aria-labelledby="lookup-title">
      <h2 id="lookup-title">Check an office and period</h2>
      <form id="my-place-form" class="mp-form">
        <div class="mp-field">
          <label for="mp-office">Visa office</label>
          <select id="mp-office" name="office" required>${options}</select>
        </div>
        <div class="mp-field">
          <label for="mp-date">Date to check</label>
          <input id="mp-date" name="date" type="date" required min="${esc(first.minDate)}" max="${esc(first.maxDate)}" value="${esc(first.maxDate)}">
          <p class="small-note" id="mp-date-hint">Dates stored for the selected office: <span id="mp-range">${esc(first.minDate)} to ${esc(first.maxDate)}</span>.</p>
        </div>
        <div class="mp-field">
          <label for="mp-window">Period window</label>
          <select id="mp-window" name="window">
            <option value="exact">Exact date</option>
            <option value="week">Week containing this date (Monday to Sunday)</option>
            <option value="month">Month containing this date</option>
          </select>
        </div>
        <button class="btn mp-submit" type="submit">Look up stored decisions</button>
      </form>
      <div id="my-place-result" class="mp-result" role="status" aria-live="polite" aria-atomic="true">
        <p>Choose an office and a date, then select <strong>Look up stored decisions</strong>.</p>
      </div>
      <noscript><p class="small-note">This lookup needs JavaScript. The coverage table below lists the stored dates for each office.</p></noscript>
    </section>

    <section>
      <h2>What the stored files cover</h2>
      <p>These are the rows held in the tracker's stored official decision files. A report date is the end of a reporting period or the capture date of a saved copy; it is not the date an application was submitted or necessarily the date an individual decision was made.</p>
      <div class="table-wrap" role="region" aria-label="Stored decision coverage by office" tabindex="0">
        <table class="office-table compare-table">
          <caption>Stored decision rows, date range and date basis by office</caption>
          <thead><tr><th scope="col">Office</th><th scope="col" class="num">Stored rows</th><th scope="col">Stored date range</th><th scope="col">What the stored date means</th></tr></thead>
          <tbody>
${storedPeriodRows(periods)}
          </tbody>
        </table>
      </div>
      <p class="small-note">A summary is shown only when a period has at least ${num(MIN_SAMPLE)} stored decision records. A smaller period says &ldquo;${esc(INSUFFICIENT_MESSAGE)}&rdquo;. Approved share is approved records divided by all stored records in the period, with its base printed. The counts are historic records, not an approval rate for future applications.</p>
    </section>

    <section>
      <h2>How to read this page</h2>
      <ul class="study-list">
        <li><strong>Historic only.</strong> This is stored official decision data, not a prediction, guarantee or immigration advice.</li>
        <li><strong>Report date is not application date.</strong> A row appears under the date the office reported or the saved copy was captured. It does not tell you when that person applied.</li>
        <li><strong>Snapshot and cumulative files.</strong> New Delhi, Beijing and Dublin publish cumulative or snapshot lists, so their rows describe a file rather than a month of decisions made.</li>
      </ul>
      <p class="page-nav"><a href="/decisions-by-office">Decisions by office and month</a> &middot; <a href="/monthly-report">Monthly report</a> &middot; <a href="/methodology">Methodology</a></p>
    </section>
    <script type="application/json" id="my-place-data">${embedded}</script>`;
  const route = '/my-place';
  return shell({
    route,
    title: 'Irish Visa Decisions by Office and Period | Tracker',
    description: 'Historic Irish visa decision counts by office and date, week or month from stored official files. No application dates are stored; not advice.',
    body,
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      name: 'My place: decisions recorded by office and period',
      description: 'Historic official decision counts by office and period. Application dates are not stored and the page is not a prediction.',
      url: `${SITE}${route}`,
      inLanguage: 'en',
      isPartOf: { '@id': `${SITE}/#website` },
    },
    extraScripts: '  <script src="/scripts/my-place.js" defer></script>\n',
  });
}

function appendSitemap(distDir, additions) {
  const file = path.join(distDir, 'sitemap.xml');
  if (!fs.existsSync(file)) return 0;
  let xml = fs.readFileSync(file, 'utf8');
  const pathOf = (loc) => {
    try { return new URL(loc).pathname.replace(/\/$/, '') || '/'; } catch { return String(loc || '').replace(/\/$/, '') || '/'; }
  };
  const present = new Set([...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => pathOf(match[1])));
  const blocks = additions
    .filter((item) => item && item.loc && !present.has(pathOf(item.loc)) && !isDatePage(pathOf(item.loc)))
    .map((item) => `  <url>\n    <loc>${esc(item.loc)}</loc>\n${item.lastmod ? `    <lastmod>${esc(item.lastmod)}</lastmod>\n` : ''}  </url>`);
  if (!blocks.length) return 0;
  xml = xml.replace('</urlset>', `${blocks.join('\n')}\n</urlset>`);
  fs.writeFileSync(file, xml);
  return blocks.length;
}

/**
 * Write the growth pages and the quality-gated date archive.
 * `writeSource` updates the checked-in copies instead of the build directory.
 * `only` is used by the one-off source refresh so it does not rewrite the
 * existing data-study/report pages.
 */
export function buildGrowthPages(options = {}) {
  const assetsRoot = path.resolve(options.assetsRootDir || ROOT);
  const distDir = path.resolve(options.outDir || path.join(ROOT, '.pages-dist'));
  const writeSource = Boolean(options.writeSource);
  const outDir = writeSource ? assetsRoot : distDir;
  const only = options.only ? new Set(options.only) : null;
  const data = loadGrowthData(assetsRoot);
  const periods = loadDecisionPeriods(assetsRoot);
  const archives = buildDateArchives(data);
  const pages = {
    'check.html': checkPage(data),
    'my-place.html': myPlacePage(periods),
    'decisions.html': decisionsIndexPage(data, archives),
    'irish-visa-decision-dates-2026.html': irishVisaDecisionDates2026Page(data, archives),
    'how-to-read-irish-visa-decision-list.html': howToReadPage(data),
    ...Object.fromEntries(COUNTRY_PAGES.map((config) => [config.file, countryDecisionPage(config, data)])),
    'south-africa-visa-decisions.html': southAfricaPage(),
    'approval-list.html': approvalListPage(data),
    'ireland-visa-decision-check.html': irelandVisaDecisionCheckPage(data),
    'ireland-visa-decision-list.html': irelandVisaDecisionListPage(data),
    'ireland-visa-tracking-india.html': irelandVisaTrackingIndiaPage(data),
    'approved-or-refused.html': approvedOrRefusedPage(data),
    'methodology.html': methodologyPage(data),
  };
  // These retired routes are not standalone pages. Their bodies are merged
  // into a surviving surface; keep the generated copies under content/ so a
  // data refresh updates them without recreating a deployable HTML route.
  const fragments = {
    'after-approval.html': afterApprovalPage(data),
    'after-refusal.html': afterRefusalPage(data),
    'new-delhi-or-dublin.html': newDelhiOrDublinPage(data),
    'vfs-reference-vs-application-number.html': vfsReferencePage(),
    'missing-decision.html': missingDecisionPage(data),
    'find-my-office.html': findMyOfficePage(data),
    'bulk-tools.html': bulkToolsPage(data),
    'visa-tracking.html': visaTrackingPage(data),
  };
  const shouldWrite = (file) => !only || only.has(file) || only.has('all');
  for (const [file, html] of Object.entries(pages)) {
    if (!shouldWrite(file)) continue;
    fs.mkdirSync(path.dirname(path.join(outDir, file)), { recursive: true });
    fs.writeFileSync(path.join(outDir, file), html);
  }
  if (writeSource) {
    for (const [file, html] of Object.entries(fragments)) {
      if (!shouldWrite(file)) continue;
      const fragmentFile = path.join(assetsRoot, 'content', 'merged', file);
      fs.mkdirSync(path.dirname(fragmentFile), { recursive: true });
      fs.writeFileSync(fragmentFile, `${fragmentBody(html)}\n`);
    }
  }

  let datePages = 0;
  if (!only || only.has('decisions') || only.has('all')) {
    for (const archive of archives) {
      const file = path.join(outDir, 'decisions', `${archive.date}.html`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, dateArchivePage(data, archive, archives));
      datePages += 1;
    }
  }

  let sitemapAdded = 0;
  if (!writeSource) {
    const additions = [
      ...Object.keys(pages).map((file) => ({
        loc: `${SITE}/${file.replace(/\.html$/, '')}`,
        lastmod: EDITORIAL_DATE,
      })),
    ];
    sitemapAdded = appendSitemap(distDir, additions);
  }

  return {
    outDir,
    pages: Object.keys(pages).filter(shouldWrite),
    fragments,
    datePages,
    archives: archives.length,
    sitemapAdded,
    asOf: data.asOf,
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  const write = args.includes('--write');
  const onlyIndex = args.indexOf('--only');
  const only = onlyIndex >= 0 && args[onlyIndex + 1]
    ? args[onlyIndex + 1].split(',').map((value) => value.trim()).filter(Boolean)
    : null;
  const result = buildGrowthPages({ writeSource: write, only });
  console.log(`Growth pages ${write ? 'written' : 'built'}: ${result.pages.length} page(s), ${result.datePages} date page(s), ${result.archives} eligible date(s)` +
    (result.sitemapAdded ? `, ${result.sitemapAdded} sitemap entries` : '') + '.');
}
