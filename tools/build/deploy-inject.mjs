import fs from 'fs';
import path from 'path';
import { writeFileIfChanged } from './write-json.mjs';
import { officeAnalysis, officeAnalysisHtml } from './office-analysis.mjs';
import { buildRenewalHelper, renderRenewalHelperBlock } from './renewal-helper.mjs';
import { distinctReports } from './report-entries.mjs';
import { officeDatePickerHtml } from './office-dates.mjs';
import { officeForecastBlock } from './forecast-scoreboard.mjs';
import { loadFreshness, longDate, checkedStamp, timeHTML, SNAPSHOT_OFFICES } from '../data/freshness.mjs';
import { deriveOfficeHistory, summarizeDecisions } from '../data/office-history.mjs';
import { freshnessFooterHTML, freshnessHistoryHTML, officeWaitingStateHTML } from './freshness-ui.mjs';
import { loadStreamFreshness, reliabilityAsOf } from '../data/reliability.mjs';
import { injectStreamsSection } from './reliability-ui.mjs';
import { OFFICE_SEO, officeTitle, officeDescription } from './office-seo.mjs';
import { refusalFigure } from './office-refusal.mjs';
import { reportSource } from './report-sources.mjs';
import { rootDir, assetsRootDir, distDir } from './deploy-config.mjs';
import { replaceFields } from './deploy-assets.mjs';
import { escapeHtml, officeUpdateLabel, replaceMetaContent, loadReportArchive, loadOfficeDecisionSummary, buildReportHistory, whatChangedHtml, blockedSourceSentence } from './deploy-inject-base.mjs';

