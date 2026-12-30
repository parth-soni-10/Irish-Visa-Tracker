import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PAGES, splice } from './site-chrome.mjs';
import { SITE_ORIGIN } from './site-config.mjs';
import { loadFreshness, SNAPSHOT_OFFICES } from '../data/freshness.mjs';
import '../../scripts/freshness.js';
import { longDate } from '../../shared/dates.js';
import { OFFICE_SERIES_KIND } from './office-analysis.mjs';
import { reportSource } from './report-sources.mjs';
import { distinctReports } from './report-entries.mjs';
import { OFFICE_BY_SLUG, OFFICE_SLUGS, WEEKLY_OFFICE_SLUGS } from '../../shared/offices.js';


export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const SITE = SITE_ORIGIN;
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const OFFICE_ORDER = OFFICE_SLUGS;

const OFFICE_SCHEDULE_META = {
  'new-delhi': {
    cadence: 'Tuesdays and Thursdays, usually by about 11:00 IST',
    next: 'weekday',
    basis: 'Cumulative official file',
  },
  beijing: {
    cadence: 'Irregular snapshots; no fixed publication schedule',
    next: null,
    basis: 'Cumulative snapshot',
  },
  'abu-dhabi': {
    cadence: 'Weekly report, usually with a Friday period end',
    next: 7,
    basis: 'Weekly report',
  },
  abuja: {
    cadence: 'Weekly report; publication dates vary',
    next: 7,
    basis: 'Weekly report',
  },
  ankara: {
    cadence: 'Weekly report, usually with a Sunday period end',
    next: 7,
    basis: 'Weekly report (OCR-extracted)',
  },
  dublin: {
    cadence: 'Every Tuesday',
    next: 'tuesday',
    basis: 'Decision snapshot',
  },
};

export const OFFICE_META = Object.fromEntries(OFFICE_SLUGS.map((slug) => {
  const shared = OFFICE_BY_SLUG[slug];
  return [slug, {
    short: shared.name,
    route: shared.route,
    ...OFFICE_SCHEDULE_META[slug],
  }];
}));

export const CONTENT_PAGES = [
  {
    file: 'data.html',
    route: '/data',
    title: 'Irish Visa Open Data | Irish Visa Tracker',
    description: 'Download the public JSON and CSV files behind the Irish Visa Decision Tracker, with coverage, definitions, update cadence and citation details.',
  },
  {
    file: 'data-study.html',
    route: '/data-study',
    title: 'Irish visa approval rates: 68,195 decisions, 21 Dec 2026',
    description: 'Approval rates for six Irish visa offices: 68,195 decisions in the latest cumulative and snapshot files, dated 13 to 21 December 2026. Not a prediction.',
  },
  {
    file: 'when-are-visa-decisions-published.html',
    route: '/when-are-visa-decisions-published',
    title: 'When Are Irish Visa Decisions Published? | Tracker',
    description: 'Expected publication windows for the six Irish visa offices, recent tracker observations, public-holiday closures and calendar subscriptions.',
  },
  {
    file: 'forecast-scoreboard.html',
    route: '/forecast-scoreboard',
    title: 'Irish visa publication forecast scoreboard | Tracker',
    description: 'Written forecasts for the next Irish visa decision list by office, compared with real past lists for date and count accuracy.',
  },
  {
    file: 'irish-visa-decisions-today.html',
    route: '/irish-visa-decisions-today',
    // The homepage owns "Ireland Visa Decisions Today"; this page is the change
    // edition, and its snippet must say so in every place it is described.
    title: 'Irish Visa Decisions — Newest File and What Changed',
    description: "The newest official file from each of Ireland's six visa offices, what changed against the previous report, and when each was last checked.",
  },
  {
    file: 'press.html',
    route: '/press',
    title: 'Press & citation kit | Irish Visa Decision Tracker',
    description: 'Key statistics, methodology, reusable charts, licence terms and a citation snippet for the Irish Visa Decision Tracker.',
    retired: true,
  },
  {
    file: 'embed.html',
    route: '/embed',
    title: 'Embeddable Irish Visa Data Badge | Tracker',
    description: 'A small, static SVG badge showing the latest official file date and decision count for each Irish visa office.',
  },
  {
    file: 'reports.html',
    route: '/reports',
    title: 'Ireland Visa Decision Reports — Official Archive',
    description: 'Every official Ireland visa decision report and snapshot check in the tracker archive, with counts, approval rates, checksums and source links.',
  },
  {
    file: 'missing-decision.html',
    route: '/missing-decision',
    title: 'My Irish visa number is missing or changed office',
    description: 'What to check when an Irish visa application number is not in the published decisions: number format, publication lag, office transfers and corrections.',
  },
  {
    file: 'find-my-office.html',
    route: '/find-my-office',
    title: 'Find my Irish visa office | Tracker',
    description: 'Use country, visa category and application date to identify the Irish visa office that likely handles a file, with links to the official processing and decisions pages.',
  },
  {
    file: 'bulk-tools.html',
    route: '/bulk-tools',
    title: 'Bulk application check for agents and advisers | Tracker',
    description: 'Check up to 100 Irish visa application numbers against the published decision files in one browser session, then export a dated CSV. Nothing is uploaded.',
  },
  {
    file: 'decisions.html',
    route: '/decisions',
    title: 'Irish visa decisions by date | Tracker',
    description: 'Quality-gated date archive of published Irish visa decisions across the six offices, with office counts, source reports and unique publication context.',
  },
];

