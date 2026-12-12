import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  buildVisaTracking,
  historyCoverage,
  summarizeWeek,
  weekCell,
  weekLabel,
  weekWindow,
} from '../tools/visa-tracking.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = 'https://irishvisaupdatetracker.pages.dev';
const read = (file) => readFile(path.join(ROOT, file), 'utf8');

test('the visa tracking page is in the sitemap and its snippet fits', async () => {
  const [html, sitemap] = await Promise.all([read('visa-tracking.html'), read('sitemap.xml')]);
  assert.ok(sitemap.includes(`<loc>${SITE}/visa-tracking</loc>`), 'sitemap lacks /visa-tracking');
  const title = html.match(/<title>([\s\S]*?)<\/title>/)?.[1] || '';
  const description = html.match(/<meta name="description" content="([^"]*)"/)?.[1] || '';
  assert.ok(title.length > 0 && title.length <= 60, `title is ${title.length} characters`);
  assert.ok(description.length > 0 && description.length <= 155, `description is ${description.length} characters`);
  assert.match(description, /not an approval rate/i);
});

test('a weekly count is never made from fewer than two recorded days', () => {
  const week = weekWindow('2026-12-12');
  assert.equal(week.start, '2026-12-07');
  assert.equal(week.end, '2026-12-13');
  assert.equal(weekLabel(week), '7–13 December 2026');

  const oneDay = summarizeWeek([{ date: '2026-12-07', office: 'new-delhi', decisions: 100 }], 'new-delhi', week);
  assert.equal(oneDay.enough, false);
  assert.equal(oneDay.count, null);
  assert.equal(oneDay.days, 1);

  const sameDayTwice = summarizeWeek([
    { date: '2026-12-07', office: 'new-delhi', decisions: 100 },
    { date: '2026-12-07', office: 'new-delhi', decisions: 180 },
  ], 'new-delhi', week);
  assert.equal(sameDayTwice.enough, false);
  assert.equal(sameDayTwice.count, null);
  assert.equal(sameDayTwice.days, 1);

  const outsideWeek = summarizeWeek([{ date: '2026-11-30', office: 'new-delhi', decisions: 100 }], 'new-delhi', week);
  assert.equal(outsideWeek.enough, false);
  assert.equal(outsideWeek.count, null);
  assert.equal(outsideWeek.days, 0);

  const twoDays = summarizeWeek([
    { date: '2026-12-07', office: 'new-delhi', decisions: 100 },
    { date: '2026-12-08', office: 'new-delhi', decisions: 180 },
  ], 'new-delhi', week);
  assert.equal(twoDays.enough, true);
  assert.equal(twoDays.count, 80);
  assert.equal(twoDays.days, 2);
  assert.match(weekCell(twoDays), /80 decisions/);

  const fullWeek = summarizeWeek(Array.from({ length: 7 }, (_, index) => ({
    date: `2026-12-${String(7 + index).padStart(2, '0')}`,
    office: 'new-delhi',
    decisions: 100 + index * 10,
  })), 'new-delhi', week);
  assert.equal(fullWeek.enough, true);
  assert.equal(fullWeek.days, 7);
  assert.equal(fullWeek.count, 60);

  assert.match(weekCell(oneDay), /1 day recorded so far/);
  assert.doesNotMatch(weekCell(oneDay), /decisions/);
  assert.match(weekCell(outsideWeek), /No days recorded yet/);
  assert.deepEqual(historyCoverage([
    { date: '2026-12-07', office: 'new-delhi', decisions: 100 },
    { date: '2026-12-08', office: 'new-delhi', decisions: 180 },
    { date: '2026-12-08', office: 'beijing', decisions: 50 },
  ]), { days: 2, first: '2026-12-07', last: '2026-12-08' });
  assert.deepEqual(historyCoverage([]), { days: 0, first: '', last: '' });

  const built = buildVisaTracking({
    history: { entries: [{ date: '2026-12-07', office: 'new-delhi', report_date: '2026-12-07', decisions: 100 }] },
    offices: [{ slug: 'new-delhi', name: 'New Delhi', route: '/new-delhi-visa-decisions', decisions: 100, report_date: '2026-12-07' }],
    today: '2026-12-12',
  });
  assert.equal(built.rows[0].currentWeek.count, null);
  assert.equal(built.rows[0].currentWeek.days, 1);
  assert.equal(built.currentCount, 0);
});

