import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { buildListDatesCalendar, listDatesCalendarResponse } from '../functions/_lib/content/_visa-list-dates.js';
import { expectedAfter } from '../shared/publication-schedule.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = 'https://irishvisaupdatetracker.pages.dev';
const AS_OF = new Date('2026-12-14T09:00:00Z');
const AS_OF_ISO = AS_OF.toISOString().slice(0, 10);

const readJson = (file) => JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));

function unfold(text) {
  return String(text).replace(/\r\n[ \t]/g, '').split(/\r\n/);
}

function eventsOf(text) {
  const lines = unfold(text);
  const events = [];
  let current = null;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') current = [];
    else if (line === 'END:VEVENT' && current) {
      events.push(current);
      current = null;
    } else if (current) current.push(line);
  }
  return events;
}

function value(event, name) {
  const line = event.find((item) => item.startsWith(`${name}:`) || item.startsWith(`${name};`));
  return line ? line.slice(line.indexOf(':') + 1) : '';
}

test('the calendar has one event per office with a known next date, and no event for Beijing', () => {
  const reports = readJson('data/reports/index.json');
  const manifest = readJson('data/data_manifest.json');
  const body = buildListDatesCalendar(AS_OF, { reports, manifest, baseUrl: SITE });
  const events = eventsOf(body);

  assert.match(body, /^BEGIN:VCALENDAR/);
  assert.match(body, /VERSION:2\.0/);
  assert.match(body, /PRODID:-\/\/Irish Visa Decision Tracker\/\/Next office list dates\/\/EN/);

  const expectedSlugs = [];
  for (const office of manifest.offices) {
    const slug = office.slug;
    const dates = (reports.offices[slug] || []).map((row) => String(row.report_date).slice(0, 10)).filter(Boolean).sort();
    const expected = expectedAfter(dates.at(-1) || '', slug, AS_OF_ISO);
    const event = events.find((item) => value(item, 'URL').endsWith(`/${slug}-visa-decisions`));
    if (!expected) {
      assert.equal(event, undefined, `${slug} must have no event without a known date`);
      continue;
    }
    expectedSlugs.push(slug);
    assert.ok(event, `${slug} must have an event`);
    const start = value(event, 'DTSTART;VALUE=DATE');
    assert.match(start, /^\d{8}$/, slug);
    assert.equal(`${start.slice(0, 4)}-${start.slice(4, 6)}-${start.slice(6, 8)}`, expected, slug);
    assert.ok(value(event, 'UID'), slug);
    assert.match(value(event, 'DTSTAMP'), /^\d{8}T\d{6}Z$/, slug);
    assert.match(event.find((line) => line.startsWith('SUMMARY:')), new RegExp(office.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.match(value(event, 'SUMMARY'), /next visa list expected/);
    const description = value(event, 'DESCRIPTION');
    assert.match(description, /not a guarantee/i);
    assert.match(description, new RegExp(`${slug}-visa-decisions`));
  }
  assert.equal(events.length, expectedSlugs.length, 'one event per office with a known next date');
  const eventSlugs = events.map((event) => value(event, 'URL').split('/').pop().replace('-visa-decisions', '')).sort();
  assert.deepEqual(eventSlugs, expectedSlugs.sort());
});

test('a missing report date gets no event, never a filled-in date', () => {
  const reports = readJson('data/reports/index.json');
  const manifest = readJson('data/data_manifest.json');
  const missing = { ...reports, offices: { ...reports.offices, abuja: [] } };
  const expectedSlugs = manifest.offices
    .filter((office) => {
      const dates = (missing.offices[office.slug] || [])
        .map((row) => String(row.report_date).slice(0, 10))
        .filter(Boolean)
        .sort();
      return Boolean(expectedAfter(dates.at(-1) || '', office.slug, AS_OF_ISO));
    })
    .map((office) => office.slug);
  const events = eventsOf(buildListDatesCalendar(AS_OF, { reports: missing, manifest, baseUrl: SITE }));
  assert.equal(events.length, expectedSlugs.length);
  assert.equal(expectedSlugs.includes('abuja'), false);
  assert.equal(events.some((event) => value(event, 'URL').endsWith('/abuja-visa-decisions')), false);
});

test('the route serves the calendar with text/calendar', async () => {
  const reports = readJson('data/reports/index.json');
  const manifest = readJson('data/data_manifest.json');
  const env = {
    ASSETS: {
      async fetch(request) {
        const pathname = new URL(request.url).pathname;
        if (pathname === '/data/reports/index.json') return new Response(JSON.stringify(reports));
        if (pathname === '/data/data_manifest.json') return new Response(JSON.stringify(manifest));
        return new Response('missing', { status: 404 });
      },
    },
  };
  const response = await listDatesCalendarResponse(env, new Request('https://tracker.test/visa-list-dates.ics'), AS_OF);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'text/calendar; charset=utf-8');
  const body = await response.text();
  assert.match(body, /BEGIN:VCALENDAR/);
  assert.match(body, /BEGIN:VEVENT/);
});

test('the calendar is not in a sitemap: it is a download, not a page', () => {
  for (const file of ['sitemap.xml', 'sitemap-pages.xml', 'sitemap-index.xml']) {
    if (!fs.existsSync(path.join(ROOT, file))) continue;
    const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
    assert.doesNotMatch(text, /visa-list-dates\.ics/);
  }
});