export const CSV_HEADER = '<!DOCTYPE html>';

export function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

export function loadInsightData(assetsRoot = ROOT) {
  const dataDir = path.join(assetsRoot, 'data');
  const manifest = readJson(path.join(dataDir, 'data_manifest.json'), { offices: [] });
  const reports = readJson(path.join(dataDir, 'reports', 'index.json'), { offices: {} });
  const meta = readJson(path.join(dataDir, 'visa_meta.json'), {});
  const officeFiles = {};
  for (const slug of OFFICE_ORDER) {
    officeFiles[slug] = readJson(path.join(dataDir, `embassy-${slug}.json`), null);
  }

  const offices = OFFICE_ORDER.map((slug) => {
    const record = (Array.isArray(manifest.offices) ? manifest.offices : []).find((office) => office.slug === slug) || {};
    const metaForOffice = OFFICE_META[slug];
    return {
      ...metaForOffice,
      ...record,
      slug,
      name: record.name || metaForOffice.short,
      route: metaForOffice.route,
      cadence: metaForOffice.cadence,
      next: metaForOffice.next,
      basis: metaForOffice.basis,
    };
  });
  const bySlug = new Map(offices.map((office) => [office.slug, office]));

  return {
    manifest,
    reports,
    meta,
    // One canonical per-office freshness record, written by the build before
    // the insight pages are rendered.
    freshness: loadFreshness(assetsRoot),
    officeFiles,
    offices,
    bySlug,
  };
}

/** A compact six-office freshness line for pages whose scope is all offices,
 *  not just New Delhi. It uses the same publication and check ranges the
 *  citation kit shows rather than leading with one office. */
export function canonicalFreshnessAttention(data) {
  const offices = (data.freshness && data.freshness.offices) || [];
  const attention = offices.filter((office) => office.attention).map((office) => office.name);
  return attention.length
    ? ` · ${attention.length} office${attention.length === 1 ? '' : 's'} ${attention.length === 1 ? 'needs' : 'need'} attention: ${attention.join(', ')}`
    : '';
}

