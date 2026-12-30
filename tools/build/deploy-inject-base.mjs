import fs from 'fs';
import path from 'path';
import { distinctReports } from './report-entries.mjs';
import { loadFreshness, longDate, checkedStamp, timeHTML, SNAPSHOT_OFFICES, officeTopFreshness, homeTopFreshness, homeTopFreshnessDate } from '../data/freshness.mjs';
import { compactDate } from './office-seo.mjs';
import { fitDescription, fitTitle } from './serp-fit.mjs';
import { reportSource } from './report-sources.mjs';
import { assetsRootDir, distDir } from './deploy-config.mjs';

export const REPORT_HISTORY_LIMIT = 8;
export const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
export const escapeHtml = (value) => String(value).replace(/[&<>"]/g, (char) => HTML_ESCAPES[char]);
export const officeUpdateLabel = (name) => `Get updates: ${name} publication updates on Telegram`;

export function replaceMetaContent(html, attribute, value) {
  const pattern = new RegExp(`(<meta ${attribute} content=")[^"]*(")`, 'i');
  return html.replace(pattern, (match, open, close) => open + escapeHtml(value) + close);
}

export function httpUrl(value) {
  const raw = String(value || '').trim();
  if (!/^https?:\/\//i.test(raw)) return '';
  try {
    return new URL(raw).href;
  } catch {
    return '';
  }
}

export function loadReportArchive(assetsRoot) {
  const file = path.resolve(assetsRoot, 'data', 'reports', 'index.json');
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    console.warn('Warning: data/reports/index.json is not valid JSON; keeping office report-history fallbacks');
    return null;
  }
}

export function summarizeOfficeDecisions(rows) {
  const byDate = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const date = String(row && row.date || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    if (!byDate.has(date)) byDate.set(date, { total: 0, approved: 0, refused: 0 });
    const bucket = byDate.get(date);
    bucket.total += 1;
    if (/^approved/i.test(String(row.decision || ''))) bucket.approved += 1;
    else bucket.refused += 1;
  }
  return byDate;
}

export function loadOfficeDecisionSummary(assetsRoot, slug) {
  const file = path.resolve(assetsRoot, 'data', `embassy-${slug}.json`);
  if (!fs.existsSync(file)) return new Map();
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return summarizeOfficeDecisions(parsed && parsed.decisions);
  } catch {
    console.warn(`Warning: data/embassy-${slug}.json is not valid JSON; using archive counts without row outcomes`);
    return new Map();
  }
}

/**
 * Rows for the office page's report-history table, newest first.
 *
 * The report index supplies report-specific outcomes where they were recorded.
 * The manifest's archive_reports supplies every archived report date, including
 * older reports whose outcomes are absent from the report index. For those
 * dates, approved/refused counts come from the office's own decision file,
 * grouped by report-period date. A date links to a report permalink only when
 * that permalink exists in the report index. Consecutive entries with the same
 * counts and source are one unchanged snapshot checked again (Dublin's list)
 * and are collapsed into one row.
 */
export function buildReportHistory(office, reports, decisionSummary = new Map()) {
  const entries = distinctReports(
    reports && reports.offices && Array.isArray(reports.offices[office.slug])
      ? reports.offices[office.slug]
      : [],
  );
  const indexed = new Map();
  for (const entry of entries) {
    if (!entry || !/^\d{4}-\d{2}-\d{2}/.test(String(entry.report_date || ''))) continue;
    indexed.set(String(entry.report_date).slice(0, 10), entry);
  }

  const archived = new Map();
  for (const report of Array.isArray(office.archive_reports) ? office.archive_reports : []) {
    if (!report || !/^\d{4}-\d{2}-\d{2}/.test(String(report.report_date || ''))) continue;
    const date = String(report.report_date).slice(0, 10);
    if (!archived.has(date)) archived.set(date, report);
  }

  const dates = [...new Set([...indexed.keys(), ...archived.keys()])]
    .sort((a, b) => b.localeCompare(a));
  const rows = [];
  let previous = '';
  for (const date of dates) {
    const report = indexed.get(date);
    const archiveReport = archived.get(date);
    const summary = decisionSummary.get(date);
    const decisions = Math.max(0,
      Number(report && report.decisions) ||
      Number(archiveReport && archiveReport.decisions) ||
      Number(summary && summary.total) || 0);

    let approved = report ? Number(report.approved) : NaN;
    let refused = report ? Number(report.refused) : NaN;
    let hasOutcomes = Boolean(report) && Number.isFinite(approved) && Number.isFinite(refused) &&
      (approved + refused > 0 || decisions === 0);
    if (!hasOutcomes && summary) {
      approved = Math.max(0, Number(summary.approved) || 0);
      refused = Math.max(0, Number(summary.refused) || 0);
      hasOutcomes = true;
    }
    if (!Number.isFinite(approved)) approved = 0;
    if (!Number.isFinite(refused)) refused = 0;

    const sourceEntry = report && (report.source_file || report.source_url)
      ? report
      : archiveReport && (archiveReport.source_file || archiveReport.source_url)
        ? archiveReport
        : { source_file: office.source_file, report_date: office.report_date };
    const sourceFile = reportSource(sourceEntry, office).href;
    const row = {
      reportDate: date,
      decisions,
      approved: Math.max(0, approved),
      refused: Math.max(0, refused),
      sourceFile,
      hasReportPage: Boolean(report),
      hasOutcomes,
    };
    const key = [
      row.decisions, row.approved, row.refused, row.sourceFile, row.hasReportPage, row.hasOutcomes,
    ].join('|');
    if (key === previous) continue;
    previous = key;
    rows.push(row);
    if (rows.length >= REPORT_HISTORY_LIMIT) break;
  }

  // An office missing from both public archives still gets its latest manifest report.
  if (!rows.length && /^\d{4}-\d{2}-\d{2}/.test(String(office.report_date || ''))) {
    const reportDate = String(office.report_date).slice(0, 10);
    rows.push({
      reportDate,
      decisions: Math.max(0, Number(office.decisions) || 0),
      approved: Math.max(0, Number(office.approved) || 0),
      refused: Math.max(0, Number(office.refused) || 0),
      sourceFile: reportSource({ source_file: office.source_file, report_date: office.report_date }, office).href,
      hasReportPage: indexed.has(reportDate),
      hasOutcomes: Number.isFinite(Number(office.approved)) && Number.isFinite(Number(office.refused)),
    });
  }

  const html = !rows.length
    ? '<tr><td colspan="6">No dated reports are recorded yet.</td></tr>'
    : rows.map((row) => {
    const rate = row.hasOutcomes && row.decisions
      ? `${((row.approved / row.decisions) * 100).toFixed(1)}%`
      : '—';
    const href = httpUrl(row.sourceFile) || httpUrl(office.source_url);
    const source = href
      ? `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${row.sourceFile === office.source_url ? 'Official page' : 'Official source'}</a>`
      : '—';
    const dateCell = row.hasReportPage
      ? `<a href="/reports/${office.slug}/${row.reportDate}"><time datetime="${row.reportDate}">${escapeHtml(longDate(row.reportDate))}</time></a>`
      : `<time datetime="${row.reportDate}">${escapeHtml(longDate(row.reportDate))}</time>`;
    return `<tr><td>${dateCell}</td>` +
      `<td>${row.decisions.toLocaleString('en-IE')}</td>` +
      `<td>${row.approved.toLocaleString('en-IE')}</td>` +
      `<td>${row.refused.toLocaleString('en-IE')}</td>` +
      `<td>${rate}</td>` +
      `<td>${source}</td></tr>`;
  }).join('\n            ');
  return { rows, html };
}

export function isWeekday(date) {
  const value = new Date(`${date}T00:00:00Z`);
  return value.getUTCDay() !== 0 && value.getUTCDay() !== 6;
}

export function addDays(date, days) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export function reportDateLinks(rows) {
  const links = rows
    .filter((row) => row.decisions >= 10 && isWeekday(row.reportDate))
    .slice(0, 8)
    .map((row) => `<a href="/decisions/${row.reportDate}">${escapeHtml(longDate(row.reportDate))}</a>`);
  return `${links.length ? `${links.join(' · ')} · ` : ''}<a href="/decisions">All dates in the archive</a>`;
}

export function nextExpectedDate(office, latestDate) {
  if (!latestDate || SNAPSHOT_OFFICES.has(office.slug)) return '';
  const today = new Date().toISOString().slice(0, 10);
  if (office.slug === 'new-delhi') {
    let date = addDays(latestDate > today ? latestDate : today, 1);
    while (!isWeekday(date)) date = addDays(date, 1);
    return date;
  }
  let date = addDays(latestDate, 7);
  while (date < today) date = addDays(date, 7);
  return date;
}

export function share(approved, total) {
  return total ? `${((approved / total) * 100).toFixed(1)}%` : '0.0%';
}

export function whatChangedHtml(office, reports) {
  const entries = distinctReports(
    (reports && reports.offices && reports.offices[office.slug]) || [],
  );
  const latest = entries[0] || {};
  const latestDate = String(latest.report_date || office.report_date || '').slice(0, 10);
  const latestDecisions = Math.max(0, Number(latest.decisions ?? office.decisions) || 0);
  const latestApproved = Math.max(0, Number(latest.approved ?? office.approved) || 0);
  const previous = entries.find((entry) => String(entry.report_date).slice(0, 10) !== latestDate) || null;
  const prevDate = previous ? String(previous.report_date).slice(0, 10) : '';
  const prevDecisions = previous ? Math.max(0, Number(previous.decisions) || 0) : 0;
  const prevApproved = previous ? Math.max(0, Number(previous.approved) || 0) : 0;
  const latestShare = share(latestApproved, latestDecisions);
  const prevShare = share(prevApproved, prevDecisions);
  const shareText = prevShare === latestShare
    ? `the approval share is unchanged at ${latestShare}`
    : `the approval share moved from ${prevShare} to ${latestShare}`;

  let change;
  if (!previous) {
    change = `The tracker holds one ${office.name} ${SNAPSHOT_OFFICES.has(office.slug) ? 'snapshot' : 'report'} (${longDate(latestDate)}, ${latestDecisions.toLocaleString('en-IE')} decisions), so there is no earlier file to compare.`;
  } else if (latestDecisions === prevDecisions) {
    change = `The latest ${office.name} file (${longDate(latestDate)}) contains ${latestDecisions.toLocaleString('en-IE')} decisions, the same total as the file dated ${longDate(prevDate)}; ${shareText}.`;
  } else {
    const delta = latestDecisions - prevDecisions;
    change = `The latest ${office.name} file (${longDate(latestDate)}) contains ${latestDecisions.toLocaleString('en-IE')} decisions, ${Math.abs(delta).toLocaleString('en-IE')} ${delta > 0 ? 'more' : 'fewer'} than the file dated ${longDate(prevDate)}; ${shareText}.`;
  }

  const next = nextExpectedDate(office, latestDate);
  let nextText;
  if (next) {
    nextText = office.slug === 'new-delhi'
      ? `The next New Delhi file is expected on ${longDate(next)}; New Delhi normally publishes each Tuesday and Thursday morning.`
      : `The next weekly report is expected on ${longDate(next)}.`;
  } else if (office.slug === 'dublin') {
    nextText = 'Dublin publishes its list on Tuesdays; the tracker checks daily for a newer snapshot.';
  } else {
    nextText = 'This office publishes a snapshot rather than a dated series; the tracker checks daily for a newer file.';
  }
  return `${change} ${nextText}`;
}

/**
 * The home page and daily summaries are static HTML. Write the latest New
 * Delhi count and report date into that text at build time so readers without
 * JavaScript - and AI tools that do not execute it - see the same fresh
 * figures as the dashboard. The checked-in HTML carries the same sentence as
 * a fallback for local development.
 */
export function injectLiveSummary(options = {}) {
  const assetsRoot = path.resolve(options.assetsRootDir || assetsRootDir);
  const dist = path.resolve(options.distDir || distDir);
  // visa_meta.fileDate is null on a weekend/holiday run (the scraper
  // deliberately preserves the last file date), which used to leave the
  // checked-in "19 November / checked 20 November" sentence frozen in the
  // build. Read the manifest instead: it carries the report date, the count
  // and the actual fetch time for every office.
  const freshness = loadFreshness(assetsRoot);
  const office = freshness.bySlug['new-delhi'];
  if (!office || !office.report_date) return;

  const fileDate = longDate(office.report_date);
  const checked = office.checked_at ? timeHTML(office.checked_at) : fileDate;
  // Plain text for the <time> element itself: timeHTML() already returns a
  // complete <time> element, so nesting it inside #visa-as-of appended one
  // stray </time> per build.
  const checkedText = office.checked_label || fileDate;
  const count = office.decisions.toLocaleString('en-IE');
  const through = longDate(office.official_data_through);
  const observation = office.observation_note ? ` ${office.observation_note}` : '';
  const summary = `${count} New Delhi decisions in the latest official file (report ${fileDate}` +
    (through && through !== fileDate ? `; official decisions dated through ${through}` : '') +
    `). Checked ${checked}.${observation}`;
  // The homepage keeps the observation sentence: without it a reader cannot
  // tell that search covers decisions dated after the official file.
  const homeSummary = summary;

  for (const page of ['index.html', 'daily-summaries.html']) {
    const file = path.resolve(dist, page);
    if (!fs.existsSync(file)) continue;
    const html = fs.readFileSync(file, 'utf8').replace(
      /(<p[^>]*data-live-summary[^>]*>)[\s\S]*?(<\/p>)/,
      `$1${page === 'index.html' ? homeSummary : summary}$2`
    );
    fs.writeFileSync(file, html);
  }

  // Keep the daily summaries freshness line fresh for no-JavaScript readers too.
  const dailyPath = path.resolve(dist, 'daily-summaries.html');
  if (fs.existsSync(dailyPath)) {
    const iso = String(office.checked_at || office.report_date).slice(0, 10);
    const daily = fs.readFileSync(dailyPath, 'utf8')
      .replace(/(<time id="visa-as-of" datetime=")[^"]*(">)[\s\S]*?(<\/time>)/, `$1${iso}$2${checkedText}$3`)
      .replace(/(<span id="visa-rows">)[\s\S]*?(<\/span>)/, `$1${count}$2`);
    fs.writeFileSync(dailyPath, daily);
  }

  console.log(`Live summary: ${summary}`);
}

/**
 * The homepage's newest-publication sentence.
 *
 * The title promises "today", so the body must not date the page itself: an
 * "As of <build day>" sentence reads stale as soon as the result is served the
 * next day. Naming the newest official publication keeps the checkable fact —
 * which file is newest — without claiming the page was built today, and stays
 * true until a newer file is published.
 */
export function newestPublicationLine(freshness) {
  const offices = Array.isArray(freshness && freshness.offices) ? freshness.offices : [];
  const latest = offices
    .map((office) => String(office.report_date || '').slice(0, 10))
    .filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date))
    .sort()
    .at(-1);
  if (!latest) return '';
  const newest = offices.filter(
    (office) => String(office.report_date || '').slice(0, 10) === latest,
  );
  const names = newest.map((office) => escapeHtml(office.name || office.slug)).join(', ');
  const publication = newest.length > 1 ? 'publications' : 'publication';
  return `Newest official ${publication}: ${longDate(latest)}${names ? ` (${names})` : ''}. The tracker checks every weekday.`;
}

/** Write the newest-publication line into the homepage. */
export function injectNewestPublicationLine(options = {}) {
  const assetsRoot = path.resolve(options.assetsRootDir || assetsRootDir);
  const dist = path.resolve(options.distDir || distDir);
  const pagePath = path.resolve(dist, 'index.html');
  if (!fs.existsSync(pagePath)) return;
  const copy = newestPublicationLine(loadFreshness(assetsRoot));
  if (!copy) return;
  const html = fs.readFileSync(pagePath, 'utf8').replace(
    /(<p[^>]*data-newest-publication-line[^>]*>)[\s\S]*?(<\/p>)/,
    `$1${copy}$2`,
  );
  fs.writeFileSync(pagePath, html);
  console.log(`Newest publication line: ${copy}`);
}

/** A short date in the same shape the browser formats search impacts with. */
export function shortDateLabel(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || ''));
  if (!match) return '';
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/**
 * The sentence for one office behind schedule.
 *
 * Keep in step with `officeSearchImpact()` in scripts/index.js: the static
 * banner and the hydrated banner must render the same markup, or the later one
 * becomes a larger LCP candidate and undoes the point of rendering it early.
 */