function injectOfficeSeoFallbacks(dist) {
  // Start every served office page from neutral wording so missing manifest or
  // decision data can never leave yesterday's hardcoded count and date in a
  // title or description. The loop below replaces these with current data.
  for (const [slug, meta] of Object.entries(OFFICE_SEO)) {
    const pagePath = path.resolve(dist, `${slug}-visa-decisions.html`);
    if (!fs.existsSync(pagePath)) continue;
    const title = meta.title;
    const description = meta.description;
    let html = fs.readFileSync(pagePath, 'utf8');
    html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtml(title)}</title>`);
    html = replaceMetaContent(html, 'property="og:title"', title);
    html = replaceMetaContent(html, 'name="twitter:title"', title);
    html = replaceMetaContent(html, 'name="description"', description);
    html = replaceMetaContent(html, 'property="og:description"', description);
    html = replaceMetaContent(html, 'name="twitter:description"', description);
    fs.writeFileSync(pagePath, html);
  }
}

export function injectOfficePages(options = {}) {
  const assetsRoot = path.resolve(options.assetsRootDir || assetsRootDir);
  const dist = path.resolve(options.distDir || distDir);
  injectOfficeSeoFallbacks(dist);
  const manifestPath = path.resolve(assetsRoot, 'data', 'data_manifest.json');
  if (!fs.existsSync(manifestPath)) return;
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch {
    console.warn('Warning: data_manifest.json is not valid JSON; keeping office fallbacks');
    return;
  }
  if (!Array.isArray(manifest.offices)) return;

  const reports = loadReportArchive(assetsRoot);
  const freshness = loadFreshness(assetsRoot);

  const decisionsPath = path.resolve(assetsRoot, 'data', 'visa_decisions.json');
  if (!fs.existsSync(decisionsPath)) {
    console.warn('Warning: data/visa_decisions.json is missing; keeping office fallbacks');
    return;
  }
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(decisionsPath, 'utf8'));
  } catch {
    console.warn('Warning: data/visa_decisions.json is not valid JSON; keeping office fallbacks');
    return;
  }
  if (!Array.isArray(parsed)) {
    console.warn('Warning: data/visa_decisions.json is not an array; keeping office fallbacks');
    return;
  }
  // Notice rows such as "NO_FILE_2026-11-21 — Visa Office is closed" are not
  // decisions. Counting one as a published day made the office page claim 129
  // days of history and a 21 Nov decision date.
  const visaRows = parsed.filter((row) => Array.isArray(row) && /^(approved|refused)$/i.test(String(row[2] || '').trim()));

  const byDate = summarizeDecisions(visaRows);
  if (!byDate.size) {
    console.warn('Warning: data/visa_decisions.json has no dated decisions; keeping office fallbacks');
    return;
  }
  const allDates = [...byDate.keys()].sort();

  for (const office of manifest.offices) {
    const file = `${office.slug}-visa-decisions.html`;
    const pagePath = path.resolve(dist, file);
    if (!fs.existsSync(pagePath)) continue;
    const decisionSummary = loadOfficeDecisionSummary(assetsRoot, office.slug);
    const canonical = freshness.bySlug[office.slug];

    const decisions = canonical ? canonical.decisions : Number(office.decisions) || 0;
    const approved = canonical ? canonical.approved : Number(office.approved) || 0;
    const refused = canonical ? canonical.refused : Number(office.refused) || 0;
    const approvalShare = decisions ? `${((approved / decisions) * 100).toFixed(1)}%` : '0.0%';
    const refusedShare = decisions ? `${((refused / decisions) * 100).toFixed(1)}%` : '0.0%';
    const latestDate = canonical ? canonical.report_date : office.report_date;
    const latest = longDate(latestDate);
    const isSnapshot = canonical ? canonical.snapshot : SNAPSHOT_OFFICES.has(office.slug);
    const checked = canonical
      ? checkedStamp(canonical.checked_at) || latest
      : longDate(office.as_of || office.fetched_at);
    const successLabel = canonical
      ? canonical.last_success_label || checkedStamp(canonical.checked_at) || latest
      : checked;
    const attemptLabel = canonical
      ? canonical.last_attempt_label || checkedStamp(canonical.last_attempt_at) || successLabel
      : successLabel;
    const attemptIsLater = Boolean(canonical && canonical.last_attempt_at && canonical.last_success_at &&
      Date.parse(canonical.last_attempt_at) > Date.parse(canonical.last_success_at));
    const checkFailure = canonical && canonical.warning ? ` (${escapeHtml(canonical.warning)})` : '';
    const checkCopy = canonical && canonical.status === 'error'
      ? (attemptIsLater
        ? `The last successful check on ${escapeHtml(successLabel)} found no newer decision-file link than the ${escapeHtml(latest)} snapshot. The tracker's latest check on ${escapeHtml(attemptLabel)} failed${checkFailure}, so this snapshot may be older than the office's current file. That does not mean no decisions have been made since; it means the tracker has not yet found a newer published file.`
        : `The last successful check on ${escapeHtml(successLabel)} found no newer decision-file link than the ${escapeHtml(latest)} snapshot. The tracker's latest check failed${checkFailure}, so this snapshot may be older than the office's current file. That does not mean no decisions have been made since; it means the tracker has not yet found a newer published file.`)
      : `The last check on ${escapeHtml(successLabel)} found no newer decision-file link than the ${escapeHtml(latest)} snapshot. That does not mean no decisions have been made since; it means the tracker has not found a newer published file.`;
    const reportCount = Array.isArray(office.archive_reports) && office.archive_reports.length
      ? office.archive_reports.length
      : 1;
    const archiveTotal = Number(office.archive_decisions) || decisions;
    const historyState = deriveOfficeHistory({
      slug: office.slug,
      snapshot: isSnapshot,
      reportCount,
      archiveTotal,
      dates: allDates,
      byDate,
      officialDate: office.report_date,
    });

    const checkedHTML = canonical
      ? timeHTML(canonical.last_success_at || canonical.checked_at)
      : escapeHtml(checked);
    const refusal = refusalFigure({ slug: office.slug, decisions, refused, latest: latestDate });
    const fields = {
      'latest-date': latest,
      'refusal-rate': escapeHtml(refusal.rateText),
      'refusal-month': escapeHtml(refusal.month),
      'refusal-sample': escapeHtml(refusal.sample),
      'refusal-scope': escapeHtml(refusal.scope),
      'refusal-line': escapeHtml(refusal.line),
      'checked-date': checkedHTML,
      decisions: decisions.toLocaleString('en-IE'),
      approved: approved.toLocaleString('en-IE'),
      refused: refused.toLocaleString('en-IE'),
      'approval-share': approvalShare,
      'refused-share': refusedShare,
      'check-copy': checkCopy,
      history: historyState.history,
      archive: historyState.archive,
    };

    if (office.slug === 'new-delhi' && historyState.latestDay) {
      // The official file date is the cutoff for the latest published file.
      // New Delhi rows can exist after that date; show them separately and
      // label them as a partial tracker day rather than calling them the
      // latest official-file day.
      fields['latest-day'] = historyState.latestDay;
      fields['tracker-latest'] = historyState.trackerLatest;
    }

    let html = replaceFields(fs.readFileSync(pagePath, 'utf8'), 'data-office', fields);
    const waitingHtml = officeWaitingStateHTML({
      name: office.name,
      reportDate: latestDate,
      overdue: Boolean(canonical && canonical.overdue),
      sourceUrl: office.source_url,
    });
    html = replaceFields(html, 'data-office-waiting', {
      [office.slug]: waitingHtml,
    });
    const reportHistory = buildReportHistory(office, reports, decisionSummary);
    html = replaceFields(html, 'data-report-history', {
      [office.slug]: reportHistory.html,
    });
    html = replaceFields(html, 'data-office-date-picker-block', {
      [office.slug]: officeDatePickerHtml(assetsRoot, office.slug, office.name),
    });
    html = replaceFields(html, 'data-office-change', {
      [office.slug]: whatChangedHtml(office, reports),
    });
    // The analysis section is rebuilt from the whole archived series so an
    // office page never shows a stale cadence or a summed cumulative file.
    const analysis = officeAnalysis(
      office.slug,
      distinctReports((reports && reports.offices && reports.offices[office.slug]) || []),
      { checkedDate: String(canonical && (canonical.last_success_at || canonical.checked_at) || '').slice(0, 10) },
    );
    html = replaceFields(html, 'data-office-analysis', {
      [office.slug]: officeAnalysisHtml(analysis, { name: office.name }),
    });
    html = replaceFields(html, 'data-office-forecast', {
      [office.slug]: officeForecastBlock(assetsRoot, office.slug),
    });

    // Every office page gets a current-fact snippet: the named office query,
    // the latest official publication date, the countries covered and the
    // application-number action. New Delhi, Abu Dhabi and Ankara are the first
    // priority for CTR, but the same template keeps all six consistent.
    const seoCoverage = {
      'new-delhi': 'India, Bangladesh, Nepal and Sri Lanka',
      beijing: 'China, Hong Kong, Macau and Mongolia',
      'abu-dhabi': 'the UAE, Afghanistan, Algeria, Bahrain, Jordan, Kuwait, Lebanon, Libya, Morocco, Oman, Qatar, Sudan, Syria and Tunisia',
      abuja: 'Nigeria, Ghana, Côte d’Ivoire and Senegal',
      ankara: 'Türkiye, Azerbaijan and Saudi residents',
      dublin: 'Pakistan and transferred applications',
    }[office.slug] || 'its published applications';
    const checkedDate = canonical
      ? String(canonical.last_success_at || canonical.checked_at || '').slice(0, 10)
      : String(office.fetched_at || office.as_of || '').slice(0, 10);
    const seoTitle = officeTitle(office.slug, latestDate, decisions, refused) || `${office.name} visa decisions — ${decisions.toLocaleString('en-IE')} — ${latest}`;
    const seoDescription = officeDescription(office.slug, latestDate, decisions, approved, refused, checkedDate)
      || `The ${office.name} ${isSnapshot ? 'snapshot' : 'file'} for ${latest} lists ${decisions.toLocaleString('en-IE')} decisions: ${approved.toLocaleString('en-IE')} approved and ${refused.toLocaleString('en-IE')} refused. Not an approval rate.`;
    html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtml(seoTitle)}</title>`);
    html = replaceMetaContent(html, 'property="og:title"', seoTitle);
    html = replaceMetaContent(html, 'name="twitter:title"', seoTitle);
    html = replaceMetaContent(html, 'name="description"', seoDescription);
    html = replaceMetaContent(html, 'property="og:description"', seoDescription);
    html = replaceMetaContent(html, 'name="twitter:description"', seoDescription);

    const latestSource = reportSource(office, office).href;
    if (latestSource) {
      html = html.replace(
        /(<a[^>]*data-office="source-file"[^>]*href=")[^"]*(")/i,
        (match, open, close) => open + latestSource.replace(/"/g, '&quot;') + close,
      );
    }
    // The page changes when its own file is successfully read, not when the
    // shared pipeline last ran. Using the manifest's build date let Beijing
    // claim 21 Nov on a page whose visible last check was 18 Nov.
    const modifiedAt = canonical
      ? String(canonical.last_success_at || canonical.checked_at || canonical.report_date || '').slice(0, 10)
      : String(office.as_of || office.fetched_at || office.report_date || '').slice(0, 10);
    if (modifiedAt) {
      // Only the WebPage node carries the page-check date; the Dataset node
      // keeps the official report date from data_manifest.json.
      html = html.replace(/"dateModified":\s*"\d{4}-\d{2}-\d{2}"/, `"dateModified": "${modifiedAt}"`);
    }
    fs.writeFileSync(pagePath, html);
  }
  console.log('Office pages: injected latest manifest data.');
}