export function canonicalFreshness(data) {
  const offices = (data.freshness && data.freshness.offices) || [];
  if (!offices.length) return '';
  const reports = offices
    .map((office) => String(office.report_date || '').slice(0, 10))
    .filter(Boolean)
    .sort();
  const checks = offices
    .map((office) => String(office.last_success_at || office.checked_at || '').slice(0, 10))
    .filter(Boolean)
    .sort();
  if (!reports.length) return '';
  const firstReport = longDate(reports[0]);
  const lastReport = longDate(reports[reports.length - 1]);
  const publication = firstReport === lastReport
    ? `latest publications dated ${firstReport}`
    : `latest publications dated ${firstReport} to ${lastReport}`;
  const firstCheck = longDate(checks[0]);
  const lastCheck = longDate(checks[checks.length - 1]);
  const checkCopy = !checks.length
    ? ''
    : firstCheck === lastCheck
      ? `offices last successfully checked ${firstCheck}`
      : `offices last successfully checked ${firstCheck} to ${lastCheck}`;
  const newDelhi = data.freshness.bySlug && data.freshness.bySlug['new-delhi'];
  const through = newDelhi && longDate(newDelhi.official_data_through);
  const observed = newDelhi && longDate(newDelhi.observed_data_through);
  const observation = observed && newDelhi.observed_data_through > newDelhi.official_data_through
    ? ` · tracker observed through ${observed} (not in the official file)`
    : '';
  return `six offices — ${publication}` + (checkCopy ? ` · ${checkCopy}` : '') +
    (through ? ` · New Delhi official decisions through ${through}` : '') + observation +
    canonicalFreshnessAttention(data);
}

/** The same line with the attention clause in its own element, so the client
 *  can move an office in or out at the day change without a rebuild. */
export function canonicalFreshnessHTML(data, { current = false } = {}) {
  const offices = (data.freshness && data.freshness.offices) || [];
  if (!offices.length) return '';
  const full = canonicalFreshness(data);
  const stored = canonicalFreshnessAttention(data);
  let attention = stored;
  if (current && globalThis.IVFreshness && typeof globalThis.IVFreshness.compute === 'function') {
    const now = new Date();
    const views = offices.map((office) => globalThis.IVFreshness.compute(office, now));
    attention = globalThis.IVFreshness.attentionCopy(views, now);
  }
  const base = stored ? full.slice(0, -stored.length) : full;
  return `${esc(base)}<span data-freshness-attention>${esc(attention)}</span>`;
}

/** Citation date copy. The newest office publication is not a shared
 *  decisions-through date, and the offices are not all checked on the same
 *  day, so cite the publication range and the range of last successful
 *  office checks instead of a single "data checked" date. */
export function publicationDateCopy(data) {
  const dates = data.offices
    .map((office) => String(office.report_date || '').slice(0, 10))
    .filter(Boolean)
    .sort();
  const first = dates[0];
  const last = dates[dates.length - 1];
  const checks = ((data.freshness && data.freshness.offices) || [])
    .map((office) => String(office.checked_at || '').slice(0, 10))
    .filter(Boolean)
    .sort();
  const firstCheck = checks[0] || '';
  const lastCheck = checks[checks.length - 1] ||
    String((data.freshness && data.freshness.as_of) || last || '').slice(0, 10);
  if (!last) return lastCheck ? `data checked ${longDate(lastCheck)}` : 'data date not recorded';
  const publications = first && first !== last
    ? `latest office publications dated ${longDate(first)} to ${longDate(last)}`
    : `latest office publication dated ${longDate(last)}`;
  if (!lastCheck) return publications;
  if (firstCheck && firstCheck !== lastCheck) {
    return `${publications}; offices last successfully checked ${longDate(firstCheck)} to ${longDate(lastCheck)}`;
  }
  return `${publications}; data checked ${longDate(lastCheck)}`;
}

export function officeEntries(data, slug) {
  const entries = data.reports && data.reports.offices && data.reports.offices[slug];
  return Array.isArray(entries) ? entries : [];
}

export { distinctReports };

/** Newest-first reports paired with the prior distinct report. */
export function reportHistory(entries) {
  const newest = distinctReports(entries);
  const oldest = [...newest].reverse();
  const prior = new Map();
  oldest.forEach((entry, index) => prior.set(entry, oldest[index - 1] || null));
  return newest.map((entry, index) => ({
    entry,
    prior: prior.get(entry) || null,
    next: newest[index - 1] || null,
  }));
}

