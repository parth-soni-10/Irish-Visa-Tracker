import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  SEARCHER_QUERIES_FILE,
  SEARCHER_WORDING_PAGES,
  compactDate,
  loadSearcherQueries,
  longDate,
  searchWordingValues,
  searcherWording,
} from '../tools/build/searcher-wording.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const readJson = (file) => JSON.parse(read(file));
const manifest = readJson('data/data_manifest.json');
const freshness = readJson('data/freshness.json');
const { rows } = loadSearcherQueries(ROOT);
const ROUTES = Object.keys(SEARCHER_WORDING_PAGES);

const escapeRegExp = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function sectionHtml(file, route) {
  const html = read(file);
  const pattern = new RegExp(`<section[^>]*data-searcher-wording="${escapeRegExp(route)}"[^>]*>([\\s\\S]*?)<\\/section>`);
  const match = html.match(pattern);
  assert.ok(match, `${file}: missing searcher-wording section for ${route}`);
  return match[1];
}

const HTML_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };
const decodeHtmlEntities = (value) => value.replace(/&(amp|lt|gt|quot|#39);/g, (match, name) => HTML_ENTITIES[name]);

function textOf(html) {
  return decodeHtmlEntities(html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

const numberText = (value) => Number(value).toLocaleString('en-IE');

test('the saved query export and Nigeria baseline have 119 rows across the four pages with query rows', () => {
  const file = path.join(ROOT, SEARCHER_QUERIES_FILE);
  assert.ok(fs.existsSync(file), `missing query export ${SEARCHER_QUERIES_FILE}`);
  assert.equal(rows.length, 119);
  assert.deepEqual(
    Object.fromEntries(ROUTES.map((route) => [route, rows.filter((row) => row.page_path === route).length])),
    {
      '/': 51,
      '/dublin-visa-decisions': 27,
      '/nigeria-visa-decisions': 31,
      '/ankara-visa-decisions': 10,
    },
  );
  const quoted = rows.find((row) => row.query === 'visa decisions ireland, india');
  assert.ok(quoted, 'the quoted comma query must parse as one row');
  assert.equal(quoted.page_path, '/');
  assert.equal(quoted.impressions, 135);
});

test('searcher sections use real query wording, page data, stay 80 to 150 words and keep the limit', () => {
  for (const route of ROUTES) {
    const values = searchWordingValues(manifest, freshness, route);
    const expected = searcherWording({ route, rows, ...values });
    const text = textOf(sectionHtml(SEARCHER_WORDING_PAGES[route], route));
    assert.equal(text, expected.text, `${route}: source section does not match the data-driven section`);
    const words = text.split(/\s+/).filter(Boolean).length;
    assert.ok(words >= 80 && words <= 150, `${route}: section is ${words} words`);
    assert.ok(text.includes(numberText(values.count)), `${route}: section lacks the page count`);
    assert.ok(text.includes(longDate(values.checkedDate)), `${route}: section lacks the checked date`);
    assert.ok(text.includes(longDate(values.reportDate)), `${route}: section lacks the report date`);
    assert.match(text, /not an approval rate/i, `${route}: section lacks the limit note`);
    assert.doesNotMatch(text, /\b(?:chance|odds|guarantee)\b/i, `${route}: section makes a promise`);
  }
  const checks = {
    '/': [/ireland visa decisions today/i, /ireland visa tracking weekly decisions/i, /Latest official reports/, /Visa decisions by office/],
    '/dublin-visa-decisions': [/visa decisions ireland pakistan/i, /visa decisions dublin/i, /Dublin office/, /Newest Dublin visa decision list/],
    '/nigeria-visa-decisions': [/abuja visa decisions/i, /irish embassy abuja visa decision/i, /Abuja office/, /What the file shows/],
    '/ankara-visa-decisions': [/ankara visa decisions ireland/i, /Ankara office/, /Newest Ankara visa decision list/],
  };
  for (const [route, patterns] of Object.entries(checks)) {
    const text = textOf(sectionHtml(SEARCHER_WORDING_PAGES[route], route));
    for (const pattern of patterns) assert.match(text, pattern, `${route}: missing ${pattern}`);
  }
});

test('every number in each searcher section exists in the query export or page data', () => {
  for (const route of ROUTES) {
    const values = searchWordingValues(manifest, freshness, route);
    const text = textOf(sectionHtml(SEARCHER_WORDING_PAGES[route], route));
    const allowed = new Set();
    const allow = (value) => {
      if (value === null || value === undefined || value === '') return;
      allowed.add(String(value));
      if (Number.isFinite(Number(value))) allowed.add(numberText(value));
    };
    for (const row of rows.filter((entry) => entry.page_path === route)) {
      allow(row.clicks);
      allow(row.impressions);
      allow(row.positionText);
    }
    allow(values.count);
    for (const date of [values.reportDate, values.checkedDate]) {
      const parts = date.split('-');
      allow(Number(parts[2]));
      allow(parts[0]);
    }
    const tokens = text.match(/\d[\d,]*(?:\.\d+)?/g) || [];
    assert.ok(tokens.length > 0, `${route}: section has no data numbers`);
    for (const token of tokens) {
      assert.ok(allowed.has(token), `${route}: number ${token} is not in the query export or page data`);
    }
  }
});

test('searcher sections follow changed page data and keep the same search wording', () => {
  for (const route of ROUTES) {
    const current = searchWordingValues(manifest, freshness, route);
    const section = searcherWording({
      route,
      rows,
      count: 2468,
      reportDate: '2027-02-05',
      checkedDate: '2027-02-07',
    });
    assert.ok(section.words >= 80 && section.words <= 150, `${route}: changed fixture is ${section.words} words`);
    assert.match(section.text, /2,468/, `${route}: changed count missing`);
    assert.match(section.text, /5 February 2027/, `${route}: changed report date missing`);
    assert.match(section.text, /7 February 2027/, `${route}: changed checked date missing`);
    assert.match(section.text, /not an approval rate/i, `${route}: changed fixture lost the limit note`);
    assert.doesNotMatch(section.text, new RegExp(`${escapeRegExp(numberText(current.count))} decisions`), `${route}: changed fixture kept the old count`);
  }
});

test('searcher sections are only added to the four pages with query rows and keep page counts unchanged', () => {
  assert.deepEqual(ROUTES.sort(), [
    '/',
    '/ankara-visa-decisions',
    '/dublin-visa-decisions',
    '/nigeria-visa-decisions',
  ].sort());
  for (const file of ['beijing-visa-decisions.html', 'abu-dhabi-visa-decisions.html', 'abuja-visa-decisions.html', 'new-delhi-visa-decisions.html']) {
    assert.doesNotMatch(read(file), /data-searcher-wording/, `${file}: section added without query rows`);
  }
  const counts = {
    '/': { slug: 'new-delhi', file: 'index.html' },
    '/dublin-visa-decisions': { slug: 'dublin', file: 'dublin-visa-decisions.html' },
    '/nigeria-visa-decisions': { slug: 'abuja', file: 'nigeria-visa-decisions.html' },
    '/ankara-visa-decisions': { slug: 'ankara', file: 'ankara-visa-decisions.html' },
  };
  for (const [route, { slug, file }] of Object.entries(counts)) {
    const office = manifest.offices.find((entry) => entry.slug === slug);
    const fresh = freshness.offices.find((entry) => entry.slug === slug);
    assert.ok(office && fresh, `${route}: missing office data`);
    assert.equal(office.decisions, fresh.decisions, `${route}: manifest and freshness counts disagree`);
    const text = textOf(sectionHtml(file, route));
    assert.ok(text.includes(`has ${numberText(office.decisions)} decisions`), `${route}: section count differs from the page count`);
    if (file === 'nigeria-visa-decisions.html') {
      assert.match(read(file), new RegExp(`<strong>${escapeRegExp(numberText(office.decisions))} decisions</strong>`), `${file}: existing page count changed`);
    } else if (file !== 'index.html') {
      assert.match(read(file), new RegExp(`data-office="decisions"[^>]*>${escapeRegExp(numberText(office.decisions))}<`), `${file}: existing page count changed`);
    }
  }
});
