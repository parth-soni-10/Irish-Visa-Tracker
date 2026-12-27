#!/usr/bin/env node
/**
 * Static monthly report pages.
 *
 * The interactive `/monthly-report` page is a JavaScript shell: a crawler or a
 * reader without JavaScript sees "Loading…". This module builds the same
 * figures into that shell and publishes every completed month at a stable,
 * self-canonical URL:
 *
 *   /monthly-report/2026-10
 *
 * The numbers come from the same `functions/_lib/data/report-data.js` helpers the live
 * API uses, so a static page cannot disagree with the JSON endpoint.
 *
 *   node tools/build/monthly-pages.mjs --write   # refresh the checked-in latest page
 *   node tools/build/monthly-pages.mjs           # build archive pages into .pages-dist
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildMonthlyReport,
  buildWeeklyChanges,
  loadReportData,
} from '../../functions/_lib/data/report-data.js';
import { splice } from './site-chrome.mjs';
import { scopeTableHeaders } from './html-tables.mjs';
import { DATE_PAGE_ROBOTS_META } from './date-page-policy.mjs';
import { OFFICE_SERIES_KIND } from './office-analysis.mjs';
import { MIN_REFUSAL_SAMPLE } from './office-refusal.mjs';
import { fitDescription, fitTitle } from './serp-fit.mjs';
import { SITE_ORIGIN } from './site-config.mjs';
import { loadFreshness, timeHTML } from '../data/freshness.mjs';
import { longDate } from '../../shared/dates.js';
import { freshnessFooterHTML } from './freshness-ui.mjs';
import { breadcrumbNav } from './breadcrumbs.mjs';
import { OFFICE_NAMES, OFFICE_SLUGS } from '../../shared/offices.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SITE = SITE_ORIGIN;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];
// The monthly report is one of the places a search visitor lands without ever
// seeing the homepage, so it links every office page by its descriptive name.
const OFFICE_PAGES = OFFICE_SLUGS.map((slug) => [slug, `${OFFICE_NAMES[slug]} visa decisions`]);
const OFFICE_SOURCE_URLS = {
  'new-delhi': 'https://www.ireland.ie/en/india/newdelhi/services/visas/processing-times-and-decisions/',
  beijing: 'https://www.ireland.ie/en/china/beijing/services/visas/visa-decisions/',
  'abu-dhabi': 'https://www.ireland.ie/en/uae/abudhabi/services/visas/weekly-decision-reports/',
  abuja: 'https://www.ireland.ie/en/nigeria/abuja/services/visas/weekly-decision-reports/',
  ankara: 'https://www.ireland.ie/en/turkiye/ankara/services/visas/weekly-decision-report/',
  dublin: 'https://www.irishimmigration.ie/visa-decisions/',
};
const OFFICE_SOURCES = OFFICE_SLUGS.map((slug) => [slug, OFFICE_NAMES[slug], OFFICE_SOURCE_URLS[slug]]);
const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (value) => String(value == null ? '' : value).replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]);
const num = (value) => Number(value || 0).toLocaleString('en-IE');
const pct = (value) => `${Number(value || 0).toFixed(1)}%`;

function monthLabel(month) {
  const [year, number] = String(month || '').split('-');
  const index = Number(number) - 1;
  return MONTHS[index] ? `${MONTHS[index]} ${year}` : month;
}

function bylineHtml(report) {
  const date = String(report.latest_date || report.report_date || '').slice(0, 10);
  return `<p class="note page-byline">By <a href="/about">Parth Soni</a> in Dublin${date ? ` &bull; Last reviewed: <time datetime="${date}">${longDate(date)}</time>` : ''} &bull; Independent and unofficial: not an Irish government or visa service page.</p>`;
}

function monthName(month) {
  const [, number] = String(month || '').split('-');
  return MONTHS[Number(number) - 1] || month;
}

function monthEnd(month) {
  const [year, number] = month.split('-').map(Number);
  return new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10);
}

function previousMonth(month) {
  const [year, number] = month.split('-').map(Number);
  return new Date(Date.UTC(year, number - 2, 1)).toISOString().slice(0, 7);
}

const DAY_MS = 86400000;

function daysBetween(from, to) {
  const start = Date.parse(`${String(from || '').slice(0, 10)}T00:00:00Z`);
  const end = Date.parse(`${String(to || '').slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  return Math.round((end - start) / DAY_MS);
}

function median(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function dayWord(value) {
  const count = Number(value);
  return `${Number.isInteger(count) ? count : count.toFixed(1)} ${count === 1 ? 'day' : 'days'}`;
}

/**
 * The only wait the stored files support: from the date printed on a list to
 * the day the tracker first read that list. The files carry no application
 * date, so this is never presented as an application wait.
 */
export function waitSummary(month, reports = {}, officeList = []) {
  const rows = officeList.map((office) => {
    const days = ((reports.offices && reports.offices[office.slug]) || [])
      .filter((entry) => String(entry.report_date || '').startsWith(month))
      .map((entry) => daysBetween(entry.report_date, entry.fetched_at))
      .filter((value) => Number.isFinite(value) && value >= 0);
    return {
      slug: office.slug,
      name: office.name,
      lists: days.length,
      days,
      median: median(days),
      longest: days.length ? Math.max(...days) : null,
      shortest: days.length ? Math.min(...days) : null,
    };
  });
  const days = rows.flatMap((row) => row.days);
  return {
    rows,
    total: { lists: days.length, median: median(days), longest: days.length ? Math.max(...days) : null },
  };
}

function isPartialMonth(report) {
  const latest = String(report.latest_date || '').slice(0, 10);
  if (!latest || !report.month) return false;
  // Only the newest month with data can be partial. A completed month whose
  // last decision happened before the calendar end is still complete.
  const newest = Array.isArray(report.available_months) && report.available_months[0];
  if (newest && newest !== report.month) return false;
  return latest < monthEnd(report.month);
}

