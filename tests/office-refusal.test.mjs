/**
 * The refusal rate on each office page is built from the stored latest list.
 *
 *   node --test tests/office-refusal.test.mjs
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import { MIN_REFUSAL_SAMPLE, monthLabel, refusalFigure } from '../tools/build/office-refusal.mjs';
import { officeDescription, officeTitle } from '../tools/build/office-seo.mjs';

const ROOT = new URL('../', import.meta.url);

const PAGES = {
  'new-delhi': 'new-delhi-visa-decisions.html',
  beijing: 'beijing-visa-decisions.html',
  'abu-dhabi': 'abu-dhabi-visa-decisions.html',
  abuja: 'abuja-visa-decisions.html',
  ankara: 'ankara-visa-decisions.html',
  dublin: 'dublin-visa-decisions.html',
};

const escapeRegExp = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

test('the report month is the month of the report date', () => {
  assert.equal(monthLabel('2026-12-10'), 'December 2026');
  assert.equal(monthLabel('2026-01-02'), 'January 2026');
  assert.equal(monthLabel(''), '');
});

test('a list above the floor gets a firm rate, its month and its count', () => {
  const refusal = refusalFigure({
    slug: 'new-delhi',
    decisions: 46384,
    refused: 7567,
    latest: '2026-12-10',
  });
  assert.equal(refusal.firm, true);
  assert.equal(refusal.rateText, '16.3%');
  assert.equal(refusal.month, 'December 2026');
  assert.match(refusal.line, /46,384 decisions, 7,567 refused — 16\.3%/);
  assert.match(refusal.sample, /Based on 46,384 decisions in the latest list/);
});

test('a list below the floor says so and names the count it rests on', () => {
  const refusal = refusalFigure({
    slug: 'dublin',
    decisions: 10,
    refused: 8,
    latest: '2026-12-09',
  });
  assert.equal(refusal.firm, false);
  assert.equal(refusal.rateText, 'Too few to say');
  assert.match(refusal.sample, /Based on 10 decisions — too few/);
  assert.match(refusal.line, /too few to state a rate/);
  assert.doesNotMatch(refusal.line, /\d+(?:\.\d+)?%/);
});

test('the floor is 50 decisions', () => {
  const atFloor = refusalFigure({ slug: 'ankara', decisions: MIN_REFUSAL_SAMPLE, refused: 25, latest: '2026-12-06' });
  const below = refusalFigure({ slug: 'ankara', decisions: MIN_REFUSAL_SAMPLE - 1, refused: 25, latest: '2026-12-06' });
  assert.equal(atFloor.firm, true);
  assert.equal(below.firm, false);
});

test('the title and description lead with the office query and keep the warning', () => {
  assert.equal(
    officeTitle('new-delhi', '2026-12-10', 46384, 7567),
    'Ireland visa decision New Delhi: 46,384 decisions, 10 Dec',
  );
  const firm = officeDescription('new-delhi', '2026-12-10', 46384, 38817, 7567);
  assert.match(firm, /^Ireland visa decision New Delhi: 46,384 decisions, 38,817 approved, 7,567 refused, 10 December 2026\./);
  assert.match(firm, /Ireland visa decisions Delhi\./);
  assert.match(firm, /Not an approval rate\./);
  assert.ok(firm.length <= 155, `description is ${firm.length} characters`);

  const small = officeDescription('dublin', '2026-12-09', 10, 2, 8);
  assert.match(small, /^Ireland visa decisions Dublin: 10 decisions in the 9 December 2026 official file, 2 approved and 8 refused\./);
  assert.match(small, /Not an approval rate\./);
  assert.ok(small.length <= 160, `description is ${small.length} characters`);
});

test('a cumulative file says the rate is not the report month alone', () => {
  const delhi = refusalFigure({ slug: 'new-delhi', decisions: 46384, refused: 7567, latest: '2026-12-10' });
  assert.match(delhi.scope, /cumulative/);
  assert.match(delhi.scope, /not December alone/);
  const dublin = refusalFigure({ slug: 'dublin', decisions: 10, refused: 8, latest: '2026-12-09' });
  assert.match(dublin.scope, /not a monthly count/);
});

test('every office page shows the block in the first screen with the stored counts', async () => {
  const freshness = JSON.parse(await readFile(new URL('data/freshness.json', ROOT), 'utf8'));
  assert.equal(freshness.offices.length, Object.keys(PAGES).length);
  for (const office of freshness.offices) {
    const file = PAGES[office.slug];
    assert.ok(file, `${office.slug} has no office page`);
    const html = await readFile(new URL(file, ROOT), 'utf8');
    const marker = html.indexOf('<!-- first-paint:end -->');
    assert.ok(marker > -1, `${file} has no first-paint marker`);
    const firstPaint = html.slice(0, marker);
    const refusal = refusalFigure({
      slug: office.slug,
      decisions: office.decisions,
      refused: office.refused,
      latest: office.report_date,
    });

    assert.match(firstPaint, /<section class="office-refusal"/, `${file}: refusal block is not in the first screen`);
    assert.match(
      firstPaint,
      new RegExp(`data-office="refusal-rate"[^>]*>${escapeRegExp(refusal.rateText)}<`),
      `${file}: refusal rate does not match the stored list`,
    );
    assert.match(
      firstPaint,
      new RegExp(`data-office="refusal-month"[^>]*>${escapeRegExp(refusal.month)}<`),
      `${file}: report month is missing`,
    );
    assert.match(
      firstPaint,
      new RegExp(`data-office="refusal-line"[^>]*>${escapeRegExp(refusal.line)}<`),
      `${file}: the first line of text does not carry the rate`,
    );
    assert.match(
      firstPaint,
      new RegExp(`data-office="refusal-sample"[^>]*>${escapeRegExp(refusal.sample)}<`),
      `${file}: the sample size is missing`,
    );
    assert.match(firstPaint, /Not an approval rate\./, `${file}: warning is missing`);
    assert.match(firstPaint, /not the chance that a person is refused/, `${file}: meaning is missing`);

    const title = (html.match(/<title>([^<]*)<\/title>/) || [])[1] || '';
    assert.equal(
      title,
      officeTitle(office.slug, office.report_date, office.decisions, office.refused),
      `${file}: title is not the office query title`,
    );
  }
});