export function latestStats(data) {
  const offices = data.offices.filter((office) => Number(office.decisions) > 0);
  const decisions = offices.reduce((sum, office) => sum + (Number(office.decisions) || 0), 0);
  const approved = offices.reduce((sum, office) => sum + (Number(office.approved) || 0), 0);
  const refused = offices.reduce((sum, office) => sum + (Number(office.refused) || 0), 0);
  // A weekly report covers one period; a cumulative file or snapshot holds every
  // decision to date. The two are not the same measure, so the press and study
  // figures are grouped by that basis instead of being summed into one total.
  const byBasis = (list) => {
    const listDecisions = list.reduce((sum, office) => sum + (Number(office.decisions) || 0), 0);
    const listApproved = list.reduce((sum, office) => sum + (Number(office.approved) || 0), 0);
    const listRefused = list.reduce((sum, office) => sum + (Number(office.refused) || 0), 0);
    return {
      offices: list,
      decisions: listDecisions,
      approved: listApproved,
      refused: listRefused,
      rate: listDecisions ? (listApproved / listDecisions) * 100 : 0,
    };
  };
  const period = byBasis(offices.filter((office) => (OFFICE_SERIES_KIND[office.slug] || 'weekly') === 'weekly'));
  const series = byBasis(offices.filter((office) => (OFFICE_SERIES_KIND[office.slug] || 'weekly') !== 'weekly'));
  const archive = offices.reduce((sum, office) => sum + (Number(office.archive_decisions) || Number(office.decisions) || 0), 0);
  const dates = offices.map((office) => String(office.report_date || '').slice(0, 10)).filter(Boolean).sort();
  return {
    offices,
    decisions,
    approved,
    refused,
    archive,
    rate: decisions ? (approved / decisions) * 100 : 0,
    period,
    series,
    latestDate: dates[dates.length - 1] || '',
    earliestDate: dates[0] || '',
  };
}

/** Monthly publication volume from dated report rows plus New Delhi file growth. */
export function monthlyVolume(data) {
  const months = new Map();
  const bump = (month, slug, count) => {
    if (!/^\d{4}-\d{2}$/.test(month) || !count) return;
    if (!months.has(month)) months.set(month, { month, byOffice: {}, total: 0 });
    const bucket = months.get(month);
    bucket.byOffice[slug] = (bucket.byOffice[slug] || 0) + count;
    bucket.total += count;
  };

  for (const slug of WEEKLY_OFFICE_SLUGS) {
    const file = data.officeFiles[slug];
    for (const row of (file && Array.isArray(file.decisions) ? file.decisions : [])) {
      bump(String(row && row.date || '').slice(0, 7), slug, 1);
    }
  }

  // New Delhi publishes a cumulative file, so the honest dated measure is how
  // much the file grew between two archived file dates, not the scrape rows.
  const oldest = distinctReports(officeEntries(data, 'new-delhi')).reverse();
  let previous = null;
  for (const entry of oldest) {
    if (previous) {
      const delta = Number(entry.decisions) - Number(previous.decisions);
      if (delta > 0) bump(String(entry.report_date).slice(0, 7), 'new-delhi', delta);
    }
    previous = entry;
  }

  return [...months.values()]
    .sort((a, b) => a.month.localeCompare(b.month))
    .map((bucket) => ({
      ...bucket,
      label: `${MONTHS[Number(bucket.month.slice(5, 7)) - 1]} ${bucket.month.slice(0, 4)}`,
    }));
}

export function newDelhiFileGrowth(data) {
  const office = (data.offices || []).find((item) => item.slug === 'new-delhi') || { slug: 'new-delhi' };
  const oldest = distinctReports(officeEntries(data, 'new-delhi')).reverse();
  return oldest.map((entry, index) => {
    const prior = oldest[index - 1] || null;
    const decisions = Number(entry.decisions) || 0;
    const source = reportSource(entry, office);
    return {
      report_date: String(entry.report_date).slice(0, 10),
      decisions,
      approved: Number(entry.approved) || 0,
      refused: Number(entry.refused) || 0,
      rate: decisions ? ((Number(entry.approved) || 0) / decisions) * 100 : 0,
      added: prior ? decisions - (Number(prior.decisions) || 0) : null,
      prior_date: prior ? String(prior.report_date).slice(0, 10) : '',
      source_file: source.href,
      checksum: entry.checksum || '',
    };
  });
}

