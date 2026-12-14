/**
 * /accuracy — how often the site's wait estimate covered the reported wait.
 *
 * The only cases that count are community reports that have a decision date,
 * a reported number of days and a visa type the published baseline covers.
 * The predicted wait is the same `estimateBaseline` the public API returns for
 * that office, visa type and application date. No row is filled in, and a
 * report without an estimate is counted separately, never scored.
 *
 * The page is rendered on the server so the table exists with JavaScript off.
 * It reuses the checked-in `accuracy.html` shell and replaces marker blocks.
 */

import { ensureSchema } from './db-schema.js';
import { MODEL_METADATA, estimateBaseline } from './api/predict.js';

/** Below this base a share says nothing useful: show the count only. */
export const MIN_ACCURACY_SAMPLE = 10;

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];

const OFFICES = {
  'new-delhi': 'New Delhi',
  beijing: 'Beijing',
  'abu-dhabi': 'Abu Dhabi',
  abuja: 'Abuja',
  ankara: 'Ankara',
  dublin: 'Dublin',
};

const OFFICE_ORDER = ['new-delhi', 'beijing', 'abu-dhabi', 'abuja', 'ankara', 'dublin'];
const VISA_LABELS = {
  study: 'study',
  work: 'work',
  visit: 'visit',
  family: 'family',
  transit: 'transit',
  research: 'research',
};

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (value) => String(value == null ? '' : value).replace(/[&<>"']/g, (char) => ESCAPES[char]);
const num = (value) => Number(value || 0).toLocaleString('en-IE');

function monthLabel(month) {
  const match = /^(\d{4})-(\d{2})$/.exec(String(month || ''));
  if (!match) return '';
  const index = Number(match[2]) - 1;
  return index >= 0 && index < 12 ? `${MONTHS[index]} ${match[1]}` : '';
}

function longDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || ''));
  if (!match) return '';
  return `${Number(match[3])} ${MONTHS[Number(match[2]) - 1]} ${match[1]}`;
}

function dayNumber(value) {
  const number = Number(value);
  return Number.isInteger(number) && number >= 0 && number <= 1000 ? number : null;
}

function share(within, base) {
  return `${(within / base) * 100}`.replace(/(\.\d)\d+$/, '$1');
}

/** Count one group, with the same gate everywhere. */
function group(within, base) {
  return {
    base,
    within,
    gated: base < MIN_ACCURACY_SAMPLE,
  };
}

function addTo(map, key, within) {
  const current = map.get(key) || { base: 0, within: 0 };
  current.base += 1;
  if (within) current.within += 1;
  map.set(key, current);
}

/**
 * Score stored reports. The model covers a fixed set of visa types; a report
 * with another type has no honest estimate, so it is excluded and counted.
 */
export function summariseAccuracy(rows) {
  const groups = new Map();
  const offices = new Map();
  const excluded = new Map();
  let reports = 0;
  let scored = 0;
  let latestDecision = '';

  for (const row of Array.isArray(rows) ? rows : []) {
    const office = String(row && row.office || '').toLowerCase();
    const visaType = String(row && row.visa_type || '').toLowerCase();
    const appliedDate = String(row && row.applied_date || '').slice(0, 10);
    const decidedDate = String(row && row.decided_date || '').slice(0, 10);
    const actualDays = dayNumber(row && row.days_waited);
    if (!OFFICES[office] || !/^\d{4}-\d{2}-\d{2}$/.test(appliedDate) || !/^\d{4}-\d{2}-\d{2}$/.test(decidedDate) || actualDays == null) {
      continue;
    }
    reports += 1;
    if (decidedDate > latestDecision) latestDecision = decidedDate;

    if (!Object.prototype.hasOwnProperty.call(MODEL_METADATA.baseline.visa_adjustments, visaType)) {
      excluded.set(visaType, (excluded.get(visaType) || 0) + 1);
      continue;
    }

    const baseline = estimateBaseline({
      embassy: office,
      visa_type: visaType,
      application_date: appliedDate,
    });
    const within = actualDays <= baseline.days ? 1 : 0;
    const month = decidedDate.slice(0, 7);
    addTo(groups, `${month}|${office}`, within);
    addTo(offices, office, within);
    scored += 1;
  }

  return {
    reports,
    scored,
    latestDecision,
    months: [...groups.entries()]
      .map(([key, value]) => {
        const [month, office] = key.split('|');
        return { month, office, ...group(value.within, value.base) };
      })
      .sort((a, b) => b.month.localeCompare(a.month) || OFFICE_ORDER.indexOf(a.office) - OFFICE_ORDER.indexOf(b.office)),
    offices: OFFICE_ORDER
      .filter((office) => offices.has(office))
      .map((office) => ({ office, ...group(offices.get(office).within, offices.get(office).base) })),
    excluded: [...excluded.entries()].sort((a, b) => a[0].localeCompare(b[0])),
  };
}

function shareCell(item) {
  if (item.gated) {
    return `Too few to say (${num(item.base)} ${item.base === 1 ? 'case' : 'cases'})`;
  }
  return `${num(item.within)} of ${num(item.base)} (${share(item.within, item.base)}%)`;
}