export function blockedSourceSentence(note) {
  const text = String(note || '');
  if (!/HTTP 403|HTTP status=403|Cloudflare challenge|cf-mitigated: challenge/i.test(text)) return '';
  const challenge = /Cloudflare challenge|cf-mitigated: challenge|Just a moment/i.test(text);
  const forbidden = /HTTP 403|HTTP status=403/i.test(text);
  const how = challenge
    ? (forbidden ? 'an HTTP 403 Cloudflare challenge' : 'a Cloudflare challenge')
    : 'an HTTP 403 block';
  return `The official site blocked automated checks with ${how}.`;
}

export function staticOfficeImpact(office) {
  const name = office.name || office.slug;
  const report = shortDateLabel(office.report_date);
  const missing = ' A decision published after that may not appear in a search yet.';
  if (office.status === 'error') {
    const blocked = blockedSourceSentence(office.note);
    return `The ${name} source was unavailable at the last check.` +
      (blocked ? ` ${blocked}` : '') +
      (report ? ` The latest official report is ${report}.` : '') + missing;
  }
  if (office.overdue) {
    const due = shortDateLabel(office.due_at);
    return `The ${name} report is overdue` + (due ? ` (expected since ${due})` : '') + '.' +
      (report ? ` The latest official report is ${report}.` : '') + missing;
  }
  if (office.stale) {
    return `The latest ${name} report is ${office.age_label || 'older than expected'}.` +
      (report ? ` It is dated ${report}.` : '') + missing;
  }
  if (office.attention) {
    return `The latest ${name} report needs attention.` +
      (report ? ` The latest official report is ${report}.` : '') + missing;
  }
  return '';
}