function localAssets(rootDir) {
  return {
    ASSETS: {
      async fetch(request) {
        const url = new URL(request.url);
        const file = path.resolve(rootDir, decodeURIComponent(url.pathname).replace(/^\/+/, ''));
        if (!file.startsWith(path.resolve(rootDir)) || !fs.existsSync(file)) {
          return new Response('', { status: 404 });
        }
        return new Response(fs.readFileSync(file), {
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
        });
      },
    },
  };
}

export async function loadMonthlyData(assetsRootDir = ROOT) {
  return loadReportData(localAssets(assetsRootDir), new Request('https://local.invalid/'));
}

/**
 * Months with at least one dated official decision, newest first.
 *
 * New Delhi's tracker rows are observation-dated (`dated: false`) and are
 * excluded from monthly totals, so they must not create a month either: on the
 * first weekday of a month the newest observation runs ahead of the newest
 * dated report, and a page for the observation month would have no totals.
 */
export function datedMonths(rows) {
  return [...new Set((rows || [])
    .filter((row) => row.dated !== false && /^\d{4}-\d{2}/.test(String(row.date || '')))
    .map((row) => String(row.date).slice(0, 7)))]
    .sort()
    .reverse();
}

function summaryCards(report) {
  const change = report.change;
  const sign = change.total > 0 ? '+' : '';
  const comparison = `${isPartialMonth(report) ? `${monthName(report.month)} to date` : monthLabel(report.month)} vs ${monthLabel(report.previous_month)}`;
  return `<div class="card"><div class="label">Dated decisions</div><div class="value">${num(report.totals.total)}</div><div class="hint">${sign}${num(change.total)} · ${esc(comparison)}</div></div>
      <div class="card"><div class="label">Approved</div><div class="value">${num(report.totals.approved)}</div><div class="hint">${pct(report.totals.approval_rate)} approved share · ${num(report.totals.total)} dated decisions</div></div>
      <div class="card"><div class="label">Refused</div><div class="value">${num(report.totals.refused)}</div><div class="hint">${sign}${num(change.refused)} vs previous month</div></div>
      <div class="card"><div class="label">Busiest day</div><div class="value small">${report.busiest_day ? esc(longDate(report.busiest_day.date)) : 'No data'}</div><div class="hint">${report.busiest_day ? `${num(report.busiest_day.total)} decisions` : ''}</div></div>`;
}

function changeWords(current, previous, noun) {
  const delta = (Number(current) || 0) - (Number(previous) || 0);
  if (!delta) return 'no change';
  const word = Math.abs(delta) === 1 ? noun : `${noun}s`;
  return `${num(Math.abs(delta))} ${delta > 0 ? 'more' : 'fewer'} ${word}`;
}

function officeHead() {
  return '<thead><tr><th scope="col">Office</th><th scope="col" class="num">Dated decisions</th><th scope="col" class="num">Refused</th><th scope="col" class="num">Refused share</th><th scope="col">Change vs previous month</th><th scope="col" class="num">Latest report</th><th scope="col" class="num">Report date</th></tr></thead>';
}

function officeNote() {
  return 'Dated counts use the office\u2019s report-period date for Abu Dhabi, Abuja and Ankara. New Delhi\u2019s additions are observation-dated and excluded from dated totals. New Delhi, Beijing and Dublin publish cumulative lists or snapshots; their “Latest report” cell shows the file size and refused count, not a month count. Refused share is refused decisions divided by the dated decisions in the same row, and the base is printed with it. A share is shown only when the dated count is at least 50; a smaller count says “Too few to say” and names the count. <strong>Not an approval rate.</strong> A refusal share is not the chance that one person is refused; it counts the published decisions in the list.';
}

function officeRows(report) {
  if (!report.offices.length) return '<tr><td colspan="7" class="empty">No office data for this month.</td></tr>';
  return report.offices.map((office) => {
    const status = office.status === 'ocr_required' ? ' <span class="pill missing">OCR required</span>' : '';
    // A cumulative list or a snapshot has no dated rows for the month, so its
    // dated cells stay empty and the latest-file column carries the figure. A
    // period office with no report that month keeps its real zero but still
    // gets no share, because a rate over no rows means nothing.
    const dated = Number(office.total) || 0;
    const periodOffice = (OFFICE_SERIES_KIND[office.slug] || 'weekly') === 'weekly';
    const refused = Number(office.refused) || 0;
    const firm = dated >= MIN_REFUSAL_SAMPLE;
    const share = !periodOffice || !dated
      ? '&mdash;'
      : firm
        ? `${pct((refused / dated) * 100)} of ${num(dated)}`
        : `Too few to say (${num(dated)} decisions)`;
    const change = periodOffice ? changeWords(dated, Number(office.previous_total) || 0, 'dated decision') : '&mdash;';
    const latest = `${num(office.reported_total)}${Number(office.reported_refused) ? ` &middot; ${num(office.reported_refused)} refused` : ''}`;
    return `<tr><td data-label="Office"><strong>${esc(office.name)}</strong>${status}</td>
          <td class="num" data-label="Dated decisions">${periodOffice ? num(dated) : '&mdash;'}</td>
          <td class="num" data-label="Refused">${periodOffice ? num(refused) : '&mdash;'}</td>
          <td class="num" data-label="Refused share">${share}</td>
          <td data-label="Change">${change}</td>
          <td class="num" data-label="Latest report">${latest}</td>
          <td class="num" data-label="Report date">${esc(office.report_date ? longDate(office.report_date) : '—')}</td></tr>`;
  }).join('\n        ');
}

