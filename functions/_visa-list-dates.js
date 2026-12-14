/**
 * /visa-list-dates.ics — one all-day event per office for its next expected
 * list date.
 *
 * The date comes from the latest stored report date and the office's published
 * rhythm. An office with no stored report date, or with an irregular schedule,
 * gets no event. No date is invented to fill the calendar.
 *
 * The page is a download, not a document, so it is deliberately absent from
 * sitemap-pages.xml.
 */

import { expectedAfter, scheduleLabel, scheduleFor } from '../shared/publication-schedule.js';

const SITE = 'https://irishvisaupdatetracker.pages.dev';
const UID_DOMAIN = 'irishvisaupdatetracker.pages.dev';
const DEFAULT_BASE_URL = SITE;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];

function isoDate(value) {
  const raw = String(value || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : '';
}

function longDate(value) {
  const raw = isoDate(value);
  if (!raw) return '';
  const [year, month, day] = raw.split('-');
  return `${Number(day)} ${MONTHS[Number(month) - 1]} ${year}`;
}

function icsDate(value) {
  return value.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function icsDay(value) {
  return value.replace(/-/g, '');
}

function icsEscape(value) {
  return String(value == null ? '' : value)
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function fold(line) {
  const text = String(line);
  if (text.length <= 75) return text;
  let output = text.slice(0, 75);
  let rest = text.slice(75);
  while (rest.length) {
    output += `\r\n ${rest.slice(0, 74)}`;
    rest = rest.slice(74);
  }
  return output;
}

function document(lines) {
  return lines.map(fold).join('\r\n') + '\r\n';
}

function addUtcDay(value) {
  return new Date(Date.parse(`${value}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
}

function latestReportDate(reports, slug) {
  const rows = reports && reports.offices && Array.isArray(reports.offices[slug]) ? reports.offices[slug] : [];
  const dates = rows
    .map((row) => isoDate(row && row.report_date))
    .filter(Boolean)
    .sort();
  return dates.at(-1) || '';
}

function officeName(manifest, slug) {
  const offices = manifest && Array.isArray(manifest.offices) ? manifest.offices : [];
  const match = offices.find((office) => office && office.slug === slug);
  return (match && match.name) || (scheduleFor(slug) && scheduleFor(slug).name) || slug;
}

/**
 * Build the calendar from stored report dates and the published schedule.
 * Pass `asOf` in tests to pin the rolling date.
 */
export function buildListDatesCalendar(asOf = new Date(), options = {}) {
  const today = asOf instanceof Date ? asOf : new Date(asOf);
  const todayKey = today.toISOString().slice(0, 10);
  const reports = options.reports || {};
  const manifest = options.manifest || {};
  const baseUrl = String(options.baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '');
  const events = [];

  for (const slug of Object.keys(scheduleForAll())) {
    const latest = latestReportDate(reports, slug);
    if (!latest) continue;
    const next = expectedAfter(latest, slug, todayKey);
    if (!next) continue;
    const name = officeName(manifest, slug);
    const schedule = scheduleFor(slug);
    const page = `${baseUrl}/${slug}-visa-decisions`;
    const summary = `${name}: next visa list expected`;
    const description = [
      `A new visa decision list is expected for ${name}.`,
      `The date comes from the latest stored list (${longDate(latest)}) and the office's usual rhythm: ${scheduleLabel(slug)}.`,
      'It is not a guarantee.',
      `Office page: ${page}`
    ].join(' ');
    events.push({
      date: next,
      lines: [
        'BEGIN:VEVENT',
        `UID:list-${slug}-${icsDay(next)}@${UID_DOMAIN}`,
        `DTSTAMP:${icsDate(today)}`,
        `DTSTART;VALUE=DATE:${icsDay(next)}`,
        `DTEND;VALUE=DATE:${icsDay(addUtcDay(next))}`,
        `SUMMARY:${icsEscape(summary)}`,
        `DESCRIPTION:${icsEscape(description)}`,
        `URL:${page}`,
        'STATUS:TENTATIVE',
        'TRANSP:TRANSPARENT',
        'END:VEVENT'
      ]
    });
  }

  events.sort((a, b) => a.date.localeCompare(b.date) || a.lines[1].localeCompare(b.lines[1]));
  return document([
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Irish Visa Decision Tracker//Next office list dates//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:Irish visa list dates',
    'X-WR-CALDESC:One expected next-list date for each Irish visa office with a known schedule.',
    'X-WR-TIMEZONE:UTC',
    ...events.flatMap((event) => event.lines),
    'END:VCALENDAR'
  ]);
}

function scheduleForAll() {
  // Keep the office order stable even if the schedule object changes shape.
  return {
    'new-delhi': true,
    beijing: true,
    dublin: true,
    'abu-dhabi': true,
    abuja: true,
    ankara: true
  };
}

async function loadJson(env, request, pathname) {
  const url = new URL(pathname, request.url);
  try {
    if (env && env.ASSETS) {
      const response = await env.ASSETS.fetch(new Request(url, { headers: { Accept: 'application/json' } }));
      if (response.ok) return await response.json();
    }
  } catch (error) {
    console.warn('List-dates asset read failed for ' + pathname + ': ' + error.message);
  }
  try {
    const response = await fetch(url);
    if (response.ok) return await response.json();
  } catch (error) {
    console.warn('List-dates fetch failed for ' + pathname + ': ' + error.message);
  }
  return null;
}

export async function listDatesCalendarResponse(env, request, now = new Date()) {
  const [reports, manifest] = await Promise.all([
    loadJson(env, request, '/data/reports/index.json'),
    loadJson(env, request, '/data/data_manifest.json')
  ]);
  const baseUrl = env && env.APP_BASE_URL ? env.APP_BASE_URL : new URL(request.url).origin;
  const body = buildListDatesCalendar(now, { reports, manifest, baseUrl });
  return new Response(request.method === 'HEAD' ? null : body, {
    status: 200,
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': 'inline; filename="visa-list-dates.ics"',
      'Cache-Control': 'public, max-age=300, s-maxage=300',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}
