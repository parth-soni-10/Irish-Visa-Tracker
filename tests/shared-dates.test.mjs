/**
 * One date formatter, one office-name lookup.
 *
 * The old copies are kept here as the reference. Every office, every day in the
 * range, and each office's published report date must print the same text with
 * the shared formatter as they did with the copy the module used to carry.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { longDate } from '../shared/dates.js';
import { officeName } from '../shared/office-names.js';
import { PUBLICATION_SCHEDULES } from '../shared/publication-schedule.js';
import { DEFAULT_SITE_ORIGIN, siteOrigin } from '../tools/build/site-config.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const manifest = JSON.parse(readFileSync(path.join(ROOT, 'data', 'data_manifest.json'), 'utf8'));
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];

// tools/data/freshness.mjs, tools/qa/verify-data-invariants.mjs and the answer pages.
function oldPrefixDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || ''));
  if (!match) return '';
  return `${Number(match[3])} ${MONTHS[Number(match[2]) - 1]} ${match[1]}`;
}

// tools/build/monthly-pages.mjs, tools/build/social-cards.mjs and five more.
function oldStrictDate(iso) {
  const raw = String(iso || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return '';
  const [year, month, day] = raw.split('-');
  return `${Number(day)} ${MONTHS[Number(month) - 1]} ${year}`;
}

// tools/build/insight-pages.mjs.
function oldInsightDate(iso) {
  const [year, month, day] = String(iso || '').slice(0, 10).split('-');
  const name = MONTHS[Number(month) - 1];
  return year && name && day ? `${Number(day)} ${name} ${year}` : '';
}

// functions/_lib/content/new-lists-feed.js.
const OLD_INTL = new Intl.DateTimeFormat('en-IE', {
  day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
});
function oldFeedDate(value) {
  const date = new Date(`${String(value).slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? String(value) : OLD_INTL.format(date);
}

function eachDay(from, to) {
  const days = [];
  for (let time = Date.parse(`${from}T00:00:00Z`); time <= Date.parse(`${to}T00:00:00Z`); time += 86400000) {
    days.push(new Date(time).toISOString().slice(0, 10));
  }
  return days;
}

test('the shared date formatter matches every old copy for every office and day', () => {
  const days = eachDay('2024-01-01', '2027-12-31');
  const reportDates = (manifest.offices || []).map((office) => office.report_date).filter(Boolean);
  for (const office of manifest.offices || []) {
    assert.ok(office.slug, 'every office has a slug');
    for (const day of days) {
      assert.equal(longDate(day), oldPrefixDate(day), `${office.slug} ${day} prefix copy`);
      assert.equal(longDate(day), oldStrictDate(day), `${office.slug} ${day} strict copy`);
      assert.equal(longDate(day), oldInsightDate(day), `${office.slug} ${day} insight copy`);
      assert.equal(longDate(day), oldFeedDate(day), `${office.slug} ${day} feed copy`);
    }
  }
  for (const day of reportDates) {
    assert.equal(longDate(day), oldStrictDate(day), `published report date ${day}`);
    assert.equal(longDate(`${day}T00:00:00Z`), oldStrictDate(day), `timestamp ${day}`);
  }
});

test('the shared date formatter keeps the empty answer for a value that is not a date', () => {
  for (const value of ['', null, undefined, 'not a date', '2026-13-01', '2026-00-10', '13-12-2026']) {
    assert.equal(longDate(value), '', String(value));
  }
});

test('the shared office-name lookup agrees with both calendar copies', () => {
  const oldCalendarName = (slug) => (
    (manifest.offices || []).find((office) => office.slug === slug)?.name
    || PUBLICATION_SCHEDULES[slug].name
    || slug
  );
  const oldVisaListName = (slug) => (
    (manifest.offices || []).find((office) => office.slug === slug)?.name
    || (PUBLICATION_SCHEDULES[slug] && PUBLICATION_SCHEDULES[slug].name)
    || slug
  );
  for (const office of manifest.offices || []) {
    assert.equal(officeName(office.slug, manifest), office.name, office.slug);
    assert.equal(officeName(office.slug, manifest), oldCalendarName(office.slug), office.slug);
    assert.equal(officeName(office.slug, manifest), oldVisaListName(office.slug), office.slug);
  }
  assert.equal(officeName('new-delhi', {}), PUBLICATION_SCHEDULES['new-delhi'].name);
  assert.equal(officeName('not-an-office', manifest), 'not-an-office');
});

test('an invalid SITE_ORIGIN fails with one clear line', () => {
  for (const bad of [
    'http://example.ie',
    'https://example.ie/path',
    'https://example.ie?q=1',
    'https://example.ie#top',
    'https://user:pass@example.ie',
    'example.ie',
  ]) {
    assert.throws(() => siteOrigin({ SITE_ORIGIN: bad }), /^Error: SITE_ORIGIN /, bad);
  }
});

test('no SITE_ORIGIN keeps the pages.dev origin', () => {
  assert.equal(siteOrigin({}), DEFAULT_SITE_ORIGIN);
  assert.equal(siteOrigin({ SITE_ORIGIN: '' }), DEFAULT_SITE_ORIGIN);
  assert.equal(siteOrigin({ SITE_ORIGIN: '   ' }), DEFAULT_SITE_ORIGIN);
  assert.equal(siteOrigin({ SITE_ORIGIN: 'https://example.ie/' }), 'https://example.ie');
});