function waitSection(report) {
  const wait = report.wait || { rows: [], total: { lists: 0, median: null, longest: null } };
  const total = wait.total;
  const totalCopy = total.lists >= 2 && total.median !== null
    ? `Across ${num(total.lists)} lists dated in ${esc(monthLabel(report.month))}, the median wait from the list date to the tracker\u2019s first read was ${dayWord(total.median)}. The longest was ${dayWord(total.longest)}.`
    : total.lists === 1
      ? `Only one list is dated in ${esc(monthLabel(report.month))}, so there is too little to give a month wait.`
      : `No list is dated in ${esc(monthLabel(report.month))}, so there is no month wait to show.`;
  const rows = wait.rows.map((office) => {
    const medianCell = office.lists === 0
      ? '&mdash;'
      : office.lists === 1
        ? `Too few to say (1 list)`
        : dayWord(office.median);
    return `<tr><td data-label="Office"><strong>${esc(office.name)}</strong></td>
          <td class="num" data-label="Lists in month">${num(office.lists)}</td>
          <td class="num" data-label="Median wait">${medianCell}</td>
          <td class="num" data-label="Longest wait">${office.lists ? dayWord(office.longest) : '&mdash;'}</td></tr>`;
  }).join('\n        ');
  return `<section class="panel" id="wait" aria-labelledby="wait-heading">
      <h2 id="wait-heading">Wait from list date to decision</h2>
      <p class="note">The official files carry no application date. This figure shows how long after the date printed on a list the tracker first read that list. It is not an application wait, and it cannot say how long one person waited.</p>
      <p>${totalCopy}</p>
      <div class="table-wrap" role="region" aria-label="Wait from list date table" tabindex="0"><table>
        <caption>Wait from list date to decision</caption>
        <thead><tr><th scope="col">Office</th><th scope="col" class="num">Lists in month</th><th scope="col" class="num">Median wait</th><th scope="col" class="num">Longest wait</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
      <p class="note">The Lists in month column is the base for each median. Fewer than two lists is too few to give a median, and the table says so with the count.</p>
    </section>`;
}

function dailyRows(report) {
  const daily = Array.isArray(report.daily) ? report.daily : [];
  if (!daily.length) return '<tr><td colspan="4" class="empty">No decisions in this month.</td></tr>';
  return daily.slice().reverse().map((day) => `<tr><td data-label="Date"><time datetime="${esc(day.date)}">${esc(longDate(day.date))}</time></td><td class="num" data-label="Decisions">${num(day.total)}</td><td class="num" data-label="Approved">${num(day.approved)}</td><td class="num" data-label="Refused">${num(day.refused)}</td></tr>`).join('\n        ');
}

function changesHtml(changes) {
  if (!changes) return '<p class="empty">The weekly change summary is available on the latest report.</p>';
  const updates = (changes.office_updates || []).filter((office) => office.report_date);
  return `<p><strong>${esc(changes.headline)}</strong></p>
      <p class="note">Window: ${esc(longDate(changes.window.start))} to ${esc(longDate(changes.window.end))}.</p>
      <p class="note">Headline counts cover dated decisions; office totals are cumulative.</p>
      ${updates.length ? `<h3>Office reports</h3><ul class="feed">${updates.map((office) => `<li><strong>${esc(office.name)}</strong><span class="meta">Report date ${esc(longDate(office.report_date))}</span></li>`).join('')}</ul>` : ''}`;
}

/**
 * The press package for a month.
 *
 * A reporter does not need another table; they need one defensible finding, a
 * ready-to-publish sentence, the method behind it and a way to check it. Every
 * number here comes from the same monthly report rendered on the page, so the
 * pitch cannot drift from the data.
 */
