/**
 * /check — one page, one box, one answer from the stored decision files.
 *
 * The answer is built on the server so it exists in the HTML with JavaScript
 * off: a found application number gives its decision date, a number that is
 * not in the files says so plainly, a date gives the decisions recorded on
 * that day, and a country or office name gives the office that handles it.
 *
 * The page itself is static (`check.html`). This module replaces the
 * `#check-answer` block when the request carries `?q=`.
 */

import { longDate } from '../../../shared/dates.js';
import { OFFICE_SLUGS } from '../../../shared/offices.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];

const OFFICES = {
  'new-delhi': { name: 'New Delhi', route: '/new-delhi-visa-decisions' },
  beijing: { name: 'Beijing', route: '/beijing-visa-decisions' },
  'abu-dhabi': { name: 'Abu Dhabi', route: '/abu-dhabi-visa-decisions' },
  abuja: { name: 'Abuja', route: '/abuja-visa-decisions' },
  ankara: { name: 'Ankara', route: '/ankara-visa-decisions' },
  dublin: { name: 'Dublin', route: '/dublin-visa-decisions' },
};

const OFFICE_ORDER = OFFICE_SLUGS;

// Country names the six offices cover. A country is not a decision, so this
// only names the office and its latest file; it never implies an outcome.
const COUNTRY_OFFICE = {
  india: 'new-delhi',
  bangladesh: 'dublin',
  nepal: 'new-delhi',
  'sri lanka': 'new-delhi',
  china: 'beijing',
  'hong kong': 'beijing',
  macau: 'beijing',
  mongolia: 'beijing',
  uae: 'abu-dhabi',
  'united arab emirates': 'abu-dhabi',
  qatar: 'abu-dhabi',
  bahrain: 'abu-dhabi',
  kuwait: 'abu-dhabi',
  oman: 'abu-dhabi',
  'saudi arabia': 'ankara',
  nigeria: 'abuja',
  ghana: 'abuja',
  "cote d'ivoire": 'abuja',
  'cote d ivoire': 'abuja',
  senegal: 'abuja',
  turkiye: 'ankara',
  turkey: 'ankara',
  azerbaijan: 'ankara',
  pakistan: 'dublin',
};

const COUNTRY_LABEL = {
  india: 'India',
  bangladesh: 'Bangladesh',
  nepal: 'Nepal',
  'sri lanka': 'Sri Lanka',
  china: 'China',
  'hong kong': 'Hong Kong',
  macau: 'Macau',
  mongolia: 'Mongolia',
  uae: 'the United Arab Emirates',
  'united arab emirates': 'the United Arab Emirates',
  qatar: 'Qatar',
  bahrain: 'Bahrain',
  kuwait: 'Kuwait',
  oman: 'Oman',
  'saudi arabia': 'Saudi Arabia',
  nigeria: 'Nigeria',
  ghana: 'Ghana',
  "cote d'ivoire": "Côte d’Ivoire",
  'cote d ivoire': 'Côte d’Ivoire',
  senegal: 'Senegal',
  turkiye: 'Türkiye',
  turkey: 'Türkiye',
  azerbaijan: 'Azerbaijan',
  pakistan: 'Pakistan',
};

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (value) => String(value == null ? '' : value).replace(/[&<>"']/g, (char) => ESCAPES[char]);
const num = (value) => (Number(value) || 0).toLocaleString('en-IE');

function isoDate(year, month, day) {
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return '';
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return '';
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return '';
  return date.toISOString().slice(0, 10);
}

function monthNumber(name) {
  const wanted = String(name || '').toLowerCase().slice(0, 3);
  return MONTHS.findIndex((month) => month.toLowerCase().startsWith(wanted)) + 1;
}

/** A calendar date the visitor typed, as YYYY-MM-DD, or an empty string. */
export function parseDate(value) {
  const text = String(value || '').trim();
  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  if (match) return isoDate(match[1], match[2], match[3]);
  match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  if (match) return isoDate(match[3], match[2], match[1]);
  match = /^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/.exec(text);
  if (match) return isoDate(match[3], monthNumber(match[2]), match[1]);
  match = /^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})$/.exec(text);
  if (match) return isoDate(match[3], monthNumber(match[1]), match[2]);
  return '';
}

