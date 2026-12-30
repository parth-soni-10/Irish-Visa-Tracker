import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { compactDate } from '../tools/build/office-seo.mjs';
import { buildGrowthPages } from '../tools/build/growth-pages.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => readFile(path.join(ROOT, file), 'utf8');
const longDate = (value) => new Intl.DateTimeFormat('en-IE', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
}).format(new Date(`${value}T00:00:00Z`));

test('India landing page uses query wording and puts New Delhi data above the intro', async (t) => {
  const temp = await mkdtemp(path.join(tmpdir(), 'iv-india-landing-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  buildGrowthPages({ assetsRootDir: ROOT, outDir: temp });

  const manifest = JSON.parse(await read('data/data_manifest.json'));
  const office = manifest.offices.find((item) => item.slug === 'new-delhi');
  assert.ok(office, 'data_manifest.json must contain New Delhi');
  const number = (value) => Number(value).toLocaleString('en-IE');
  const date = office.report_date;
  const short = compactDate(date);
  const full = longDate(date);
  const html = await readFile(path.join(temp, 'india-visa-decisions.html'), 'utf8');
  const title = html.match(/<title>([^<]+)<\/title>/)?.[1] || '';
  const description = html.match(/<meta name="description" content="([^"]+)"/)?.[1] || '';

  assert.equal(title, `Ireland visa decisions India: ${number(office.decisions)} New Delhi, ${short}`);
  assert.ok(title.length <= 60, `title is ${title.length} characters`);
  assert.ok(description.startsWith('Ireland visa decision India list: '), 'description lacks the India query wording');
  assert.ok(description.includes(`${number(office.decisions)} New Delhi office decisions, ${full}.`), 'description lacks the New Delhi count and date');
  assert.match(description, /No count by nationality\./, 'description lacks the nationality limit');
  assert.match(description, /Not an India count\./, 'description lacks the office-versus-country limit');
  assert.match(description, /Not an approval rate\./, 'description lacks the approval-rate limit');
  assert.ok(description.length <= 155, `description is ${description.length} characters`);

  assert.match(html, /<h1>India visa decisions<\/h1>/);
  assert.match(html, /This India visa decision list shows the latest New Delhi office file for Ireland visa decisions India\./);
  assert.ok(html.includes('not a count for India alone'));
  assert.equal((html.match(/class="status-grid"/g) || []).length, 1, 'India page needs one top status grid');

  const figureAt = html.indexOf('answer-figure');
  const cardsAt = html.indexOf('class="status-grid"');
  const introAt = html.indexOf('class="country-intro"');
  const h2At = html.indexOf('<h2');
  assert.ok(figureAt > 0 && cardsAt > figureAt && introAt > cardsAt && h2At > introAt,
    'New Delhi figures and cards must sit above the intro and sections');
  assert.ok(html.includes(`<strong>${full}</strong>`), 'status cards lack the report date');
  assert.ok(html.includes(`<strong>${number(office.decisions)}</strong>`), 'status cards lack the decision count');
  assert.ok(html.includes(`<strong>${number(office.approved)}</strong>`), 'status cards lack the approved count');
  assert.ok(html.includes(`<strong>${number(office.refused)}</strong>`), 'status cards lack the refused count');
  assert.match(html, /href="\/new-delhi-visa-decisions"/);
  assert.doesNotMatch(html, /\b(?:chance|odds|guarantee)\b/i);
});

test('home page and shared site navigation use plain India visa decisions links', async (t) => {
  const home = await read('index.html');
  const strip = home.match(/<nav class="home-office-strip"[\s\S]*?<\/nav>/);
  assert.ok(strip, 'the home office strip is missing');
  assert.match(strip[0], /<a href="\/india-visa-decisions">India visa decisions<\/a>/);
  assert.match(home, /<p class="office-directory-more"><strong>By country:<\/strong> <a href="\/india-visa-decisions">India visa decisions<\/a>/);

  const temp = await mkdtemp(path.join(tmpdir(), 'iv-india-nav-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  buildGrowthPages({ assetsRootDir: ROOT, outDir: temp });
  const html = await readFile(path.join(temp, 'india-visa-decisions.html'), 'utf8');
  const nav = html.match(/<nav class="sitebar-nav"[\s\S]*?<\/nav>/);
  assert.ok(nav, 'the shared desktop nav is missing');
  assert.match(nav[0], /<a href="\/india-visa-decisions" aria-current="page">India visa decisions<\/a>/);
  assert.match(html, /sitebar-more-panel[\s\S]*?<a href="\/india-visa-decisions" aria-current="page">India visa decisions<\/a>/);
});