function storyPackage(report, route = '/monthly-report') {
  const totals = report.totals || {};
  const change = report.change || {};
  const total = Number(totals.total) || 0;
  const approved = Number(totals.approved) || 0;
  const refused = Number(totals.refused) || 0;
  const rate = Number(totals.approval_rate) || 0;
  const changeTotal = Number(change.total) || 0;
  const partial = isPartialMonth(report);
  const monthLabelText = partial ? `${monthLabel(report.month)} to date` : monthLabel(report.month);
  const earlier = monthLabel(report.previous_month);
  // A partial month is compared with a complete one, so say so rather than
  // implying November's first weeks already lost to October. "1 more dated
  // decisions" was also ungrammatical.
  const changeNoun = Math.abs(changeTotal) === 1 ? 'dated decision' : 'dated decisions';
  const changeCopy = changeTotal === 0
    ? (partial ? `the same as all of ${earlier}, with the month incomplete` : `unchanged from ${earlier}`)
    : partial
      ? `${num(Math.abs(changeTotal))} ${changeTotal > 0 ? 'more' : 'fewer'} ${changeNoun} than all of ${earlier}, with the month incomplete`
      : `${num(Math.abs(changeTotal))} ${changeTotal > 0 ? 'more' : 'fewer'} ${changeNoun} than ${earlier}`;
  const headlineCompare = partial
    ? changeTotal === 0
      ? `matches all of ${earlier} so far`
      : changeTotal > 0
        ? `is already ${num(changeTotal)} above all of ${earlier}`
        : `is ${num(Math.abs(changeTotal))} below all of ${earlier}, with the month incomplete`
    : changeTotal === 0
      ? `is unchanged from ${earlier}`
      : `rose by ${num(Math.abs(changeTotal))} against ${earlier}`;
  const offices = Array.isArray(report.offices) ? report.offices : [];
  const busiest = offices.slice().sort((a, b) => (Number(b.total) || 0) - (Number(a.total) || 0))[0];
  // The newest month lives at /monthly-report; completed months get their own
  // permalink. Linking a month page that this build does not emit is a 404.
  const permalink = `${SITE}${route}`;
  const summary = `In ${monthLabelText}, the official Irish visa decision files recorded ${num(total)} dated decisions: ${num(approved)} approved (${pct(rate)}) and ${num(refused)} refused. That is ${changeCopy}.`
    + (busiest && Number(busiest.total) > 0 ? ` ${busiest.name} accounted for the largest published share, with ${num(busiest.total)} dated decisions.` : '')
    + ' The figures count decisions published in official files, not applications received, and they do not describe any individual application.';
  const subject = `Data: ${monthLabelText} Irish visa decisions — ${num(total)} decisions, ${pct(rate)} approved`;

  return `<section class="panel" id="story-package" aria-labelledby="story-package-heading">
      <h2 id="story-package-heading">Story package: ${esc(monthLabelText)}</h2>
      <p class="note">One finding, one paragraph, the method and the files. Use it in a student paper, a data-journalism class or a newsroom; attribution and a link are the only conditions.</p>
      <p class="story-headline"><strong>${esc(monthLabelText)}: ${num(total)} dated decisions, ${pct(rate)} approved.</strong>
        Published volume ${esc(headlineCompare)}.</p>
      <div class="story-summary">
        <p>${esc(summary)}</p>
      </div>
      <p class="note"><strong>Method.</strong> Counts come from dated official reports: Abu Dhabi, Abuja and Ankara publish reporting periods, New Delhi's cumulative file is tracked by observation date and excluded from dated totals, and Beijing and Dublin publish snapshots shown separately. A correction by an office can change a month after publication. Full method: <a href="/about#method">/about#method</a>. Corrections: <a href="/corrections">correction ledger</a>.</p>
      <h3>Pitch ready to send</h3>
      <div class="story-pitch">
        <p><strong>Subject:</strong> ${esc(subject)}</p>
        <p>I maintain the Irish Visa Decision Tracker, an independent record of the decision files published by the six Irish visa offices. ${esc(monthLabelText)} recorded ${num(total)} dated decisions, ${pct(rate)} of them approvals — ${esc(changeCopy)}. The month's report, the office breakdown and the underlying CSV are free and linkable: ${permalink}. I can send a chart or a cut of the data for your audience, and I am happy to answer questions about what the files do and do not show.</p>
      </div>
      <p class="study-downloads">
        <a class="button" href="${esc(route)}">Month permalink</a>
        <a class="button" href="/api/reports/monthly?month=${esc(report.month)}">Monthly JSON</a>
        <a class="button" href="/data/study/office-summary.csv">Office summary CSV</a>
        <a class="button" href="/data/study/monthly-volume.csv">Monthly volume CSV</a>
        <a class="button" href="/embed">Embeddable badge</a>
        <a class="button" href="/about#press">Press and citation kit</a>
      </p>
      <p class="note"><strong>Office pages:</strong> ${OFFICE_PAGES.map(([slug, label]) => `<a href="/${slug}-visa-decisions">${label}</a>`).join(' · ')}. <a href="/">All pages</a>.</p>
      <p class="note">Check the figures against this page before publishing: the month is rebuilt from the latest official files, so a number quoted from an earlier copy can change. The sentence above is safe to reuse verbatim with attribution to the Irish Visa Decision Tracker.</p>
    </section>`;
}

function archiveNav(months, current, latest) {
  return `<nav class="month-nav" aria-label="Monthly report archive">
      <a href="/monthly-report"${current === latest ? ' aria-current="page"' : ''}>Latest report</a>
      ${months.filter((month) => month !== latest).map((month) => `<a href="/monthly-report/${month}"${month === current ? ' aria-current="page"' : ''}>${esc(monthLabel(month))}</a>`).join('\n      ')}
    </nav>`;
}

function monthPager(months, current, latest) {
  const index = months.indexOf(current);
  const newer = index > 0 ? months[index - 1] : null;
  const older = index >= 0 && index < months.length - 1 ? months[index + 1] : null;
  const hrefFor = (month) => month === latest ? '/monthly-report' : `/monthly-report/${month}`;
  return `<nav class="page-nav month-pager" aria-label="Previous and next monthly report">
      ${newer ? `<a href="${hrefFor(newer)}">Newer: ${esc(monthLabel(newer))}</a>` : 'Newer month: none'}
      &middot; <a href="/monthly-report"${current === latest ? ' aria-current="page"' : ''}>Latest report</a> &middot;
      ${older ? `<a href="${hrefFor(older)}">Older: ${esc(monthLabel(older))}</a>` : 'Older month: none'}
    </nav>`;
}

function shareChangeCopy(report) {
  const totals = report.totals || {};
  const previous = report.previous_totals || {};
  const earlier = monthLabel(report.previous_month);
  if ((Number(totals.total) || 0) < MIN_REFUSAL_SAMPLE) return `too few decisions this month to compare`;
  if ((Number(previous.total) || 0) < MIN_REFUSAL_SAMPLE) return `too few decisions in ${earlier} to compare`;
  const currentRate = ((Number(totals.refused) || 0) / (Number(totals.total) || 1)) * 100;
  const previousRate = ((Number(previous.refused) || 0) / (Number(previous.total) || 1)) * 100;
  const delta = currentRate - previousRate;
  if (Math.abs(delta) < 0.05) return 'the same share';
  return `${Math.abs(delta).toFixed(1)} points ${delta > 0 ? 'higher' : 'lower'}`;
}

function waitChangeCopy(report) {
  const current = (report.wait && report.wait.total) || {};
  const previous = (report.previous_wait && report.previous_wait.total) || {};
  if ((Number(current.lists) || 0) < 2 || !Number.isFinite(current.median)) return 'too few lists this month to compare';
  if ((Number(previous.lists) || 0) < 2 || !Number.isFinite(previous.median)) return `too few lists in ${monthLabel(report.previous_month)} to compare`;
  const delta = current.median - previous.median;
  if (!delta) return 'the same median';
  return `${dayWord(Math.abs(delta))} ${delta > 0 ? 'more' : 'less'}`;
}

