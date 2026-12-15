/**
 * Date picker links for the office pages.
 *
 * Item 182 puts the dated pages behind noindex, follow and out of the sitemap.
 * Each office page stays the single indexable page for that office, so it
 * carries a date picker and the complete list of real links to that office's
 * dated report pages and to the matching date pages. Every link resolves to a
 * generated file; a date with no report never becomes a link.
 */

import fs from 'node:fs';
import path from 'node:path';
import { distinctReports } from './report-entries.mjs';
import { longDate } from '../../shared/dates.js';

const readJson = (file, fallback) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function esc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Distinct report dates for one office, newest first. */
export function officeReportDates(assetsRoot, slug) {
  const reports = readJson(path.join(assetsRoot, 'data', 'reports', 'index.json'), { offices: {} });
  const entries = distinctReports((reports.offices && reports.offices[slug]) || []);
  return [...new Set(entries
    .map((entry) => String(entry && entry.report_date || '').slice(0, 10))
    .filter((date) => DAY.test(date)))]
    .sort((a, b) => b.localeCompare(a));
}

/** Report dates for one office that also have a /decisions/<date> page. */
export function officeDecisionDates(assetsRoot, slug) {
  const reports = readJson(path.join(assetsRoot, 'data', 'reports', 'index.json'), { offices: {} });
  const byDate = new Map();
  for (const [officeSlug, entries] of Object.entries(reports.offices || {})) {
    for (const entry of distinctReports(entries)) {
      const date = String(entry && entry.report_date || '').slice(0, 10);
      if (!DAY.test(date)) continue;
      const day = new Date(`${date}T00:00:00Z`);
      if (day.getUTCDay() === 0 || day.getUTCDay() === 6) continue;
      const decisions = Number(entry.decisions) || 0;
      if (!byDate.has(date)) byDate.set(date, new Map());
      const offices = byDate.get(date);
      if (!offices.has(officeSlug) || decisions > (Number(offices.get(officeSlug)) || 0)) {
        offices.set(officeSlug, decisions);
      }
    }
  }
  const eligible = new Set([...byDate.entries()]
    .filter(([, offices]) => [...offices.values()].reduce((sum, value) => sum + value, 0) >= 10)
    .map(([date]) => date));
  return new Set(officeReportDates(assetsRoot, slug).filter((date) => eligible.has(date)));
}

export function officeDateLinks(assetsRoot, slug) {
  const decisionDates = officeDecisionDates(assetsRoot, slug);
  return officeReportDates(assetsRoot, slug).map((date) => ({
    date,
    reportRoute: `/reports/${slug}/${date}`,
    decisionRoute: decisionDates.has(date) ? `/decisions/${date}` : '',
  }));
}

/** Picker and full link list for one office page. */
export function officeDatePickerHtml(assetsRoot, slug, name) {
  const dates = officeDateLinks(assetsRoot, slug);
  if (!dates.length) {
    return '<p class="small-note date-links"><a href="/decisions">All dates in the archive</a></p>';
  }
  const newest = dates[0].date;
  const oldest = dates[dates.length - 1].date;
  const rows = dates.map(({ date, reportRoute, decisionRoute }) => (
    `<li><a href="${esc(reportRoute)}"><time datetime="${date}">${esc(longDate(date))}</time></a>`
    + `${decisionRoute ? ` &middot; <a href="${esc(decisionRoute)}">Date page</a>` : ''}</li>`
  )).join('\n            ');
  return `<div class="office-date-picker" data-office-date-picker="${esc(slug)}" data-office-report-base="/reports/${esc(slug)}">
        <h3 id="${esc(slug)}-date-picker-title">Open a ${esc(name)} report by date</h3>
        <p class="small-note">Choose a date to open the ${esc(name)} report for that day. Every dated report stays linked below, so the page works without JavaScript.</p>
        <form class="office-search" action="/reports/${esc(slug)}" method="get" data-office-date-form>
          <label for="${esc(slug)}-report-date">Report date</label>
          <div class="office-search-row">
            <input id="${esc(slug)}-report-date" name="date" type="date" min="${oldest}" max="${newest}" value="${newest}" data-office-date-input>
            <button class="btn primary" type="submit">Open that date</button>
          </div>
          <p class="small-note" data-office-date-status role="status" aria-live="polite"></p>
        </form>
        <details class="office-date-list">
          <summary>All ${dates.length} ${esc(name)} report dates</summary>
          <ul class="study-list">
            ${rows}
          </ul>
        </details>
      </div>`;
}