/**
 * Render the "Some search results may be incomplete" banner into the page.
 *
 * Cloudflare RUM showed LCP on this site is always text and always late for the
 * same reason: `lcpResourceLoadDelay` is 0 and 65% of the mobile LCP is element
 * render delay, because the shell in scripts/index.js builds the banner after
 * first paint. It was the LCP element in 140 of 1,020 sampled sessions. The same
 * markup in the served HTML paints with the document, and because the hydrated
 * banner is the same size it does not replace the candidate.
 */
export function staticFreshnessBannerHTML(freshness = loadFreshness(assetsRootDir)) {
  // `attention` covers error, a non-official status, overdue and stale; use it
  // as well as the individual flags so the static and hydrated banners agree.
  const issues = freshness.offices.filter((office) =>
    office.attention || office.status === 'error' || office.overdue || office.stale);
  if (!issues.length) return { html: '', offices: [] };
  const items = issues.map((office) =>
    `<li>${escapeHtml(staticOfficeImpact(office))} ` +
    `<a href="/${escapeHtml(office.slug)}-visa-decisions">` +
    `${escapeHtml(office.name || office.slug)} visa decisions</a></li>`).join('');
  return {
    offices: issues.map((office) => office.slug),
    html: '<div class="site-freshness" role="status"><details class="site-freshness-details">' +
      '<summary><strong>Some search results may be incomplete.</strong>' +
      `<span class="site-freshness-count">${issues.length}${issues.length === 1 ? ' office' : ' offices'} flagged</span></summary>` +
      `<div class="site-freshness-body"><ul class="site-freshness-list">${items}</ul>` +
      '<p>Check the office page before assuming a decision is not published. ' +
      '<a href="/status">See what each office covers</a>.</p></div></details></div>',
  };
}

