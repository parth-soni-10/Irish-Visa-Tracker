import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { buildVisaTracking, summarizeWeek, weekLabel, weekWindow } from '../tools/visa-tracking.mjs';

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

  const built = buildVisaTracking({
    history: { entries: [{ date: '2026-12-07', office: 'new-delhi', report_date: '2026-12-07', decisions: 100 }] },
    offices: [{ slug: 'new-delhi', name: 'New Delhi', route: '/new-delhi-visa-decisions', decisions: 100, report_date: '2026-12-07' }],
    today: '2026-12-12',
  });
  assert.equal(built.rows[0].currentWeek.count, null);
  assert.equal(built.rows[0].currentWeek.days, 1);
  assert.equal(built.currentCount, 0);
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
  assert.match(html, /No weekly count yet\.|Weekly counts for \d of six offices\./);
});