/** The homepage's compact latest-report block. One newest dated permalink per
 *  office plus one link to the newest quality-gated date page, outside the
 *  hydrating dashboard so both stay in the initial HTML for readers and
 *  crawlers. */
export function injectHomeLatestReports(options = {}) {
  const assetsRoot = path.resolve(options.assetsRootDir || assetsRootDir);
  const dist = path.resolve(options.distDir || distDir);
  const pagePath = path.resolve(dist, 'index.html');
  if (!fs.existsSync(pagePath)) return;

  const manifestPath = path.resolve(assetsRoot, 'data', 'data_manifest.json');
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch {
    console.warn('Warning: data_manifest.json is not valid JSON; keeping homepage latest-report fallbacks');
    return;
  }
  if (!Array.isArray(manifest.offices) || !manifest.offices.length) return;

  const reports = loadReportArchive(assetsRoot);
  const freshBySlug = loadFreshness(assetsRoot).bySlug || {};
  const warningFor = (slug) => {
    const fresh = freshBySlug[slug];
    if (!fresh) return '';
    if (fresh.status === 'error') return 'Source unavailable';
    if (fresh.overdue) return 'Report overdue';
    return '';
  };
  const decisionDates = reports && reports.offices
    ? [...new Set(Object.values(reports.offices).flatMap((entries) =>
        (Array.isArray(entries) ? entries : [])
          .map((entry) => String(entry && entry.report_date || '').slice(0, 10))
          .filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date)),
      ))].sort((a, b) => b.localeCompare(a))
    : [];
  // A report date does not always have a date page: weekends and days below
  // the quality threshold are deliberately absent. Link only what this build
  // emitted, just as the office report rows do.
  const latestDecisionDate = decisionDates.find((date) =>
    fs.existsSync(path.resolve(dist, 'decisions', `${date}.html`)),
  );
  const rows = manifest.offices.map((office) => {
    const slug = String(office.slug || '');
    const name = String(office.name || slug);
    if (!slug || !name) return '';
    const entries = reports && reports.offices && Array.isArray(reports.offices[slug])
      ? reports.offices[slug]
      : [];
    const dates = entries
      .map((entry) => String(entry && entry.report_date || '').slice(0, 10))
      .filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date))
      .sort((a, b) => b.localeCompare(a));
    // Only link a permalink this build actually emitted; otherwise the office
    // page is still useful and the row must not become a 404.
    const latest = dates.find((date) =>
      fs.existsSync(path.resolve(dist, 'reports', slug, `${date}.html`)));
    const warning = warningFor(slug);
    const warningHtml = warning ? ` <span class="latest-official-warning">${escapeHtml(warning)}</span>` : '';
    const reportLink = latest
      ? `<a class="latest-official-report" href="/reports/${escapeHtml(slug)}/${latest}"><strong>${escapeHtml(name)}</strong> <time datetime="${latest}">${escapeHtml(longDate(latest))}</time>${warningHtml}</a>`
      : `<span class="latest-official-report"><strong>${escapeHtml(name)}</strong> <span class="latest-official-missing">No dated report page yet</span>${warningHtml}</span>`;
    return `<li data-latest-office="${escapeHtml(slug)}">${reportLink}</li>`;
  }).filter(Boolean);

  if (!rows.length) return;
  const html = fs.readFileSync(pagePath, 'utf8');
  let updated = html.replace(
    /(<ul[^>]*data-latest-official-list[^>]*>)[\s\S]*?(<\/ul>)/i,
    `$1\n        ${rows.join('\n        ')}\n      $2`,
  );
  if (latestDecisionDate) {
    const decisionLink = `<a data-latest-decision-link href="/decisions/${latestDecisionDate}">Newest decision page — ${escapeHtml(longDate(latestDecisionDate))}</a>`;
    updated = updated.replace(
      /<a[^>]*data-latest-decision-link[^>]*>[\s\S]*?<\/a>/i,
      decisionLink,
    );
  }
  if (updated === html) return;
  fs.writeFileSync(pagePath, updated);
  console.log(`Homepage latest reports: ${rows.length} office links; newest decision: ${latestDecisionDate || 'none'}.`);
}

/** Homepage office cards: the six descriptive anchors already exist, and this
 *  adds the one fact a reader deciding where to click needs - the size and date
 *  of that office's latest published file. Built from freshness.json so the
 *  card cannot disagree with the office page's own header. */