test('a full week compares its first and last day, and an office with no history stays empty', () => {
  const entry = (date, office, decisions) => ({
    date, office, report_date: date, decisions,
  });
  const built = buildVisaTracking({
    history: {
      entries: [
        entry('2026-12-07', 'new-delhi', 100),
        entry('2026-12-08', 'new-delhi', 110),
        entry('2026-12-09', 'new-delhi', 120),
        entry('2026-12-10', 'new-delhi', 130),
        entry('2026-12-11', 'new-delhi', 140),
        entry('2026-12-12', 'new-delhi', 150),
        entry('2026-12-13', 'new-delhi', 160),
        entry('2026-12-08', 'beijing', 50),
        entry('2026-12-10', 'beijing', 80),
        entry('2026-12-12', 'abu-dhabi', 222),
      ],
    },
    offices: [
      { slug: 'new-delhi', name: 'New Delhi', route: '/new-delhi-visa-decisions', decisions: 160, report_date: '2026-12-13' },
      { slug: 'beijing', name: 'Beijing', route: '/beijing-visa-decisions', decisions: 80, report_date: '2026-12-10' },
      { slug: 'abu-dhabi', name: 'Abu Dhabi', route: '/abu-dhabi-visa-decisions', decisions: 222, report_date: '2026-12-11' },
      { slug: 'dublin', name: 'Dublin', route: '/dublin-visa-decisions', decisions: 10, report_date: '2026-12-09' },
    ],
    today: '2026-12-12',
  });
  const row = (slug) => built.rows.find((item) => item.slug === slug);

  assert.equal(row('new-delhi').currentWeek.days, 7);
  assert.equal(row('new-delhi').currentWeek.count, 60);
  assert.equal(row('beijing').currentWeek.days, 2);
  assert.equal(row('beijing').currentWeek.count, 30);
  assert.match(weekCell(row('beijing').currentWeek), /30 decisions/);

  assert.equal(row('abu-dhabi').currentWeek.days, 1);
  assert.equal(row('abu-dhabi').currentWeek.count, null);
  assert.match(weekCell(row('abu-dhabi').currentWeek), /1 day recorded so far/);
  assert.doesNotMatch(weekCell(row('abu-dhabi').currentWeek), /decisions/);

  assert.equal(row('dublin').currentWeek.days, 0);
  assert.equal(row('dublin').currentWeek.count, null);
  assert.equal(row('dublin').latest.decisions, 10);
  assert.match(weekCell(row('dublin').currentWeek), /No days recorded yet/);

  assert.equal(row('new-delhi').previousWeek.days, 0);
  assert.deepEqual(built.coverage, { days: 7, first: '2026-12-07', last: '2026-12-13' });

  const withoutBuildDate = buildVisaTracking({
    history: { entries: [entry('2026-12-10', 'new-delhi', 130)] },
    offices: [{ slug: 'new-delhi', name: 'New Delhi', route: '/new-delhi-visa-decisions', decisions: 130, report_date: '2026-12-10' }],
  });
  assert.equal(withoutBuildDate.today, '2026-12-10');
  assert.deepEqual(withoutBuildDate.current, weekWindow('2026-12-10'));
});

test('the visa tracking page links every office and country and uses no banned word', async () => {
  const html = await read('visa-tracking.html');
  assert.doesNotMatch(html, /\b(?:chance|odds|guarantee)\b/i);
  assert.match(html, /not an approval rate/i);
  assert.match(html, /The weekly comparison fills in as each day is recorded\./);
  for (const route of [
    '/new-delhi-visa-decisions',
    '/beijing-visa-decisions',
    '/abu-dhabi-visa-decisions',
    '/abuja-visa-decisions',
    '/ankara-visa-decisions',
    '/dublin-visa-decisions',
    '/india-visa-decisions',
    '/bangladesh-visa-decisions',
    '/nepal-visa-decisions',
    '/sri-lanka-visa-decisions',
    '/nigeria-visa-decisions',
    '/south-africa-visa-decisions',
  ]) {
    assert.ok(html.includes(`href="${route}"`), `missing ${route}`);
  }
  assert.doesNotMatch(html, /href="\/pakistan-visa-decisions"/);
  assert.match(html, /too short to say anything about Pakistan/);
  assert.match(html, /id="by-country"/);
  assert.match(html, /id="history-coverage"/);
  assert.match(html, /Weekly figures get more useful as days are added\./);
  assert.match(html, /No weekly count yet\.|Weekly counts for \d of six offices\./);
});