function monthChangeHtml(report) {
  const totals = report.totals || {};
  const previous = report.previous_totals || {};
  const total = Number(totals.total) || 0;
  const refused = Number(totals.refused) || 0;
  const earlier = report.previous_month ? monthLabel(report.previous_month) : 'the previous month';
  const partial = isPartialMonth(report);
  const firm = total >= MIN_REFUSAL_SAMPLE;
  const shareCell = !total
    ? 'No decisions this month'
    : firm
      ? `${pct((refused / total) * 100)} of ${num(total)}`
      : `Too few to say (${num(total)} decisions)`;
  const waitTotal = (report.wait && report.wait.total) || {};
  const waitCell = (Number(waitTotal.lists) || 0) >= 2 && Number.isFinite(waitTotal.median)
    ? `${dayWord(waitTotal.median)} median (${num(waitTotal.lists)} lists)`
    : `Too few to say (${num(Number(waitTotal.lists) || 0)} lists)`;
  const offices = Array.isArray(report.offices) ? report.offices : [];
  const shifts = offices
    .map((office) => ({
      name: office.name,
      total: Number(office.total) || 0,
      previous: Number(office.previous_total) || 0,
      delta: (Number(office.total) || 0) - (Number(office.previous_total) || 0),
    }))
    .filter((office) => office.delta !== 0)
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
    .slice(0, 3);
  const shiftsCopy = shifts.length
    ? shifts.map((office) => `${esc(office.name)} ${office.delta > 0 ? '+' : '−'}${num(Math.abs(office.delta))} (${num(office.total)} vs ${num(office.previous)})`).join('; ')
    : 'No office changed its dated total against the previous month.';
  const row = (label, value, change) => `<tr><td data-label="Figure">${label}</td><td class="num" data-label="This month">${value}</td><td data-label="Against previous month">${change}</td></tr>`;
  return `<section class="panel" id="month-change" aria-labelledby="month-change-heading">
      <h2 id="month-change-heading">Change against ${esc(earlier)}</h2>
      <p class="note">Each figure is compared with ${esc(earlier)}. A dash means there is no earlier figure to compare.${partial ? ` ${esc(monthLabel(report.month))} is a partial month, so the comparison is against a full month.` : ''}</p>
      <div class="table-wrap" role="region" aria-label="Change against the previous month" tabindex="0"><table>
        <caption>Change against the previous month</caption>
        <thead><tr><th scope="col">Figure</th><th scope="col" class="num">This month</th><th scope="col">Against previous month</th></tr></thead>
        <tbody>
          ${row('Dated decisions', num(total), changeWords(total, Number(previous.total) || 0, 'dated decision'))}
          ${row('Approved', num(totals.approved), changeWords(Number(totals.approved) || 0, Number(previous.approved) || 0, 'approval'))}
          ${row('Refused', num(refused), changeWords(refused, Number(previous.refused) || 0, 'refusal'))}
          ${row('Refused share (not an approval rate)', shareCell, shareChangeCopy(report))}
          ${row('Wait from list date', waitCell, waitChangeCopy(report))}
        </tbody>
      </table></div>
      <ul class="study-list">
        <li><strong>Biggest office shifts:</strong> ${shiftsCopy}.</li>
        <li>${report.busiest_day ? `The busiest day was ${esc(longDate(report.busiest_day.date))}, with ${num(report.busiest_day.total)} dated decisions.` : 'No single busiest day is recorded for this month.'}</li>
        <li>Counts can change after an office correction.</li>
      </ul>
    </section>`;
}

function officialSourcesHtml() {
  return `<p class="note"><strong>Official sources:</strong> ${OFFICE_SOURCES.map(([, label, href]) => `<a href="${href}" rel="noopener">${label}</a>`).join(' &middot; ')}.</p>`;
}

function monthlySchema(report, route, title, description) {
  const datePublished = `${report.month}-01`;
  const dateModified = String(report.latest_date || report.report_date || monthEnd(report.month)).slice(0, 10);
  const pageUrl = `${SITE}${route}`;
  const items = [
    { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE}/` },
    { '@type': 'ListItem', position: 2, name: 'Monthly report', item: `${SITE}/monthly-report` },
  ];
  if (route !== '/monthly-report') {
    items.push({ '@type': 'ListItem', position: 3, name: report.label, item: pageUrl });
  }
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Article',
        '@id': `${pageUrl}#article`,
        headline: title,
        description,
        url: pageUrl,
        mainEntityOfPage: { '@id': pageUrl },
        datePublished,
        dateModified,
        inLanguage: 'en',
        isAccessibleForFree: true,
        image: `${SITE}/assets/social/month-${report.month}.png`,
        author: {
          '@type': 'Person',
          name: 'Parth Soni',
          url: `${SITE}/about`,
        },
        publisher: {
          '@type': 'Organization',
          name: 'Irish Visa Decision Tracker',
          logo: {
            '@type': 'ImageObject',
            url: `${SITE}/icon-512.png`,
            width: 512,
            height: 512,
          },
        },
      },
      {
        '@type': 'BreadcrumbList',
        '@id': `${pageUrl}#breadcrumb`,
        itemListElement: items,
      },
    ],
  };
}

function monthlySchemaBlock(report, route, title, description) {
  return `<script type="application/ld+json" data-monthly-schema>\n${JSON.stringify(monthlySchema(report, route, title, description), null, 2)}\n</script>`;
}