/** Write the static banner between the markers in the homepage article. */
export function injectStaticFreshness(options = {}) {
  const assetsRoot = path.resolve(options.assetsRootDir || assetsRootDir);
  const dist = path.resolve(options.distDir || distDir);
  const pagePath = path.resolve(dist, 'index.html');
  if (!fs.existsSync(pagePath)) return { written: false, reason: 'no-page', offices: [] };
  const banner = staticFreshnessBannerHTML(loadFreshness(assetsRoot));
  const html = fs.readFileSync(pagePath, 'utf8');
  const pattern = /<!-- static-freshness:start -->[\s\S]*?<!-- static-freshness:end -->/;
  if (!pattern.test(html)) return { written: false, reason: 'no-marker', offices: [] };
  fs.writeFileSync(pagePath, html.replace(pattern,
    `<!-- static-freshness:start -->${banner.html}<!-- static-freshness:end -->`));
  return { written: true, offices: banner.offices };
}

/**
 * Homepage search snippet. Desktop queries such as "ireland visa decisions",
 * "ireland visa decision" and "visa decision ireland" land on `/` with low CTR
 * at positions 8 to 15. The title and description use those words directly: Ireland visa decisions, by office, from official published data.
 * Between them they carry the newest New Delhi file, the real decision counts,
 * and the fixed report and checked dates, without inventing a rate.
 */