export function reportArchiveStats(data) {
  const histories = OFFICE_ORDER.flatMap((slug) => reportHistory(officeEntries(data, slug))
    .map(({ entry }) => ({ slug, entry })));
  const dates = histories.map(({ entry }) => String(entry.report_date).slice(0, 10)).sort();
  const dated = histories.filter(({ slug }) => !SNAPSHOT_OFFICES.has(slug));
  const datedDates = dated.map(({ entry }) => String(entry.report_date).slice(0, 10)).sort();
  const snapshots = histories.filter(({ slug }) => SNAPSHOT_OFFICES.has(slug));
  const snapshotDates = snapshots.map(({ entry }) => String(entry.report_date).slice(0, 10)).sort();
  return {
    rows: histories,
    count: histories.length,
    earliest: dates[0] || '',
    latest: dates[dates.length - 1] || '',
    datedCount: dated.length,
    datedEarliest: datedDates[0] || '',
    datedLatest: datedDates[datedDates.length - 1] || '',
    snapshotCount: snapshots.length,
    snapshotLatest: snapshotDates[snapshotDates.length - 1] || '',
  };
}

export const pct = (part, total) => (total ? `${((part / total) * 100).toFixed(1)}%` : '0.0%');
export const num = (value) => (Number(value) || 0).toLocaleString('en-IE');

export function shortDate(iso) {
  const [year, month, day] = String(iso || '').slice(0, 10).split('-');
  const name = MONTHS[Number(month) - 1];
  return year && name && day ? `${Number(day)} ${name.slice(0, 3)} ${year}` : '';
}

export function weekdayDate(iso) {
  const date = new Date(`${String(iso).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return '';
  return `${WEEKDAYS[date.getUTCDay()]} ${longDate(iso)}`;
}

export const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
export const esc = (value) => String(value == null ? '' : value).replace(/[&<>"]/g, (char) => HTML_ESCAPES[char]);

export function csvCell(value) {
  const raw = String(value == null ? '' : value);
  return /[",\n]/.test(raw) ? `"${raw.replace(/"/g, '""')}"` : raw;
}

export function csv(rows) {
  return `${rows.map((row) => row.map(csvCell).join(',')).join('\n')}\n`;
}

export function shell({ route, title, description, body, jsonLd, markdown, robots, scripts = '' }) {
  const page = PAGES.find((candidate) => candidate.route === route)
    || { route, current: route.startsWith('/reports') ? '/reports' : null, skip: 'content' };
  const ld = jsonLd
    ? `  <script type="application/ld+json">\n${JSON.stringify(jsonLd, null, 2)}\n  </script>\n`
    : '';
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(description)}">
  <link rel="canonical" href="${SITE}${route}">
${robots ? `  <meta name="robots" content="${esc(robots)}">\n` : ''}${markdown ? `  <link rel="alternate" type="text/markdown" href="${markdown}">\n` : ''}  <link rel="manifest" href="/manifest.json">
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
${ld}</head>
<body>
  <!-- site-chrome:start -->
  <!-- site-chrome:end -->
  <main id="main-content" tabindex="-1" class="page">
${body}
  </main>
  <!-- site-footer:start -->
  <!-- site-footer:end -->
  <script src="/scripts/time-mode.js" defer></script>
  <script src="/site-chrome.js" defer></script>