/** What the visitor put in the box: a number, a date, a name, or nothing. */
export function classifyQuery(value) {
  const text = String(value || '').trim().slice(0, 120);
  if (!text) return { kind: 'empty', value: '' };
  if (/^(?:irl)?[\s-]*\d{6,12}$/i.test(text)) {
    return { kind: 'number', value: text.replace(/\D/g, '') };
  }
  const date = parseDate(text);
  if (date) return { kind: 'date', value: date };
  return { kind: 'name', value: text };
}

function normaliseName(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’']/g, "'")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function officeForName(value) {
  const wanted = normaliseName(value);
  if (!wanted) return '';
  if (OFFICES[wanted.replace(/ /g, '-')]) return wanted.replace(/ /g, '-');
  const aliases = { 'new delhi': 'new-delhi', 'abu dhabi': 'abu-dhabi' };
  if (aliases[wanted]) return aliases[wanted];
  if (COUNTRY_OFFICE[wanted]) return COUNTRY_OFFICE[wanted];
  if (COUNTRY_OFFICE[wanted.replace(/ /g, '-')]) return COUNTRY_OFFICE[wanted.replace(/ /g, '-')];
  return '';
}

async function loadFreshness(request, env) {
  try {
    const response = await env.ASSETS.fetch(new Request(new URL('/data/freshness.json', request.url)));
    if (response.ok) return await response.json();
  } catch {
    // A missing file is handled by the caller: it says the date is not recorded.
  }
  return { offices: [] };
}

async function loadDecisions(request, env) {
  const { checkDecisionData } = await import('../../api/search.js');
  return checkDecisionData(request, env);
}

function answer(verdict, body, tone = '') {
  return `<div class="check-result${tone ? ` ${tone}` : ''}">
        <p class="check-verdict">${verdict}</p>
        ${body}
        <p class="result-actions"><a class="btn secondary result-dismiss" id="check-answer-dismiss" href="/check#case">Dismiss result</a></p>
      </div>`;
}

function numberAnswer(query, rows, offices) {
  if (!rows.length) {
    return answer('Not in any list yet.',
      `<p><strong>${esc(query)}</strong> is not in the six published lists the tracker holds. That is not a refusal.</p>
        <p>The decision may not be published yet, or another office may hold the file. Read <a href="#missing">what a missing number means</a>.</p>`,
      'is-pending');
  }
  const row = rows[0];
  const office = offices[row.embassy] || OFFICES[row.embassy] || { name: row.embassy, route: '' };
  const route = office.route || OFFICES[row.embassy]?.route || '';
  const officeLink = route ? `<a href="${esc(route)}">${esc(office.name)}</a>` : esc(office.name);
  const report = longDate(row.report_date);
  const more = rows.length > 1
    ? `<p class="small-note">This number also appears in ${rows.length - 1} other office ${rows.length === 2 ? 'list' : 'lists'}: ${rows.slice(1).map((item) => esc((OFFICES[item.embassy] || {}).name || item.embassy)).join(', ')}.</p>`
    : '';
  return answer(`Decided on ${longDate(row.date)}.`,
    `<p><strong>${esc(row.decision)}</strong> &mdash; ${officeLink}. This is the office that holds this application number.${report ? ` Published in the report dated ${report}.` : ''}</p>
      <p class="small-note">This is a published decision, not a live application status.</p>
      ${more}`,
    'is-ok');
}

function dateAnswer(date, decisions) {
  const byOffice = new Map();
  for (const row of decisions) {
    if (String(row.date || '').slice(0, 10) !== date) continue;
    byOffice.set(row.embassy, (byOffice.get(row.embassy) || 0) + 1);
  }
  const total = [...byOffice.values()].reduce((sum, value) => sum + value, 0);
  if (!total) {
    return answer(`${longDate(date)}: no decisions recorded.`,
      `<p>No stored office file holds a decision dated ${longDate(date)}. Offices do not publish every day, so a date with no rows is a publication gap, not a refusal.</p>
        <p><a href="/decisions">See the dates the tracker holds</a> &middot; <a href="/when-are-visa-decisions-published">When offices publish</a></p>`,
      'is-pending');
  }
  const items = OFFICE_ORDER
    .filter((slug) => byOffice.has(slug))
    .map((slug) => `<li><a href="${OFFICES[slug].route}">${OFFICES[slug].name}</a>: ${num(byOffice.get(slug))} ${byOffice.get(slug) === 1 ? 'decision' : 'decisions'}</li>`)
    .join('');
  return answer(`${longDate(date)}: ${num(total)} ${total === 1 ? 'decision' : 'decisions'}.`,
    `<ul class="check-office-list">${items}</ul>
      <p class="small-note">These are decision rows dated ${longDate(date)}, not applications received.</p>
      <p><a href="/decisions">Decisions by date</a> &middot; <a href="/decisions-by-office">Decisions by office</a></p>`,
    'is-ok');
}