export const HOMEPAGE_SEO_FALLBACK = {
  title: 'Ireland visa decisions by office | Tracker',
  description: 'Ireland visa decisions by office, from official published files. Not an approval rate.',
};

/** Build the home snippet only from real New Delhi data. */
export function homepageSeo(office, currentDate = '') {
  const fallback = HOMEPAGE_SEO_FALLBACK;
  const reportDate = String(office && office.report_date || '').slice(0, 10);
  const decisions = Number(office && office.decisions) || 0;
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(reportDate);
  if (!validDate || !decisions) return { ...fallback, hasData: false };
  const count = decisions.toLocaleString('en-IE');
  const approvedCount = Number(office.approved) || 0;
  const refusedCount = Number(office.refused) || 0;
  const dateText = longDate(reportDate);
  const checkedText = compactDate(currentDate);
  const checkedClause = checkedText ? ` Checked ${checkedText}.` : '';
  const title = fitTitle([
    `Ireland visa decisions: ${count} New Delhi, ${compactDate(reportDate)}`,
    `Ireland visa decisions: ${count} New Delhi`,
    `Ireland visa decisions: ${count}`,
    'Ireland visa decisions by office | Tracker',
  ]);
  const approvedText = approvedCount.toLocaleString('en-IE');
  const refusedText = refusedCount.toLocaleString('en-IE');
  const split = approvedCount > 0 || refusedCount > 0
    ? `, ${approvedText} approved, ${refusedText} refused`
    : '';
  const description = fitDescription([
    `Ireland visa decisions by office: ${count} New Delhi on ${dateText}${split}.${checkedClause} Not an approval rate.`,
    `Ireland visa decisions by office: ${count} on ${dateText}.${checkedClause} Not an approval rate.`,
    `Ireland visa decisions by office: ${count} decisions.${checkedClause} Not an approval rate.`,
    'Ireland visa decisions by office, from official published files. Not an approval rate.',
  ]);
  return { title, description, hasData: true, reportDate, currentDate };
}

