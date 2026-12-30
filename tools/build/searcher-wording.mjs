// Searcher-wording sections built from the saved Search Console query export.
// The query wording and metrics come from the CSV only. The page count, report
// date and checked date come from data_manifest.json and freshness.json.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export const SEARCHER_QUERIES_FILE = 'data/search-console-queries-2026-11-27_2026-12-24.csv';
export const SEARCHER_BASELINE_FILE = 'data/search-console-baseline-2026-12-26.json';

export const SEARCHER_WORDING_PAGES = {
  '/': 'index.html',
  '/dublin-visa-decisions': 'dublin-visa-decisions.html',
  '/nigeria-visa-decisions': 'nigeria-visa-decisions.html',
  '/ankara-visa-decisions': 'ankara-visa-decisions.html',
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const escapeHtml = (value) => String(value)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

const iso = (value) => String(value || '').slice(0, 10);

export function longDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso(value));
  if (!match) return '';
  return `${Number(match[3])} ${MONTHS_FULL[Number(match[2]) - 1]} ${match[1]}`;
}

export function compactDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso(value));
  if (!match) return '';
  return `${Number(match[3])} ${MONTHS[Number(match[2]) - 1]} ${match[1]}`;
}

function parseCsvLine(line) {
  const cells = [];
  let current = '';
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (quoted) {
      if (char === '"') {
        if (line[index + 1] === '"') {
          current += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        current += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      cells.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  cells.push(current);
  return cells;
}

export function parseSearchConsoleCsv(text) {
  const lines = String(text || '').split(/\r?\n/).filter((line) => line.trim());
  if (!lines.length) throw new Error('searcher-wording: query CSV is empty');
  const header = parseCsvLine(lines[0]);
  const expected = ['page_path', 'query', 'clicks', 'impressions', 'ctr', 'position'];
  if (header.length !== expected.length || header.some((name, index) => name !== expected[index])) {
    throw new Error(`searcher-wording: query CSV header must be ${expected.join(',')}`);
  }
  return lines.slice(1).map((line, index) => {
    const cells = parseCsvLine(line);
    if (cells.length !== expected.length) {
      throw new Error(`searcher-wording: query CSV row ${index + 2} has ${cells.length} columns`);
    }
    const [pagePath, query, clicks, impressions, ctr, position] = cells;
    const row = {
      page_path: pagePath.trim(),
      query: query.trim(),
      clicks: Number(clicks),
      impressions: Number(impressions),
      ctr: Number(ctr),
      position: Number(position),
      positionText: position.trim(),
    };
    if (!row.page_path || !row.query || !Number.isFinite(row.clicks) || !Number.isFinite(row.impressions)) {
      throw new Error(`searcher-wording: query CSV row ${index + 2} has invalid values`);
    }
    return row;
  });
}

export function loadSearcherQueries(root = ROOT) {
  const file = path.join(root, SEARCHER_QUERIES_FILE);
  let rows = parseSearchConsoleCsv(fs.readFileSync(file, 'utf8'));
  const baselineFile = path.join(root, SEARCHER_BASELINE_FILE);
  if (fs.existsSync(baselineFile)) {
    const baseline = JSON.parse(fs.readFileSync(baselineFile, 'utf8'));
    const nigeria = baseline.supporting_studies && baseline.supporting_studies.nigeria_2026_11_29_to_2026_12_26;
    const fresh = (Array.isArray(nigeria && nigeria.page_queries) ? nigeria.page_queries : [])
      .map((row) => ({
        page_path: String(row.page_path || '').trim(),
        query: String(row.query || '').trim(),
        clicks: Number(row.clicks),
        impressions: Number(row.impressions),
        ctr: Number(row.ctr),
        position: Number(row.position),
        positionText: String(row.position),
      }))
      .filter((row) => row.page_path === '/nigeria-visa-decisions' && row.query && Number.isFinite(row.clicks) && Number.isFinite(row.impressions));
    if (fresh.length) {
      rows = rows.filter((row) => row.page_path !== '/nigeria-visa-decisions').concat(fresh);
    }
  }
  const byPage = new Map();
  for (const row of rows) {
    if (!byPage.has(row.page_path)) byPage.set(row.page_path, []);
    byPage.get(row.page_path).push(row);
  }
  return { file, rows, byPage };
}

const numberText = (value) => Number(value).toLocaleString('en-IE');
const queryText = (query) => `<strong>${escapeHtml(query)}</strong>`;

function findQuery(rows, pagePath, query) {
  const row = rows.find((entry) => entry.page_path === pagePath && entry.query === query);
  if (!row) throw new Error(`searcher-wording: missing query "${query}" for ${pagePath}`);
  return row;
}

const HTML_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };
const decodeHtmlEntities = (value) => value.replace(/&(amp|lt|gt|quot|#39);/g, (match, name) => HTML_ENTITIES[name]);

function plainText(html) {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

export function searchWordingValues(manifest, freshness, route) {
  const manifestOffices = Array.isArray(manifest && manifest.offices) ? manifest.offices : [];
  const freshOffices = Array.isArray(freshness && freshness.offices) ? freshness.offices : [];
  const slug = route === '/' ? 'new-delhi'
    : route === '/nigeria-visa-decisions' ? 'abuja'
      : route.slice(1).replace(/-visa-decisions$/, '');
  const office = manifestOffices.find((entry) => entry && entry.slug === slug) || {};
  const fresh = freshOffices.find((entry) => entry && entry.slug === slug) || {};
  const count = Number(fresh.decisions ?? office.decisions) || 0;
  const reportDate = iso(fresh.report_date || office.report_date);
  let checkedDate = '';
  if (route === '/') checkedDate = iso((freshness && (freshness.as_of || freshness.generated_at)) || fresh.checked_at || office.fetched_at);
  else if (route === '/nigeria-visa-decisions') checkedDate = iso(fresh.last_attempt_at || fresh.last_success_at || fresh.checked_at || office.fetched_at);
  else checkedDate = iso(fresh.last_success_at || fresh.checked_at || fresh.last_attempt_at || office.fetched_at);
  return { count, reportDate, checkedDate };
}

export function searcherWording({ route, rows, count, reportDate, checkedDate }) {
  const total = Number(count) || 0;
  const report = longDate(reportDate);
  const checked = longDate(checkedDate);
  if (!SEARCHER_WORDING_PAGES[route]) throw new Error(`searcher-wording: unsupported route ${route}`);
  if (total <= 0 || !report || !checked) throw new Error(`searcher-wording: ${route} needs count, reportDate and checkedDate`);
  const countText = numberText(total);
  let heading = 'What people search for';
  let paragraph = '';
  if (route === '/') {
    const today = findQuery(rows, route, 'ireland visa decisions today');
    const tracking = findQuery(rows, route, 'ireland visa tracking weekly decisions');
    const dublin = findQuery(rows, route, 'dublin visa decisions');
    const headingLead = (query) => escapeHtml(query);
    paragraph = `${headingLead('ireland visa decisions today')} had ${numberText(today.clicks)} clicks from ${numberText(today.impressions)} impressions at average position ${escapeHtml(today.positionText)}. ${headingLead('ireland visa tracking weekly decisions')} had ${numberText(tracking.clicks)} clicks from ${numberText(tracking.impressions)} impressions. ${headingLead('dublin visa decisions')} had ${numberText(dublin.clicks)} clicks from ${numberText(dublin.impressions)} impressions. Use Latest official reports or Visa decisions by office for the decision lists. The New Delhi file dated ${report} has ${countText} decisions. Checked ${checked}. This is not an approval rate. People use these words to find weekly updates.`;
  } else if (route === '/dublin-visa-decisions') {
    heading = 'What people search for about Dublin';
    const pakistan = findQuery(rows, route, 'visa decisions ireland pakistan');
    const dublin = findQuery(rows, route, 'visa decisions dublin');
    paragraph = `People search for ${queryText('visa decisions ireland pakistan')}, ${queryText('dublin visa decisions')}, and ${queryText('visa decisions dublin')}. In the latest Search Console pull, ${queryText('visa decisions ireland pakistan')} had ${numberText(pakistan.clicks)} clicks from ${numberText(pakistan.impressions)} impressions at average position ${escapeHtml(pakistan.positionText)}. ${queryText('visa decisions dublin')} had ${numberText(dublin.impressions)} impressions and no clicks. This page uses those words and names the Dublin office. The latest Dublin file is dated ${report} and has ${countText} decisions. Checked ${checked}. Read the decision list in Newest Dublin visa decision list or All Dublin decisions in the stored list. The file records no nationality, so ${countText} is the office count, not a Pakistan-only count. This is not an approval rate.`;
  } else if (route === '/nigeria-visa-decisions') {
    heading = 'What people search for about Abuja';
    const abuja = findQuery(rows, route, 'abuja visa decisions');
    const embassy = findQuery(rows, route, 'irish embassy abuja visa decision');
    const tracking = findQuery(rows, route, 'ireland visa tracking weekly decisions nigeria');
    paragraph = `People search for ${queryText('abuja visa decisions')} and ${queryText('irish embassy abuja visa decision')}. In the latest Search Console pull, ${queryText('abuja visa decisions')} had ${numberText(abuja.impressions)} impressions and no clicks. ${queryText('irish embassy abuja visa decision')} had ${numberText(embassy.impressions)} impressions and no clicks. ${queryText('ireland visa tracking weekly decisions nigeria')} had ${numberText(tracking.impressions)} impressions and ${numberText(tracking.clicks)} click. This page uses those words and names the Abuja office, because the published file is the Abuja office file. The latest Abuja file is dated ${report} and has ${countText} decisions. Checked ${checked}. The decision list is in What the file shows; the Abuja office page holds the weekly update. The file records no nationality, so ${countText} is the office count, not a Nigeria-only count. This is not an approval rate.`;
  } else {
    heading = 'What people search for about Ankara';
    const ankara = findQuery(rows, route, 'ankara visa decisions ireland');
    const short = findQuery(rows, route, 'ankara visa decisions');
    paragraph = `People search for ${queryText('ankara visa decisions ireland')} and ${queryText('ankara visa decisions')}. In the latest Search Console pull, ${queryText('ankara visa decisions ireland')} had ${numberText(ankara.impressions)} impressions and no clicks. ${queryText('ankara visa decisions')} had ${numberText(short.impressions)} impressions and no clicks. This page uses those words and names the Ankara office. The latest Ankara file is dated ${report} and has ${countText} decisions. Checked ${checked}. Read the decision list in Newest Ankara visa decision list. Recent report history shows the weekly updates. The file records no nationality, so ${countText} is the Ankara office count. This is not an approval rate.`;
  }
  const html = `<h2>${escapeHtml(heading)}</h2><p>${paragraph}</p>`;
  const text = plainText(html);
  return { heading, html, text, words: text.split(/\s+/).filter(Boolean).length };
}

export function searcherWordingBlock(options) {
  const { route } = options;
  const { html } = searcherWording(options);
  if (route === '/') return `<section data-searcher-wording="/">${html}</section>`;
  return `    <section id="searcher-wording" data-searcher-wording="${route}">\n      ${html}\n    </section>`;
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

export function injectSearcherWording(options = {}) {
  const assetsRoot = path.resolve(options.assetsRootDir || ROOT);
  const dist = path.resolve(options.distDir || path.join(ROOT, '.pages-dist'));
  const { rows } = loadSearcherQueries(ROOT);
  const manifest = readJson(path.join(assetsRoot, 'data', 'data_manifest.json'), { offices: [] });
  const freshness = readJson(path.join(assetsRoot, 'data', 'freshness.json'), { offices: [] });
  let updated = 0;
  for (const [route, file] of Object.entries(SEARCHER_WORDING_PAGES)) {
    const pagePath = path.join(dist, file);
    if (!fs.existsSync(pagePath)) continue;
    const values = searchWordingValues(manifest, freshness, route);
    const html = fs.readFileSync(pagePath, 'utf8');
    const escapedRoute = route.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(`<section\\b[^>]*data-searcher-wording="${escapedRoute}"[^>]*>[\\s\\S]*?<\\/section>`);
    if (!pattern.test(html)) continue;
    const section = searcherWordingBlock({ route, rows, ...values });
    const next = html.replace(pattern, section);
    if (next !== html) {
      fs.writeFileSync(pagePath, next);
      updated += 1;
    }
  }
  return { updated };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--write')) {
    const assetsIndex = process.argv.indexOf('--assets-root');
    const assetsRootDir = assetsIndex >= 0 ? process.argv[assetsIndex + 1] : ROOT;
    const result = injectSearcherWording({ assetsRootDir, distDir: ROOT });
    console.log(`Searcher wording: ${result.updated} source page(s) updated.`);
  } else {
    console.log('Usage: node tools/build/searcher-wording.mjs --write');
  }
}