export function injectHomeOfficeCards(options = {}) {
  const assetsRoot = path.resolve(options.assetsRootDir || assetsRootDir);
  const dist = path.resolve(options.distDir || distDir);
  const pagePath = path.resolve(dist, 'index.html');
  if (!fs.existsSync(pagePath)) return;
  const freshness = loadFreshness(assetsRoot);
  if (!freshness.offices.length) return;
  let html = fs.readFileSync(pagePath, 'utf8');
  let changed = 0;
  for (const office of freshness.offices) {
    if (!office || !office.slug) continue;
    const route = `/${office.slug}-visa-decisions`;
    if (!fs.existsSync(path.resolve(dist, `${office.slug}-visa-decisions.html`))) continue;
    const decisions = Number(office.decisions) || 0;
    const date = String(office.report_date || '').slice(0, 10);
    if (!decisions || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const label = office.snapshot ? 'snapshot' : 'file';
    const stat = `${decisions.toLocaleString('en-IE')} decisions in the ${longDate(date)} ${label}`;
    const warning = office.status === 'error' ? 'Source unavailable' : office.overdue ? 'Report overdue' : '';
    // The anchor already carries the stat span after the first build, so the
    // pattern has to accept an existing one. Requiring the anchor to end right
    // after the country span is what froze every card at its 24 November value:
    // the second build could no longer match, and the old numbers stayed.
    const pattern = new RegExp(
      `(<li(?: data-office="[^"]*")?><a href="${route.replace(/[/-]/g, (char) => `\\${char}`)}"><strong>([^<]+)</strong><span>([^<]*)</span>)` +
      `(?:<span class="office-directory-stat">[^<]*</span>)?` +
      `(?:<span class="office-directory-warning">[^<]*</span>)?(</a>)([\\s\\S]*?)</li>`,
    );
    if (!pattern.test(html)) continue;
    const warningHtml = warning ? `<span class="office-directory-warning">${escapeHtml(warning)}</span>` : '';
    html = html.replace(pattern, (match, open, name, countries, close, tail) =>
      `${open}<span class="office-directory-stat">${escapeHtml(stat)}</span>${warningHtml}${close}${tail}</li>`);
    changed += 1;
  }
  if (!changed) return;
  fs.writeFileSync(pagePath, html);
  console.log(`Homepage office cards: ${changed} latest-file counts.`);
}

/** Refresh the static fallback values on the processing-time pages from the
 *  same data files the client scripts read, so a failed fetch or a no-script
 *  visit never shows an old observation date. */
export function injectProcessingFallbacks(options = {}) {
  const assetsRoot = path.resolve(options.assetsRootDir || assetsRootDir);
  const dist = path.resolve(options.distDir || distDir);
  const dataDir = path.resolve(assetsRoot, 'data');
  const readJson = (name) => {
    try { return JSON.parse(fs.readFileSync(path.resolve(dataDir, name), 'utf8')); } catch { return null; }
  };
  const g1 = readJson('stamp_1g.json');
  const permits = readJson('work_permits.json');
  const decisions = readJson('visa_decisions.json');
  const irpQueue = readJson('irp_queues.json');
  const streamFreshness = readJson('stream-freshness.json');
  if (!Array.isArray(g1) && !Array.isArray(permits) && !Array.isArray(decisions)) return { pages: 0 };

  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const formatDate = (iso) => {
    const p = String(iso || '').slice(0, 10).split('-');
    const m = months[Number(p[1]) - 1];
    if (p.length !== 3 || !m) return '';
    return Number(p[2]) + ' ' + m + ' ' + p[0];
  };
  const isoMinusDays = (iso, n) => {
    const p = String(iso).slice(0, 10).split('-');
    const d = new Date(Date.UTC(Number(p[0]), Number(p[1]) - 1, Number(p[2])));
    return new Date(d.getTime() - n * 86400000).toISOString().slice(0, 10);
  };
  const series = (rows, cat) => {
    const out = [];
    (rows || []).forEach((r) => {
      if (!r || r.carried_forward || String(r.category) !== cat) return;
      if (typeof r.lag_days !== 'number' || !r.run_date) return;
      out.push([r.run_date, r.lag_days]);
    });
    out.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    return out;
  };
  const atOrBefore = (pts, target) => {
    let best = null;
    pts.forEach((pt) => { if (pt[0] <= target && (!best || pt[0] > best[0])) best = pt; });
    return best;
  };
  const lastOf = (pts) => (pts.length ? pts[pts.length - 1] : null);
  const lagLabel = (row) => row.lag_days + ' days' +
    (typeof row.lag_weeks === 'number' ? ` (about ${row.lag_weeks.toFixed(1)} weeks)` : '');
  const escapeRegExp = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const setText = (html, tag, id, text) => html.replace(
    new RegExp(`(<${tag}\\b[^>]*\\bid="${id}"[^>]*>)[\\s\\S]*?(</${tag}>)`),
    (match, open, close) => open + escapeHtml(text) + close,
  );
  const setTime = (html, id, iso, text) => html.replace(
    new RegExp(`(<time\\b[^>]*\\bid="${id}"[^>]*>)[\\s\\S]*?(</time>)`),
    (match, open, close) => open.replace(/\bdatetime="[^"]*"/, `datetime="${iso}"`) + escapeHtml(text) + close,
  );
  const setBlock = (html, id, title, text) => html.replace(
    new RegExp(`(<p\\b[^>]*\\bid="${id}"[^>]*>)[\\s\\S]*?(</p>)`),
    (match, open, close) => open + '<strong>' + escapeHtml(title) + '</strong> ' + escapeHtml(text) + close,
  );

  let g1Row = null;
  if (Array.isArray(g1)) {
    g1.forEach((row) => {
      if (!row || row.carried_forward) return;
      if (String(row.category).toUpperCase() !== '1G') return;
      if (!row.run_date || !row.processing_date) return;
      if (!g1Row || row.run_date > g1Row.run_date) g1Row = row;
    });
  }

  const queueObservations = [];
  let latestPermitDate = '';
  const latestPermitRows = [];
  let g1Trend = null;
  let permitTrend = null;
  let volumeTrend = null;

  if (Array.isArray(g1)) {
    const pts = series(g1, '1G');
    const last = lastOf(pts);
    if (last) queueObservations.push(last[0]);
    const then = last ? atOrBefore(pts, isoMinusDays(last[0], 30)) : null;
    if (last && then && then[0] !== last[0]) {
      const delta = last[1] - then[1];
      g1Trend = delta === 0
        ? 'The overall queue held at ' + last[1] + ' days behind between ' + formatDate(then[0]) + ' and ' + formatDate(last[0]) + '.'
        : 'The overall queue moved from ' + then[1] + ' days behind on ' + formatDate(then[0]) +
          ' to ' + last[1] + ' days behind on ' + formatDate(last[0]) + ' - it ' +
          (delta > 0 ? 'fell ' + delta + ' days further behind' : 'caught up by ' + (-delta) + ' days') +
          ' over that period.';
    }
  }

  if (Array.isArray(permits)) {
    latestPermitDate = permits.reduce((a, r) => (r && r.run_date && (!a || r.run_date > a) ? r.run_date : a), '');
    if (latestPermitDate) queueObservations.push(latestPermitDate);
    permits.forEach((row) => {
      if (!row || row.run_date !== latestPermitDate) return;
      latestPermitRows.push(row);
    });
    const cats = {};
    permits.forEach((r) => { if (r && r.category) cats[r.category] = true; });
    const changes = [];
    Object.keys(cats).forEach((cat) => {
      const pts = series(permits, cat);
      const last = lastOf(pts);
      if (!last) return;
      const then = atOrBefore(pts, isoMinusDays(last[0], 30));
      if (!then || then[0] === last[0]) return;
      changes.push({ cat, from: then[1], to: last[1], at: then[0], now: last[0], delta: last[1] - then[1] });
    });
    if (changes.length) {
      const worst = changes.slice().sort((a, b) => b.delta - a.delta)[0];
      const best = changes.slice().sort((a, b) => a.delta - b.delta)[0];
      const parts = [];
      if (worst && worst.delta > 0) {
        parts.push(worst.cat + ' moved from ' + worst.from + ' days behind on ' + formatDate(worst.at) +
          ' to ' + worst.to + ' days on ' + formatDate(worst.now));
      }
      if (best && best.delta < 0 && best !== worst) {
        parts.push(best.cat + ' improved from ' + best.from + ' days behind to ' + best.to);
      }
      if (parts.length) permitTrend = parts.join(', while ') + '.';
    }
  }

  let approved = 0;
  let refused = 0;
  let published = [];
  if (Array.isArray(decisions)) {
    const byDate = {};
    decisions.forEach((row) => {
      if (!Array.isArray(row)) return;
      const date = row[0];
      const decision = row[2];
      if (decision === 'Approved') { approved += 1; byDate[date] = (byDate[date] || 0) + 1; }
      else if (decision === 'Refused') { refused += 1; byDate[date] = (byDate[date] || 0) + 1; }
    });
    published = Object.keys(byDate).sort().map((date) => [date, byDate[date]]);
  }
  if (published.length >= 12) {
    const n = 6;
    const recent = published.slice(-n).reduce((a, p) => a + p[1], 0);
    const prior = published.slice(-2 * n, -n).reduce((a, p) => a + p[1], 0);
    const dir = recent === prior ? 'the same as' : recent > prior ? 'above' : 'below';
    volumeTrend = 'The last ' + n + ' published days carried ' + recent.toLocaleString('en-IE') +
      ' decisions, ' + dir + ' the ' + prior.toLocaleString('en-IE') + ' across the ' + n +
      ' published days before them.';
  }

  const permitLags = latestPermitRows
    .filter((row) => typeof row.lag_days === 'number')
    .map((row) => row.lag_days);
  const latestQueueDate = queueObservations.slice().sort().pop() || '';
  const allObservations = queueObservations.slice();
  if (published.length) allObservations.push(published[published.length - 1][0]);
  const latestTrendDate = allObservations.slice().sort().pop() || '';
  const totalDecisions = approved + refused;

  let pages = 0;
  const updatePage = (name, transform) => {
    const pagePath = path.resolve(dist, name);
    if (!fs.existsSync(pagePath)) return;
    const before = fs.readFileSync(pagePath, 'utf8');
    const after = transform(before);
    if (after === before) return;
    fs.writeFileSync(pagePath, after);
    pages += 1;
  };

  updatePage('visa-processing-times.html', (html) => {
    if (g1Row) {
      html = setText(html, 'span', 't-g1-date', formatDate(g1Row.processing_date));
      if (typeof g1Row.lag_days === 'number') html = setText(html, 'span', 't-g1-lag', g1Row.lag_days + ' days');
    }
    if (permitLags.length) {
      html = setText(html, 'span', 't-perm-min', Math.min(...permitLags) + ' days');
      html = setText(html, 'span', 't-perm-max', Math.max(...permitLags) + ' days');
    }
    if (totalDecisions > 0) {
      html = setText(html, 'span', 't-decisions', totalDecisions.toLocaleString('en-IE'));
      html = setText(html, 'span', 't-days', String(published.length));
      html = setText(html, 'span', 't-approved-share', (100 * approved / totalDecisions).toFixed(1) + '%');
    }
    if (latestQueueDate) html = setText(html, 'span', 'processing-observations-as-of', formatDate(latestQueueDate));
    if (latestTrendDate) html = setText(html, 'span', 'trend-as-of', formatDate(latestTrendDate));
    if (g1Trend) html = setBlock(html, 'trend-g1', 'Stamp 1G.', g1Trend);
    if (permitTrend) html = setBlock(html, 'trend-permits', 'Employment permits.', permitTrend);
    if (volumeTrend) html = setBlock(html, 'trend-volume', 'Decision volume.', volumeTrend);
    return html;
  });

  updatePage('stamp-1g-processing-dates.html', (html) => {
    if (g1Row) {
      html = setTime(html, 'g1-as-of', g1Row.run_date, formatDate(g1Row.run_date));
      html = setText(html, 'span', 'g1-run', formatDate(g1Row.run_date));
      html = setText(html, 'strong', 'g1-processing', formatDate(g1Row.processing_date));
      if (typeof g1Row.lag_days === 'number') html = setText(html, 'strong', 'g1-lag', lagLabel(g1Row));
    }
    const helper = buildRenewalHelper({
      stampRows: g1,
      permitRows: permits,
      irpQueue,
      streamFreshness,
      now: new Date(),
    });
    return html.replace(
      /(<!-- renewal-helper:start -->)[\s\S]*?(<!-- renewal-helper:end -->)/,
      (match, open, close) => `${open}${renderRenewalHelperBlock(helper)}${close}`,
    );
  });

  updatePage('employment-permit-processing-dates.html', (html) => {
    if (latestPermitDate) html = setTime(html, 'perm-as-of', latestPermitDate, formatDate(latestPermitDate));
    latestPermitRows.forEach((row) => {
      if (!row || !row.category) return;
      const cat = escapeRegExp(row.category);
      if (row.processing_date) {
        html = html.replace(
          new RegExp(`(<span\\b[^>]*data-perm-date="${cat}"[^>]*>)[\\s\\S]*?(</span>)`),
          (match, open, close) => open + escapeHtml(formatDate(row.processing_date)) + close,
        );
      }
      if (typeof row.lag_days === 'number') {
        html = html.replace(
          new RegExp(`(<span\\b[^>]*data-perm-lag="${cat}"[^>]*>)[\\s\\S]*?(</span>)`),
          (match, open, close) => open + escapeHtml(lagLabel(row)) + close,
        );
      }
    });
    return html;
  });

  return { pages };
}

export function searchWindowText(office) {
  const from = String(office.search_from || '').slice(0, 10);
  const through = String(office.search_through || '').slice(0, 10);
  if (!from) return 'Latest file only';
  const range = through && through !== from
    ? `${longDate(from)} to ${longDate(through)}`
    : longDate(from);
  return office.search_scope ? `${range} (${office.search_scope})` : range;
}

/** The status page's static latest-report table. Kept separate from the
 *  JavaScript coverage table so a no-JS reader still gets the six offices and
 *  one internal link to each office page. */
// Social previews had a picture but no alt text on most static pages. Add one
// from the page title so every OG image has a description, and mirror it for
// Twitter where that image tag exists.
export function injectSocialImageAlt(distDir) {
  let changed = 0;
  for (const entry of fs.readdirSync(distDir)) {
    if (!entry.endsWith('.html')) continue;
    const file = path.join(distDir, entry);
    const html = fs.readFileSync(file, 'utf8');
    if (!/property="og:image"/.test(html) || /property="og:image:alt"/.test(html)) continue;
    const title = ((html.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || 'Irish Visa Decision Tracker').trim();
    const alt = escapeHtml(title);
    let next = html.replace(/(<meta property="og:image"[^>]*>)/i, `$1\n<meta property="og:image:alt" content="${alt}">`);
    if (/name="twitter:image"/.test(next) && !/name="twitter:image:alt"/.test(next)) {
      next = next.replace(/(<meta name="twitter:image"[^>]*>)/i, `$1\n<meta name="twitter:image:alt" content="${alt}">`);
    }
    fs.writeFileSync(file, next);
    changed++;
  }
  return changed;
}

export function injectLatestReports(options = {}) {
  const assetsRoot = path.resolve(options.assetsRootDir || assetsRootDir);
  const dist = path.resolve(options.distDir || distDir);
  const pagePath = path.resolve(dist, 'status.html');
  if (!fs.existsSync(pagePath)) return;
  const freshness = loadFreshness(assetsRoot);
  if (!freshness.offices.length) return;
  const rows = freshness.offices.map((office) => {
    const decisions = Number(office.decisions) || 0;
    const approved = Number(office.approved) || 0;
    const rate = decisions ? `${((approved / decisions) * 100).toFixed(1)}%` : '—';
    const statusLabel = office.status === 'error' ? "Source unavailable" :
      office.overdue ? 'Report overdue' : (office.status_label || 'Published');
    const statusClass = office.status_tone ? ` is-${office.status_tone}` : '';
    const statusTitle = office.status === 'error'
      ? office.warning_at_build
      : office.snapshot ? 'This office publishes a live snapshot, not a dated report.'
        : office.warning_at_build;
    const reportDate = String(office.report_date || '').slice(0, 10);
    const officialThrough = String(office.official_data_through || office.report_date || '').slice(0, 10);
    const observedThrough = String(office.observed_data_through || '').slice(0, 10);
    const successAt = office.last_success_at || office.checked_at || '';
    const attemptAt = office.last_attempt_at || freshness.generated_at || successAt;
    const ageNote = [office.age_label_at_build, office.due_short_label].filter(Boolean).join(' · ');
    const observationNote = observedThrough && officialThrough && observedThrough > officialThrough
      ? `<br><span class="small-note" data-observation="tracker">Tracker observed through ${escapeHtml(longDate(observedThrough))} — not in this official file</span>`
      : '';
    const reportLabel = reportDate ? escapeHtml(longDate(reportDate)) : '';
    const missing = ' A decision published after that may not appear in a search yet.';
    let impact;
    if (office.status === 'error') {
      const blocked = blockedSourceSentence(office.note);
      impact = `The ${office.name} source was unavailable at the last check.` +
        (blocked ? ` ${blocked}` : '') +
        (reportLabel ? ` The latest official report is ${reportLabel}.` : '') + missing;
    } else if (office.overdue) {
      impact = `The ${office.name} report is overdue` +
        (office.due_at ? ` (expected since ${escapeHtml(longDate(office.due_at))})` : '') + '.' +
        (reportLabel ? ` The latest official report is ${reportLabel}.` : '') + missing;
    } else if (office.stale) {
      impact = `The latest ${office.name} report is ${escapeHtml(office.age_label || 'older than expected')}.` +
        (reportLabel ? ` It is dated ${reportLabel}.` : '') + missing;
    } else if (office.snapshot) {
      impact = 'Live snapshot. A search covers the latest published list.';
    } else {
      impact = 'Current. A search covers the latest official report.';
    }
    const lag = office.observation_lag;
    const lagText = lag && lag.sample_size
      ? `Median ${lag.median_days} day${lag.median_days === 1 ? '' : 's'} (range ${lag.min_days}–${lag.max_days}; ${lag.sample_size} report${lag.sample_size === 1 ? '' : 's'})`
      : 'Not enough observations yet';
    const timeCell = (value, label) => value
      ? `<td data-label="${label}">${timeHTML(value)}</td>`
      : `<td data-label="${label}">—</td>`;
    return `<tr data-freshness-slug="${office.slug}" data-freshness-view="status">` +
      `<td><a href="/${office.slug}-visa-decisions"><strong>${escapeHtml(office.name)}</strong></a> ` +
      `<button type="button" class="small-note" data-office-alerts="${office.slug}" ` +
      `aria-label="${escapeHtml(officeUpdateLabel(office.name))}" hidden>Get updates</button><br>` +
      `<span class="status-pill${statusClass}" data-freshness-status${statusTitle ? ` title="${escapeHtml(statusTitle)}"` : ''}>${escapeHtml(statusLabel)}</span></td>` +
      `<td data-label="What this means for your search"><span data-freshness-impact>${escapeHtml(impact)}</span>` +
      (ageNote ? `<br><span class="small-note" data-freshness-age>${escapeHtml(ageNote)}</span>` : '') + `</td>` +
      `<td data-label="Latest official report">${reportDate ? `<time datetime="${reportDate}">${escapeHtml(longDate(reportDate))}</time>` : '—'}${observationNote}</td>` +
      timeCell(successAt, 'Last office file check') +
      `<td data-label="Details"><details><summary>Provenance and counts</summary><dl class="status-details">` +
      `<dt>Official data through</dt><dd>${officialThrough ? escapeHtml(longDate(officialThrough)) : '—'}</dd>` +
      `<dt>Last office file check</dt><dd>${successAt ? timeHTML(successAt) : '—'}</dd>` +
      `<dt>Last attempt</dt><dd>${attemptAt ? timeHTML(attemptAt) : '—'}</dd>` +
      `<dt>Decisions in report</dt><dd>${decisions.toLocaleString('en-IE')}</dd>` +
      `<dt>Approved share</dt><dd>${rate}</dd>` +
      `<dt>Searchable in tracker</dt><dd>${escapeHtml(searchWindowText(office))}</dd>` +
      (office.capture_mode === 'saved-page'
        ? `<dt>Capture</dt><dd>Official page saved by a person; the tracker made no live request</dd>`
        : office.capture_mode === 'browser'
          ? `<dt>Capture</dt><dd>Official page rendered in headless Chromium after the plain fetch was challenged</dd>`
          : '') +
      `<dt>Observation lag</dt><dd>${escapeHtml(lagText)}</dd></dl></details></td></tr>`;
  }).join('\n            ');
  const page = fs.readFileSync(pagePath, 'utf8');
  const tablePattern = /(<tbody[^>]*data-latest-reports[^>]*>)([\s\S]*?)(<\/tbody>)/i;
  const table = page.match(tablePattern);
  // Rebuilding identical rows does not generate a new table, so keep the stamp:
  // a no-op build must leave the page byte-identical instead of dirtying it.
  const previousStamp = (page.match(/<time[^>]*id="latest-reports-generated"[^>]*datetime="([^"]+)"/i) || [])[1] || '';
  const unchanged = Boolean(table) && table[2] === rows;
  let html = table ? page.replace(tablePattern, `$1${rows}$3`) : page;
  // The table is assembled now, not when the scraper last ran. Keep the build
  // time distinct from the manifest/pipeline timestamp.
  const generatedAt = unchanged && previousStamp ? previousStamp : new Date().toISOString();
  if (generatedAt) {
    html = html.replace(
      /<time[^>]*id="latest-reports-generated"[^>]*>[\s\S]*?<\/time>/i,
      `<time id="latest-reports-generated" datetime="${escapeHtml(generatedAt)}" data-iv-time="${escapeHtml(generatedAt)}" data-iv-time-format="full">${escapeHtml(checkedStamp(generatedAt))}</time>`,
    );
  }
  fs.writeFileSync(pagePath, html);
}

/** Write the one canonical official report-date / data-through / checked line
 *  into each office page. A tracker observation, when newer, is appended as a
 *  separate labelled sentence so it is never paired with the official count. */
/** The exact history/footer blocks the build injects into the status page. */
export function statusFreshnessBlocks(freshness = loadFreshness(assetsRootDir)) {
  return { history: freshnessHistoryHTML(freshness), footer: freshnessFooterHTML(freshness) };
}

export function injectOfficeFreshness(options = {}) {
  const assetsRoot = path.resolve(options.assetsRootDir || assetsRootDir);
  const dist = path.resolve(options.distDir || distDir);
  const freshness = loadFreshness(assetsRoot);
  for (const office of freshness.offices) {
    const pagePath = path.resolve(dist, `${office.slug}-visa-decisions.html`);
    if (!fs.existsSync(pagePath)) continue;
    const statusClass = office.status_tone ? ` is-${office.status_tone}` : '';
    const summary = escapeHtml(office.summary_at_build).replace(
      `checked ${escapeHtml(office.checked_label)}`,
      office.checked_at ? `checked ${timeHTML(office.checked_at)}` : `checked ${escapeHtml(office.checked_label)}`,
    );
    const block = `<p class="office-freshness" data-freshness="${office.slug}">` +
      (statusClass ? `<span class="freshness-chip${statusClass}">${escapeHtml(office.status_label)}</span> ` : '') +
      `${summary}` +
      (office.observation_note ? ` <span class="office-freshness-observation">${escapeHtml(office.observation_note)}</span>` : '') +
      (office.search_from ? ` <span class="office-freshness-search">A search matches ${escapeHtml(searchWindowText(office))}.</span>` : '') +
      (office.last_attempt_at ? ` <span class="office-freshness-attempt">Last attempt ${timeHTML(office.last_attempt_at)}</span>` : '') +
      (office.warning_at_build ? ` <span class="office-freshness-warning">${escapeHtml(office.warning_at_build)}</span>` : '') +
      `</p>`;
    let html = fs.readFileSync(pagePath, 'utf8').replace(
      new RegExp(`(<p[^>]*class="office-freshness"[^>]*data-freshness="${office.slug}"[^>]*>)[\\s\\S]*?(<\\/p>)`, 'i'),
      block,
    );
    // The office page is generated by tools/build/office-pages.mjs, which runs on the
    // data refresh rather than every deploy. Add the publication-subscription
    // link here so it appears even between those regenerations.
    const alertsLabel = escapeHtml(`Get ${office.name} publication updates on Telegram`);
    const alertsLink = `<button type="button" class="btn secondary" data-office-alerts="${office.slug}" aria-label="${alertsLabel}" hidden>` +
      `Get ${escapeHtml(office.name)} publication updates</button>`;
    const alertsButton = new RegExp(`(<button[^>]*data-office-alerts="${office.slug}"[^>]*)(>)`, 'i');
    html = html.replace(alertsButton, (match, open, close) =>
      `${open.replace(/\saria-label="[^"]*"/i, '')} aria-label="${alertsLabel}"${close}`);
    html = html.replace(/(<p class="office-actions">)([\s\S]*?)(<\/p>)/i, (match, open, inner, close) =>
      inner.includes('data-office-alerts') ? match : `${open}${inner}${alertsLink}${close}`);
    fs.writeFileSync(pagePath, html);
  }
  const statusPath = path.resolve(dist, 'status.html');
  if (fs.existsSync(statusPath)) {
    let html = fs.readFileSync(statusPath, 'utf8');
    const history = freshnessHistoryHTML(freshness);
    const footer = freshnessFooterHTML(freshness);
    html = html.replace(
      /(<!-- freshness-history:start -->)[\s\S]*?(<!-- freshness-history:end -->)/i,
      `$1${history}$2`,
    );
    html = html.replace(
      /(<!-- freshness-footer:start -->)[\s\S]*?(<!-- freshness-footer:end -->)/i,
      `$1${footer}$2`,
    );
    fs.writeFileSync(statusPath, html);
    // Keep the committed source page current as well. Tests read the source
    // tree locally; before this the root status.html kept an old build's
    // timestamps and the freshness test failed with a stale-page mismatch.
    const sourceStatus = path.resolve(assetsRoot, 'status.html');
    if (sourceStatus !== statusPath && fs.existsSync(sourceStatus)) {
      let source = fs.readFileSync(sourceStatus, 'utf8');
      source = source.replace(
        /(<!-- freshness-history:start -->)[\s\S]*?(<!-- freshness-history:end -->)/i,
        `$1${history}$2`,
      );
      source = source.replace(
        /(<!-- freshness-footer:start -->)[\s\S]*?(<!-- freshness-footer:end -->)/i,
        `$1${footer}$2`,
      );
      fs.writeFileSync(sourceStatus, source);
    }
    // Render from the data-anchored snapshot, not today's clock: status.html
    // is committed, so a build that ages a stream by itself would dirty it.
    // Both helpers read the data directory, not the repository root: pointed at
    // the root they find no rows, every stream loses its verified read, and the
    // page shows Stamp 1G as "No successful check" while the monitor passes on
    // the same data.
    const streamData = path.join(assetsRoot, 'data');
    injectStreamsSection(dist, loadStreamFreshness(streamData, reliabilityAsOf(streamData)));
  }
  console.log('Office pages: injected canonical freshness lines.');
}

export function writeContentDatesModule() {
  const source = path.resolve(assetsRootDir, 'data', 'content-dates.json');
  const target = path.resolve(rootDir, 'functions', '_lib/content/_content-dates.js');
  if (!fs.existsSync(source)) return;
  let payload;
  try {
    payload = JSON.parse(fs.readFileSync(source, 'utf8'));
  } catch {
    console.warn('Warning: content-dates.json is not valid JSON; keeping the agent-doc dates');
    return;
  }
  const labels = {};
  for (const [route, date] of Object.entries(payload.pages || {})) {
    const label = longDate(date);
    if (label) labels[route] = label;
  }
  const body = '// Generated by tools/build/deploy-pages.mjs from data/content-dates.json.\n' +
    '// Do not edit by hand; edit the JSON and rebuild.\n' +
    `export const CONTENT_DATES = ${JSON.stringify(labels, null, 2)};\n`;
  writeFileIfChanged(target, body);
}

export function injectDailyToday(options = {}) {
  const assetsRoot = path.resolve(options.assetsRootDir || assetsRootDir);
  const dist = path.resolve(options.distDir || distDir);
  const decisionsPath = path.resolve(assetsRoot, 'data', 'visa_decisions.json');
  const pagePath = path.resolve(dist, 'daily-summaries.html');
  if (!fs.existsSync(decisionsPath) || !fs.existsSync(pagePath)) return;
  let rows;
  try {
    rows = JSON.parse(fs.readFileSync(decisionsPath, 'utf8'));
  } catch {
    return;
  }
  if (!Array.isArray(rows) || !rows.length) return;
  // Notice rows such as "NO_FILE_2026-11-21" are closures, not tracker
  // observations. Counting one as the latest observed day made the page claim
  // rows on a day the embassy was closed.
  const decisionRows = rows.filter((row) => Array.isArray(row) &&
    /^(approved|refused)$/i.test(String(row[2] || '').trim()));
  const byDate = summarizeDecisions(decisionRows);
  if (!byDate.size) return;
  // The latest published New Delhi day is the official report date, not the
  // newest tracker row: the 20 Nov rows are a partial day that is not in the
  // 19 Nov file, and calling them "latest published" contradicted every other
  // surface on the site.
  const freshness = loadFreshness(assetsRoot);
  const newDelhi = freshness.bySlug['new-delhi'];
  const cutoff = String(newDelhi?.report_date || '').slice(0, 10);
  const eligibleDates = [...byDate.keys()].filter((date) => !cutoff || date <= cutoff).sort();
  const latest = eligibleDates[eligibleDates.length - 1];
  if (!latest) return;
  const allDates = [...byDate.keys()].sort();
  const observed = allDates[allDates.length - 1] || latest;
  const official = cutoff || latest;
  const observedCopy = observed > official
    ? `${longDate(observed)} (partial observation; not in the official file)`
    : longDate(observed);
  const checkedAt = String(newDelhi?.last_success_at || freshness.generated_at || '');
  const checkedLabel = newDelhi?.last_success_label || checkedStamp(checkedAt) || longDate(checkedAt);
  let html = fs.readFileSync(pagePath, 'utf8');
  html = html.replace(
    /(<time[^>]*id="visa-as-of"[^>]*datetime=")[^"]*(">)[\s\S]*?(<\/time>)/i,
    `$1${official}$2${longDate(official)}$3`,
  );
  html = html.replace(
    /(<span[^>]*id="visa-observed"[^>]*>)[\s\S]*?(<\/span>)/i,
    `$1${observedCopy}$2`,
  );
  if (checkedAt) {
    html = html.replace(
      /(<time[^>]*id="visa-checked"[^>]*datetime=")[^"]*(">)[\s\S]*?(<\/time>)/i,
      `$1${checkedAt}$2${checkedLabel}$3`,
    );
  }
  html = html.replace(
    /(<span[^>]*id="visa-status"[^>]*>)[\s\S]*?(<\/span>)/i,
    `$1${escapeHtml(newDelhi?.status_label || 'OK')}$2`,
  );
  fs.writeFileSync(pagePath, html);
  console.log(`Daily summary: official file ${official}; latest observation ${observed}.`);
}