/** Write the plain top-of-page freshness wording from stored freshness data. */
export function injectTopFreshness(options = {}) {
  const assetsRoot = path.resolve(options.assetsRootDir || assetsRootDir);
  const dist = path.resolve(options.distDir || distDir);
  const now = options.now ? new Date(options.now) : new Date();
  const freshness = loadFreshness(assetsRoot);
  const result = { home: false, offices: [] };
  const homePath = path.resolve(dist, 'index.html');
  const homeText = homeTopFreshness(freshness, now);
  if (homeText && fs.existsSync(homePath)) {
    const homeDate = homeTopFreshnessDate(freshness);
    const html = fs.readFileSync(homePath, 'utf8');
    const next = html.replace(
      /<p[^>]*data-home-freshness[^>]*>[\s\S]*?<\/p>/i,
      `<p class="home-top-freshness" data-home-freshness data-top-date="${escapeHtml(homeDate)}">${escapeHtml(homeText)}</p>`,
    );
    if (next !== html) {
      fs.writeFileSync(homePath, next);
      result.home = true;
    }
  }
  for (const office of freshness.offices) {
    const pagePath = path.resolve(dist, `${office.slug}-visa-decisions.html`);
    if (!fs.existsSync(pagePath)) continue;
    const text = officeTopFreshness(office, now);
    if (!text) continue;
    const slugPattern = String(office.slug).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(`<p[^>]*data-office-top-freshness="${slugPattern}"[^>]*>[\\s\\S]*?<\\/p>`, 'i');
    const html = fs.readFileSync(pagePath, 'utf8');
    if (!pattern.test(html)) continue;
    const date = String(office.report_date || '').slice(0, 10);
    const next = html.replace(
      pattern,
      `<p class="office-top-freshness" data-office-top-freshness="${office.slug}" data-top-date="${escapeHtml(date)}">${escapeHtml(text)}</p>`,
    );
    if (next !== html) {
      fs.writeFileSync(pagePath, next);
      result.offices.push(office.slug);
    }
  }
  return result;
}