export function monthlySeo(report = {}) {
  const label = report.label || (report.month ? monthLabel(report.month) : '');
  const totals = report.totals || {};
  const total = Number(totals.total) || 0;
  const approved = Number(totals.approved) || 0;
  const refused = Number(totals.refused) || 0;
  const fallbackTitle = 'Irish visa decisions — Monthly report | Tracker';
  if (!label) {
    return { title: fallbackTitle, description: 'Monthly Irish visa decision counts from official files. Independent and unofficial.' };
  }
  const title = fitTitle([
    `Irish visa decisions — ${label} | Monthly report`,
    `Irish visa decisions — ${label} | Tracker`,
    'Irish visa decisions — Monthly report | Tracker',
  ]);
  const descriptionCandidates = [];
  if (total > 0) {
    descriptionCandidates.push(
      `Irish visa decisions published in ${label}: ${num(total)} dated decisions, ${num(approved)} approved and ${num(refused)} refused. Independent and unofficial.`,
      `Irish visa decisions in ${label}: ${num(total)} dated decisions, ${num(approved)} approved and ${num(refused)} refused. Independent and unofficial.`,
      `Irish visa decisions in ${label}: ${num(total)} dated decisions. Independent and unofficial.`,
      `Irish visa decisions published in ${label}. Independent and unofficial.`,
    );
  } else {
    descriptionCandidates.push(`Irish visa decisions published in ${label}. Independent and unofficial.`);
  }
  return { title, description: fitDescription(descriptionCandidates) };
}

function archivePage(report, months, latestMonth, freshness) {
  const route = `/monthly-report/${report.month}`;
  const { title, description } = monthlySeo(report);
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(description)}">
  <link rel="canonical" href="${SITE}${route}">
  ${DATE_PAGE_ROBOTS_META}
  <link rel="manifest" href="/manifest.json">
  <link rel="describedby" href="/llms.txt" type="text/plain">
  <meta name="theme-color" content="#ffffff">
  <meta property="og:type" content="article">
  <meta property="og:title" content="${esc(title)}">
  <meta property="og:description" content="${esc(description)}">
  <meta property="og:url" content="${SITE}${route}">
  <meta property="og:image" content="${SITE}/assets/social/month-${report.month}.png">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${esc(title)}">
  <meta name="twitter:description" content="${esc(description)}">
  <meta name="twitter:image" content="${SITE}/assets/social/month-${report.month}.png">
  <link rel="icon" href="/icon.svg" type="image/svg+xml">
  <link rel="apple-touch-icon" href="/apple-touch-icon.png">
  <link rel="stylesheet" href="/styles/monthly-report.css">
  <link rel="stylesheet" href="/site-chrome.css">
  <link rel="stylesheet" href="/styles/blueprint.css">
${monthlySchemaBlock(report, route, title, description)}
</head>
<body>
  <!-- site-chrome:start -->
  <!-- site-chrome:end -->
  <main id="main-content" tabindex="-1" class="wrap">
    ${breadcrumbNav([
      { name: 'Home', href: '/' },
      { name: 'Monthly report', href: '/monthly-report' },
      { name: report.label },
    ])}
    <h1>Irish visa decisions — ${esc(report.label)}</h1>
    <p class="lede">Dated decisions recorded in the public embassy files for ${esc(report.label)}, plus the latest cumulative report from each office.</p>
    ${bylineHtml(report)}
    <p class="note">Data to ${esc(longDate(report.latest_date || report.report_date))}.${isPartialMonth(report) ? ` ${esc(monthLabel(report.month))} is a partial month: totals cover dated decisions recorded so far.` : ''} Monthly totals can change if an office republishes or corrects its list.</p>
    ${archiveNav(months, report.month, latestMonth)}
    ${monthPager(months, report.month, latestMonth)}
    <div class="cards">${summaryCards(report)}</div>
    ${monthChangeHtml(report)}
    <div class="grid">
      <section class="panel" aria-labelledby="office-heading">
        <h2 id="office-heading">By visa office</h2>
        <div class="table-wrap" role="region" aria-label="Visa office report table" tabindex="0"><table>
          <caption>Latest report and dated decisions by visa office</caption>
          ${officeHead()}
          <tbody>${officeRows(report)}</tbody>
        </table></div>
        <p class="note">${officeNote()}</p>
        ${officialSourcesHtml()}
      </section>
      <section class="panel" aria-labelledby="changes-heading">
        <h2 id="changes-heading">What changed this week</h2>
        ${changesHtml(report.changes)}
      </section>
    </div>
    ${waitSection(report)}
    <section class="panel" aria-labelledby="activity-heading">
      <h2 id="activity-heading">Daily dated decisions</h2>
      <p class="note note-tight">Abu Dhabi, Abuja and Ankara publish official report-period dates. New Delhi’s tracker records additions when they are scraped, not their official decision dates; Beijing and Dublin publish running totals. The latest cumulative totals are shown separately in the office table.</p>
      <div class="table-wrap" role="region" aria-label="Daily dated decisions table" tabindex="0"><table>
        <caption>Daily dated decisions</caption>
        <thead><tr><th scope="col">Date</th><th scope="col" class="num">Decisions</th><th scope="col" class="num">Approved</th><th scope="col" class="num">Refused</th></tr></thead>
        <tbody>${dailyRows(report)}</tbody>
      </table></div>
      ${officialSourcesHtml()}
    </section>
    ${storyPackage(report, route)}
    <section class="panel" aria-labelledby="latest-report-heading">
      <h2 id="latest-report-heading">Latest monthly report</h2>
      <p class="note">Every month is rebuilt from the official files, so a correction or a late report can change a figure quoted from an earlier copy.</p>
      <p><a class="button" href="/monthly-report?utm_source=monthly_archive&amp;utm_medium=referral&amp;utm_campaign=monthly_report">Open the latest report</a></p>
    </section>
    <p class="note"><a href="/monthly-report">Latest monthly report</a> · <a href="/api/reports/monthly?month=${report.month}">Download this month’s JSON</a> · <a href="/accuracy">How accurate is the site’s wait estimate?</a> · <a href="/data">Open data</a></p>
    ${freshnessFooterHTML(freshness)}
  </main>
  <!-- site-footer:start -->
  <!-- site-footer:end -->
  <script src="/scripts/public-channel.js" defer></script>
  <script src="/scripts/time-mode.js" defer></script>
  <script src="/site-chrome.js" defer></script>