function monthsHtml(summary) {
  if (!summary.months.length) {
    return '<p class="note">No reported case has an estimate the site can check yet. <a href="/wait-times#submit">Share your wait time</a>.</p>';
  }
  const byMonth = new Map();
  for (const item of summary.months) {
    if (!byMonth.has(item.month)) byMonth.set(item.month, []);
    byMonth.get(item.month).push(item);
  }
  return [...byMonth.entries()].map(([month, items]) => {
    const rows = items.map((item) => `<tr>
          <td data-label="Office">${esc(OFFICES[item.office])}</td>
          <td data-label="Cases with an estimate" class="num">${num(item.base)}</td>
          <td data-label="Within the estimate" class="num">${num(item.within)}</td>
          <td data-label="Share of cases">${shareCell(item)}</td>
        </tr>`).join('');
    return `<h3>${esc(monthLabel(month))}</h3>
      <div class="table-wrap" role="region" aria-label="Accuracy in ${esc(monthLabel(month))}" tabindex="0">
        <table>
          <caption class="accuracy-caption">Reported cases with an estimate in ${esc(monthLabel(month))}</caption>
          <thead><tr><th scope="col">Office</th><th scope="col" class="num">Cases with an estimate</th><th scope="col" class="num">Within the estimate</th><th scope="col">Share of cases</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>`;
  }).join('\n      ');
}

function officesHtml(summary) {
  if (!summary.offices.length) {
    return '<p class="note">No reported case has an estimate the site can check yet.</p>';
  }
  const rows = summary.offices.map((item) => `<tr>
          <td data-label="Office">${esc(OFFICES[item.office])}</td>
          <td data-label="Cases with an estimate" class="num">${num(item.base)}</td>
          <td data-label="Within the estimate" class="num">${num(item.within)}</td>
          <td data-label="Share of cases">${shareCell(item)}</td>
        </tr>`).join('');
  return `<div class="table-wrap" role="region" aria-label="Accuracy by office" tabindex="0">
        <table>
          <caption class="accuracy-caption">Reported cases with an estimate, all months</caption>
          <thead><tr><th scope="col">Office</th><th scope="col" class="num">Cases with an estimate</th><th scope="col" class="num">Within the estimate</th><th scope="col">Share of cases</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>`;
}

function excludedHtml(summary) {
  if (!summary.excluded.length) return '';
  const total = summary.excluded.reduce((sum, [, count]) => sum + count, 0);
  const types = summary.excluded
    .map(([type, count]) => `${VISA_LABELS[type] || type} (${num(count)})`)
    .join(', ');
  return `<p><strong>${num(total)} ${total === 1 ? 'report is' : 'reports are'} not counted.</strong> The site's estimate has no figure for these visa types: ${esc(types)}.</p>`;
}

function summaryHtml(summary) {
  if (!summary.reports) {
    return '<p class="note">No case reports yet. <a href="/wait-times#submit">Share your wait time</a> to add the first one.</p>';
  }
  const latest = summary.latestDecision ? ` The latest decision date in the reports is ${longDate(summary.latestDecision)}.` : '';
  if (!summary.scored) {
    return `<p><strong>${num(summary.reports)} ${summary.reports === 1 ? 'report' : 'reports'}.</strong> None has both an estimate and a decision date the site can check.${latest}</p>${excludedHtml(summary)}`;
  }
  const base = summary.scored;
  const within = summary.offices.reduce((sum, item) => sum + item.within, 0);
  const figure = base < MIN_ACCURACY_SAMPLE
    ? `<strong>Too few to say (${num(base)} ${base === 1 ? 'case' : 'cases'}).</strong> ${num(within)} of ${num(base)} reported cases got a decision within the estimate.`
    : `<strong>${num(within)} of ${num(base)} reported cases</strong> got a decision within the estimate (${share(within, base)}%).`;
  return `<p>${figure} The base is the number of reported cases with an estimate the site can check.${latest}</p>${excludedHtml(summary)}`;
}

/** Replace one marker block in the shell. */
function put(html, name, inner) {
  const pattern = new RegExp(`(<!-- ${name}:start -->)[\\s\\S]*?(<!-- ${name}:end -->)`);
  if (!pattern.test(html)) return html;
  return html.replace(pattern, (match, start, end) => `${start}${inner}${end}`);
}

async function loadRows(env) {
  const { results } = await env.DB.prepare(`SELECT office, visa_type, applied_date, decided_date, days_waited
    FROM wait_times ORDER BY id DESC LIMIT 10000`).all();
  return results || [];
}

/** Serve `/accuracy` with the stored-report figure written into the HTML. */
export async function accuracyPageResponse(request, env) {
  const url = new URL(request.url);
  const asset = await env.ASSETS.fetch(new Request(new URL('/accuracy.html', url), { headers: { Accept: 'text/html' } }));
  if (!asset.ok) return asset;
  let html = await asset.text();
  let summary;
  try {
    await ensureSchema(env.DB);
    const rows = await loadRows(env);
    summary = summariseAccuracy(rows);
  } catch (error) {
    console.error('Accuracy page read failed:', error && error.message);
    html = put(html, 'accuracy-summary', '<p class="note">The figures are not available right now. Try again later.</p>');
    html = put(html, 'accuracy-months', '');
    html = put(html, 'accuracy-offices', '');
    const headers = new Headers(asset.headers);
    headers.set('Content-Type', 'text/html; charset=utf-8');
    headers.set('Cache-Control', 'no-store');
    return new Response(request.method === 'HEAD' ? null : html, { status: 200, headers });
  }

  html = put(html, 'accuracy-summary', summaryHtml(summary));
  html = put(html, 'accuracy-months', monthsHtml(summary));
  html = put(html, 'accuracy-offices', officesHtml(summary));
  const headers = new Headers(asset.headers);
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('Cache-Control', 'public, max-age=300');
  headers.set('Vary', 'Accept');
  return new Response(request.method === 'HEAD' ? null : html, { status: 200, headers });
}