export function injectHomepageSeo(options = {}) {
  const assetsRoot = path.resolve(options.assetsRootDir || assetsRootDir);
  const dist = path.resolve(options.distDir || distDir);
  const pagePath = path.resolve(dist, 'index.html');
  if (!fs.existsSync(pagePath)) return;
  let freshness = { bySlug: {}, offices: [] };
  try {
    freshness = loadFreshness(assetsRoot);
  } catch {
    freshness = { bySlug: {}, offices: [] };
  }
  const office = freshness.bySlug['new-delhi'];
  const reportDate = String(office && office.report_date || '').slice(0, 10);
  const currentDate = String(freshness.as_of || freshness.generated_at || reportDate || '').slice(0, 10);
  const seo = homepageSeo(office, currentDate);
  const title = seo.title;
  const description = seo.description;
  let html = fs.readFileSync(pagePath, 'utf8');
  html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtml(title)}</title>`);
  html = replaceMetaContent(html, 'name="description"', description);
  html = replaceMetaContent(html, 'property="og:title"', title);
  html = replaceMetaContent(html, 'property="og:description"', description);
  html = replaceMetaContent(html, 'name="twitter:title"', title);
  html = replaceMetaContent(html, 'name="twitter:description"', description);
  if (seo.hasData) {
    const count = Number(office.decisions).toLocaleString('en-IE');
    const headline = 'See if your Irish visa decision is published';
    const lede = `<strong>Ireland visa decisions today, ${longDate(reportDate)}.</strong> The <strong>Irish Visa Decision Tracker</strong> is an independent, unofficial record of Ireland visa decisions from <strong>six Irish visa offices</strong>, including the Embassy of Ireland in New Delhi. It carries approved and refused counts, Stamp 1G processing dates and employment-permit queues. Search any published application number.`;
    const checked = checkedStamp(office.last_success_at) || checkedStamp(reportDate);
    const freshnessLine = `<strong>Last checked:</strong> <time datetime="${escapeHtml(String(office.last_success_at || '').slice(0, 10))}">${escapeHtml(checked)}</time> &middot; <strong>New Delhi publishes each Tuesday and Thursday, around 11:00 IST.</strong> <a href="/status">All six offices</a>.`;
    const indiaLine = `<strong>India:</strong> <a href="/new-delhi-visa-decisions">New Delhi Irish visa decisions</a> — latest official file ${longDate(reportDate)}, ${count} decisions.`;
    html = html.replace(
      /(<h1[^>]*data-home-headline[^>]*>)[\s\S]*?(<\/h1>)/i,
      `$1${escapeHtml(headline)}$2`,
    );
    html = html.replace(
      /(<p[^>]*data-home-lede[^>]*>)[\s\S]*?(<\/p>)/i,
      `$1${lede}$2`,
    );
    html = html.replace(
      /(<p[^>]*data-india-line[^>]*>)[\s\S]*?(<\/p>)/,
      `$1${indiaLine}$2`,
    );
    html = html.replace(
      /(<p[^>]*data-freshness-line[^>]*>)[\s\S]*?(<\/p>)/,
      `$1${freshnessLine}$2`,
    );
  }
  fs.writeFileSync(pagePath, html);
  console.log(`Homepage snippet: ${title}`);
}