</body>
</html>
`;
  return splice(html, {
    route,
    current: '/monthly-report',
    skip: 'content',
  });
}

function injectLatest(shell, report, months, latestMonth, freshness) {
  const { title, description } = monthlySeo(report);
  let html = shell;
  // The shell is the previously built page, so it can already carry a trail.
  // Strip it before injecting: stacking one more Breadcrumb landmark on every
  // rebuild tripped axe's landmark-unique rule on /monthly-report.
  html = html.replace(/<nav class="breadcrumbs"[^>]*>[\s\S]*?<\/nav>\s*/g, '');
  html = html.replace(/(<main id="main-content"[^>]*>)/, `$1\n    ${breadcrumbNav([
      { name: 'Home', href: '/' },
      { name: 'Monthly report' },
    ])}`);
  html = html.replace(/<script type="application\/ld\+json" data-monthly-schema>[\s\S]*?<\/script>\s*/g, '');
  html = html.replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(title)}</title>`);
  html = html.replace(/<p class="note page-byline">[\s\S]*?<\/p>\s*/g, '');
  html = html.replace(/<section class="panel" id="month-change"[\s\S]*?<\/section>\s*/g, '');
  html = html.replace(/<nav class="page-nav month-pager"[\s\S]*?<\/nav>\s*/g, '');
  html = html.replace(/<p class="note"><strong>Official sources:<\/strong>[\s\S]*?<\/p>\s*/g, '');
  html = html.replace(/(<meta name="description" content=")[^"]*(">)/, `$1${esc(description)}$2`);
  html = html.replace(/\n\s*<meta (?:property="og:[^"]+"|name="twitter:[^"]+")[^>]*>/g, '');
  html = html.replace('</head>', `  <meta property="og:type" content="article">\n  <meta property="og:title" content="${esc(title)}">\n  <meta property="og:description" content="${esc(description)}">\n  <meta property="og:url" content="${SITE}/monthly-report">\n  <meta property="og:image" content="${SITE}/assets/social/month-${report.month}.png">\n  <meta property="og:image:width" content="1200">\n  <meta property="og:image:height" content="630">\n  <meta name="twitter:card" content="summary_large_image">\n  <meta name="twitter:title" content="${esc(title)}">\n  <meta name="twitter:description" content="${esc(description)}">\n  <meta name="twitter:image" content="${SITE}/assets/social/month-${report.month}.png">\n${monthlySchemaBlock(report, '/monthly-report', title, description)}\n</head>`);
  // The checked-in shell already carries last month's value, so replace the
  // whole tag: a literal match without value= would leave the picker and the
  // download link pointing at the previous month after a rollover.
  html = html.replace(/<input id="report-month"[^>]*>/, `<input id="report-month" type="month" aria-label="Report month" value="${report.month}">`);
  html = html.replace(/id="download-json" href="\/api\/reports\/monthly[^"]*"/, `id="download-json" href="/api/reports/monthly?month=${report.month}"`);
  const dataThrough = report.latest_date ? longDate(report.latest_date) : '';
  const latestCheck = (freshness.offices || []).map((office) => office.last_success_at).filter(Boolean).sort().at(-1) || '';
  const dataThroughCopy = dataThrough
    ? `Data to ${esc(dataThrough)}.${isPartialMonth(report) ? ` ${esc(monthLabel(report.month))} is a partial month: totals cover dated decisions recorded so far.` : ''}` +
      (latestCheck ? ` Last successful tracker check: ${timeHTML(latestCheck)}.` : '')
    : '';
  html = html.replace(/(<p class="note" id="report-data-through">)[\s\S]*?(<\/p>)/, `$1${dataThroughCopy}$2`);
  html = html.replace(/(<p class="lede">[\s\S]*?<\/p>)/, `$1\n  ${bylineHtml(report)}`);
  html = html.replace(/(<div class="cards" id="summary-cards"[^>]*>)[\s\S]*?(<\/div>\s*<div class="grid">)/, `$1${summaryCards(report)}$2`);
  html = html.replace(/<thead><tr><th scope="col">Office<\/th>[\s\S]*?<\/thead>/, officeHead());
  html = html.replace(/(<p class="note" id="office-note">)[\s\S]*?(<\/p>)/, `$1${officeNote()}$2`);
  html = html.replace(/(<tbody id="office-rows">)[\s\S]*?(<\/tbody>)/, `$1${officeRows(report)}$2`);
  html = html.replace(/(<tbody id="daily-rows">)[\s\S]*?(<\/tbody>)/, `$1${dailyRows(report)}$2`);
  html = html.replace(/<div id="changes-body">[\s\S]*?<\/div>/, `<div id="changes-body">${changesHtml(report.changes)}</div>`);
  // The story package is regenerated each build; drop an earlier copy first so
  // the checked-in shell cannot accumulate one per month.
  html = html.replace(/<section class="panel" id="story-package"[\s\S]*?<\/section>\s*/g, '');
  // The checked-in shell has no digest section to anchor to, so append the
  // package before </main> when that target is absent. Without the fallback the
  // page shipped no #story-package and every /monthly-report#story-package
  // link on the site pointed at nothing.
  if (/(<section class="panel" aria-labelledby="digest-heading">)/.test(html)) {
    html = html.replace(/(\s*<section class="panel" aria-labelledby="digest-heading">)/, `\n    ${storyPackage(report)}$1`);
  } else {
    html = html.replace('</main>', `${storyPackage(report)}\n</main>`);
  }
  html = html.replace(/<nav class="month-nav"[\s\S]*?<\/nav>\s*/g, '');
  html = html.replace('  <div class="cards" id="summary-cards"', `  ${archiveNav(months, report.month, latestMonth)}\n\n  <div class="cards" id="summary-cards"`);
  html = html.replace(/(<nav class="month-nav"[\s\S]*?<\/nav>)/, `$1\n  ${monthPager(months, report.month, latestMonth)}`);
  html = html.replace('  <div class="grid">', `  ${monthChangeHtml(report)}\n\n  <div class="grid">`);
  html = html.replace(/(<p class="note" id="office-note">[\s\S]*?<\/p>)/, `$1\n      ${officialSourcesHtml()}`);
  html = html.replace(/(<div class="table-wrap" role="region" aria-label="Daily dated decisions table"[\s\S]*?<\/table><\/div>)/, `$1\n      ${officialSourcesHtml()}`);
  // The interactive shell is also a checked-in generated page, so a previous
  // build may already carry a footer. Replace it rather than stacking copies.
  html = html.replace(/<section class="freshness-footer"[\s\S]*?<\/section>/g, '');
  html = html.replace(/<section class="panel" id="wait"[\s\S]*?<\/section>\s*/g, '');
  if (html.includes('id="story-package"')) {
    html = html.replace(/(\s*<section class="panel" id="story-package")/, `\n    ${waitSection(report)}$1`);
  } else {
    html = html.replace('</main>', `${waitSection(report)}\n</main>`);
  }
  html = html.replace('</main>', `${freshnessFooterHTML(freshness)}</main>`);
  if (!html.includes('src="/scripts/public-channel.js"')) {
    html = html.replace('<script src="/scripts/monthly-report-1.js" defer></script>', '<script src="/scripts/public-channel.js" defer></script>\n  <script src="/scripts/monthly-report-1.js" defer></script>');
  }
  return html;
}

export async function buildMonthlyPages(options = {}) {
  const assetsRoot = path.resolve(options.assetsRootDir || ROOT);
  const distDir = path.resolve(options.distDir || path.join(ROOT, '.pages-dist'));
  const writeSource = Boolean(options.writeSource);
  const outDir = writeSource ? ROOT : distDir;
  const data = await loadMonthlyData(assetsRoot);
  const freshness = loadFreshness(assetsRoot);
  // The latest report month follows the newest dated decision, not the newest
  // observation: data.latestDate can be in a month that has no dated rows yet.
  const months = datedMonths(data.rows);
  const latestMonth = months[0];
  if (!data.latestDate || !latestMonth) {
    console.warn('Monthly pages skipped: no dated decisions in the public files.');
    return { latestMonth: '', months: [], pages: 0 };
  }
  const reports = new Map();
  for (const month of months) {
    const report = buildMonthlyReport(data.rows, month, data.officeList);
    report.changes = month === latestMonth
      ? buildWeeklyChanges(data.rows, data.latestDate, data.officeList, data.reports, 7)
      : null;
    report.wait = waitSummary(month, data.reports, data.officeList);
    report.previous_wait = waitSummary(previousMonth(month), data.reports, data.officeList);
    reports.set(month, report);
  }

  const latestReport = reports.get(latestMonth);
  fs.mkdirSync(outDir, { recursive: true });
  const shell = fs.readFileSync(path.join(assetsRoot, 'monthly-report.html'), 'utf8');
  fs.writeFileSync(path.join(outDir, 'monthly-report.html'), scopeTableHeaders(injectLatest(shell, latestReport, months, latestMonth, freshness)));

  let pages = 1;
  for (const month of months.filter((item) => item !== latestMonth)) {
    const report = reports.get(month);
    fs.mkdirSync(path.join(outDir, 'monthly-report'), { recursive: true });
    fs.writeFileSync(path.join(outDir, 'monthly-report', `${month}.html`), scopeTableHeaders(archivePage(report, months, latestMonth, freshness)));
    pages += 1;
  }

  // Archived monthly pages are noindex, follow; they stay reachable from the
  // monthly report navigation and the cover page, and stay out of the sitemap.

  injectMonthLinks(distDir, months, latestMonth);
  return { latestMonth, months, pages };
}

const MONTH_LINKS_START = '<!-- monthly-links:start -->';
const MONTH_LINKS_END = '<!-- monthly-links:end -->';

/** Every month is linked from the home page, latest first. */
function injectMonthLinks(distDir, months, latestMonth) {
  const target = path.join(distDir, 'index.html');
  if (!fs.existsSync(target)) return;
  const links = months
    .map((month) => {
      const href = month === latestMonth ? '/monthly-report' : `/monthly-report/${month}`;
      return `<a href="${href}">${esc(monthLabel(month))}</a>`;
    })
    .join(' &middot; ');
  let html = fs.readFileSync(target, 'utf8');
  const start = html.indexOf(MONTH_LINKS_START);
  const end = html.indexOf(MONTH_LINKS_END);
  if (start === -1 || end <= start) return;
  html = html.slice(0, start + MONTH_LINKS_START.length) + links + html.slice(end);
  fs.writeFileSync(target, html);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  buildMonthlyPages({ writeSource: process.argv.includes('--write') })
    .then((result) => {
      console.log(`Monthly pages: ${result.pages} pages, latest ${result.latestMonth}, ${result.months.length} archived month(s).`);
    })
    .catch((error) => {
      console.error('Monthly pages failed:', error);
      process.exit(1);
    });
}