function nameAnswer(query, freshness) {
  const slug = officeForName(query);
  if (!slug) {
    return answer(`No office matches &ldquo;${esc(query)}&rdquo;.`,
      `<p>The tracker covers six offices: New Delhi, Beijing, Abu Dhabi, Abuja, Ankara and Dublin. Use the office named on your receipt.</p>
        <p><a href="#office">Find the office by country</a> &middot; <a href="https://www.irishimmigration.ie/visa-offices/" rel="noopener">ISD visa offices</a></p>`,
      'is-pending');
  }
  const office = OFFICES[slug];
  const fresh = ((freshness && freshness.offices) || []).find((item) => item.slug === slug) || {};
  const date = longDate(fresh.report_date);
  const count = Number(fresh.decisions) || 0;
  const country = COUNTRY_OFFICE[normaliseName(query)] === slug ? COUNTRY_LABEL[normaliseName(query)] : '';
  const lead = country
    ? `Applications from ${country} are handled by the ${esc(office.name)} visa office.`
    : `${esc(office.name)} is one of the six Irish visa offices the tracker covers.`;
  return answer(`${country ? `${esc(country)} → ` : ''}${esc(office.name)} visa office.`,
    `<p>${lead}${date ? ` The latest published file is dated ${date}${count ? ` and holds ${num(count)} decisions` : ''}.` : ''}</p>
      <p>This is the office that holds applications in its coverage. The receipt names the office that decides the file.</p>
      <p><a href="${office.route}">Open the ${esc(office.name)} page</a> &middot; <a href="#office">Find the office by country and category</a></p>`,
    'is-ok');
}

/** The answer block for one query, from stored files only. */
export async function checkAnswer(request, env, rawQuery) {
  const query = classifyQuery(rawQuery);
  if (query.kind === 'empty') {
    return '<p class="check-empty">Enter an 8-digit application number, a date, or a country or office name.</p>';
  }
  if (query.kind === 'name') {
    const freshness = await loadFreshness(request, env);
    return nameAnswer(query.value, freshness);
  }
  const { decisions, offices } = await loadDecisions(request, env);
  if (query.kind === 'number') {
    const wanted = String(query.value).replace(/^0+/, '');
    const rows = decisions
      .filter((row) => String(row.number || '').replace(/\D/g, '').replace(/^0+/, '') === wanted)
      .slice(0, 5);
    return numberAnswer(query.value, rows, offices);
  }
  return dateAnswer(query.value, decisions);
}

/** Serve `/check`, with the answer written into the HTML for `?q=`. */
export async function checkPageResponse(request, env) {
  const url = new URL(request.url);
  const raw = String(url.searchParams.get('q') || '').slice(0, 120);
  const asset = await env.ASSETS.fetch(new Request(new URL('/check.html', url), { headers: { Accept: 'text/html' } }));
  if (!asset.ok) return asset;
  let html = await asset.text();
  const answerHtml = await checkAnswer(request, env, raw);
  html = html.replace(
    /(<div id="check-answer"[^>]*>)[\s\S]*?(<\/div>)/,
    (match, open, close) => `${open}${answerHtml}${close}`,
  );
  html = html.replace(
    /(<input[^>]*id="check-q"[^>]*?)( value="[^"]*")?(\s*\/?>)/,
    (match, start, oldValue, end) => `${start}${raw ? ` value="${esc(raw)}"` : ''}${end}`,
  );
  const headers = new Headers(asset.headers);
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('Cache-Control', raw ? 'no-store' : 'public, max-age=0, must-revalidate');
  headers.set('Vary', 'Accept');
  return new Response(request.method === 'HEAD' ? null : html, { status: 200, headers });
}