${scripts ? `${scripts}\n` : ''}</body>
</html>
`;
  return splice(html, page);
}

export function svgBarChart({ id, title, rows, barFill = '#059669', valueWidth = 70 }) {
  const rowHeight = 32;
  const top = 34;
  const height = top + rows.length * rowHeight + 8;
  const barX = 160;
  const barWidth = 430;
  const max = Math.max(1, ...rows.map((row) => Number(row.value) || 0));
  const bars = rows.map((row, index) => {
    const y = top + index * rowHeight;
    const width = Math.max(0, Math.round((Math.max(0, Number(row.value) || 0) / max) * barWidth));
    return `<g>
      <text x="0" y="${y + 11}" font-family="Inter, Segoe UI, Helvetica, Arial, sans-serif" font-size="13" fill="#4b5563">${esc(row.label)}</text>
      <rect x="${barX}" y="${y}" width="${barWidth}" height="14" rx="7" fill="#f1f5f9"/>
      <rect x="${barX}" y="${y}" width="${width}" height="14" rx="7" fill="${barFill}"/>
      <text x="${barX + barWidth + 14}" y="${y + 11}" font-family="Inter, Segoe UI, Helvetica, Arial, sans-serif" font-size="13" font-weight="600" fill="#111827">${esc(row.display)}</text>
    </g>`;
  }).join('\n');
  return `<svg class="study-chart" viewBox="0 0 ${barX + barWidth + valueWidth} ${height}" role="img" aria-labelledby="${id}-title">
  <title id="${id}-title">${esc(title)}</title>
${bars}
</svg>`;
}

// The page uses a semantic meter list rather than the SVG: the labels stay
// readable at 320px without shipping a second chart, and the SVG files remain
// the downloadable assets. Bar lengths are relative to the largest value, as
// in the SVG.
export function barList({ title, rows, neutral = false }) {
  const max = Math.max(1, ...rows.map((row) => Number(row.value) || 0));
  const items = rows.map((row) => `        <li class="study-bar"><span class="study-bar-label">${esc(row.label)}</span><meter min="0" max="${max}" value="${Math.max(0, Number(row.value) || 0)}" aria-hidden="true"></meter><span class="study-bar-value">${esc(row.display)}</span></li>`).join('\n');
  return `<ul class="study-bars${neutral ? ' study-bars--neutral' : ''}" aria-label="${esc(title)}">
${items}
      </ul>`;
}

// The share is measured over published rows, so it carries sampling error.
// A Wilson score interval is honest about that without pretending the file is
// a random sample of applicants; the page says so next to the table.
export function wilsonInterval(part, total) {
  const n = Number(total) || 0;
  const x = Number(part) || 0;
  if (!n) return 'not available';
  const p = Math.min(1, Math.max(0, x / n));
  const z = 1.959963984540054;
  const denominator = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / denominator;
  const margin = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denominator;
  const fmt = (value) => `${(Math.max(0, Math.min(1, value)) * 100).toFixed(1)}%`;
  return `${fmt(centre - margin)}-${fmt(centre + margin)}`;
}

export function approvalRows(data) {  return data.offices
    .filter((office) => Number(office.decisions) > 0)
    .map((office) => {
      const decisions = Number(office.decisions) || 0;
      const approved = Number(office.approved) || 0;
      return { label: office.name, value: decisions ? +((approved / decisions) * 100).toFixed(1) : 0, display: pct(approved, decisions) };
    });
}

export function approvalChart(data) {
  return svgBarChart({ id: 'approval-chart', title: 'Approval rate by office in the latest published file', rows: approvalRows(data) });
}

export function approvalBars(data) {
  return barList({ title: 'Approval rate by office in the latest published file', rows: approvalRows(data) });
}

export function volumeRows(monthly) {
  return monthly.map((bucket) => ({ label: bucket.label, value: bucket.total, display: num(bucket.total) }));
}

export function volumeChart(monthly) {
  return svgBarChart({ id: 'volume-chart', title: 'Dated decisions published by month', rows: volumeRows(monthly), barFill: '#6b7280', valueWidth: 62 });
}

export function volumeBars(monthly) {
  return barList({ title: 'Dated decisions published by month', rows: volumeRows(monthly), neutral: true });
}

export function firstMonthLabel(monthly, slug) {
  const bucket = monthly.find((item) => item.byOffice[slug]);
  return bucket ? bucket.label : '';
}

