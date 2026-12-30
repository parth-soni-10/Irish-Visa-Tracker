import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { buildGrowthPages } from '../tools/build/growth-pages.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => readFile(path.join(ROOT, file), 'utf8');
const readJson = async (file) => JSON.parse(await read(file));
const longDate = (value) => new Intl.DateTimeFormat('en-IE', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
}).format(new Date(`${value}T00:00:00Z`));

test('the published files record outcomes, not nationality', async () => {
  const rows = await readJson('data/visa_decisions.json');
  assert.deepEqual(rows[0], ['2026-07-12', '48850812', 'Approved']);
  assert.equal(rows[0].length, 3);

  const office = await readJson('data/embassy-new-delhi.json');
  assert.deepEqual(Object.keys(office.decisions[0]), ['date', 'number', 'decision', 'embassy', 'date_basis']);
  assert.equal(Object.hasOwn(office.decisions[0], 'nationality'), false);
  assert.equal(Object.hasOwn(office.decisions[0], 'country'), false);
  assert.deepEqual([...new Set(rows.filter((row) => ['Approved', 'Refused'].includes(row[2])).map((row) => row[2]))].sort(), ['Approved', 'Refused']);
  assert.ok(rows.some((row) => row[2] === "Visa office didn't upload any file."), 'notice rows are part of the stored history');
});

test('country and approval pages use only published figures and carry the required limits', async (t) => {
  const temp = await mkdtemp(path.join(tmpdir(), 'iv-country-pages-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  buildGrowthPages({ assetsRootDir: ROOT, outDir: temp });

  const manifest = await readJson('data/data_manifest.json');
  const newDelhiOffice = manifest.offices.find((office) => office.slug === 'new-delhi');
  const abujaOffice = manifest.offices.find((office) => office.slug === 'abuja');
  const dublinOffice = manifest.offices.find((office) => office.slug === 'dublin');
  assert.ok(newDelhiOffice, 'data_manifest.json must contain New Delhi');
  assert.ok(abujaOffice, 'data_manifest.json must contain Abuja');
  assert.ok(dublinOffice, 'data_manifest.json must contain Dublin');
  const number = (value) => Number(value).toLocaleString('en-IE');
  const pages = {
    '/india-visa-decisions': 'india-visa-decisions.html',
    '/bangladesh-visa-decisions': 'bangladesh-visa-decisions.html',
    '/pakistan-visa-decisions': 'pakistan-visa-decisions.html',
    '/nepal-visa-decisions': 'nepal-visa-decisions.html',
    '/sri-lanka-visa-decisions': 'sri-lanka-visa-decisions.html',
    '/nigeria-visa-decisions': 'nigeria-visa-decisions.html',
    '/south-africa-visa-decisions': 'south-africa-visa-decisions.html',
    '/approval-list': 'approval-list.html',
  };
  const expected = {
    '/india-visa-decisions': [number(newDelhiOffice.decisions), longDate(newDelhiOffice.report_date), 'New Delhi', 'not a count for India alone'],
    '/bangladesh-visa-decisions': [number(dublinOffice.decisions), longDate(dublinOffice.report_date), 'Dublin', 'not a count for Bangladesh alone'],
    '/pakistan-visa-decisions': [number(dublinOffice.decisions), longDate(dublinOffice.report_date), 'Dublin', 'not a count for Pakistan alone'],
    '/nepal-visa-decisions': [number(newDelhiOffice.decisions), longDate(newDelhiOffice.report_date), 'New Delhi', 'not a count for Nepal alone'],
    '/sri-lanka-visa-decisions': [number(newDelhiOffice.decisions), longDate(newDelhiOffice.report_date), 'New Delhi', 'not a count for Sri Lanka alone'],
    '/nigeria-visa-decisions': [number(abujaOffice.decisions), longDate(abujaOffice.report_date), 'Abuja', 'not a count for Nigeria alone'],
    '/south-africa-visa-decisions': ['No country figure', 'do not record nationality'],
    '/approval-list': [number(newDelhiOffice.decisions), number(newDelhiOffice.approved), number(newDelhiOffice.refused), longDate(newDelhiOffice.report_date), 'not an approval list'],
  };

  for (const [route, file] of Object.entries(pages)) {
    const html = await readFile(path.join(temp, file), 'utf8');
    const title = html.match(/<title>([^<]+)<\/title>/)?.[1] || '';
    const description = html.match(/<meta name="description" content="([^"]+)"/)?.[1] || '';
    assert.ok(title.length > 0 && title.length <= 60, `${route} title is ${title.length} characters`);
    assert.ok(description.length > 0 && description.length <= 155, `${route} description is ${description.length} characters`);
    assert.match(description, /not an approval rate/i, `${route} description lacks the limit`);
    for (const text of expected[route]) {
      assert.ok(html.includes(text), `${route} lacks ${text}`);
    }
    assert.match(html, /not an approval rate or a promise of an outcome/i, `${route} lacks the outcome disclaimer`);
    assert.doesNotMatch(html, /\b(?:chance|odds|guarantee)\b/i, `${route} uses a banned word`);
    const figureAt = html.indexOf('answer-figure');
    const h2At = html.indexOf('<h2');
    assert.ok(figureAt > 0 && (h2At === -1 || figureAt < h2At), `${route} figure is not in the first answer block`);
  }

  for (const country of ['Nepal', 'Sri Lanka']) {
    const slug = country.toLowerCase().replace(' ', '-');
    const html = await readFile(path.join(temp, `${slug}-visa-decisions.html`), 'utf8');
    assert.match(
      html,
      new RegExp(`<h1>New Delhi visa decisions for ${country}</h1>`),
      `${country} heading is not about the office`,
    );
    assert.match(
      html,
      new RegExp(`This page is about the New Delhi office, which serves ${country}\\. It is not a count of applicants from ${country}\\.`),
      `${country} page lacks the office-scope sentence`,
    );
    assert.doesNotMatch(
      html,
      new RegExp(`${country}(?:'s)? approval rate`, 'i'),
      `${country} page claims a national approval rate`,
    );
    assert.doesNotMatch(html, /\d+(?:\.\d+)?%/, `${country} page invents a percentage`);
  }

  for (const country of ['Bangladesh', 'Pakistan']) {
    const slug = country.toLowerCase();
    const html = await readFile(path.join(temp, `${slug}-visa-decisions.html`), 'utf8');
    assert.match(html, new RegExp(`<h1>${country} visa decisions</h1>`), `${country} heading is missing`);
    assert.ok(html.includes(`Applications from ${country} are decided at the Irish Embassy in Dublin, not in a local office.`), `${country} page lacks the Dublin office statement`);
    assert.ok(html.includes('href="/dublin-visa-decisions"'), `${country} page lacks the Dublin office link`);
    assert.doesNotMatch(html, new RegExp(`${country}(?:'s)? approval rate`, 'i'), `${country} page claims a national approval rate`);
    assert.doesNotMatch(html, /\d+(?:\.\d+)?%/, `${country} page invents a percentage`);
  }

  const india = await readFile(path.join(temp, 'india-visa-decisions.html'), 'utf8');
  assert.ok(india.includes(`<time datetime="${newDelhiOffice.report_date}">${longDate(newDelhiOffice.report_date)}</time>`), 'India page lacks the file date');
  assert.match(india, /not a count for India alone/, 'India page implies a country-only count');
  const southAfrica = await readFile(path.join(temp, 'south-africa-visa-decisions.html'), 'utf8');
  assert.doesNotMatch(southAfrica, /\b\d[\d,]* (?:decisions|applications)\b/, 'South Africa page invents a count');

  assert.equal(
    existsSync(path.join(temp, 'pakistan-visa-decisions.html')),
    true,
    'Pakistan must have a country page',
  );

  const home = await read('index.html');
  const guide = await readFile(path.join(temp, 'how-to-read-irish-visa-decision-list.html'), 'utf8');
  const tracking = await readFile(path.join(ROOT, '.pages-dist', 'check.html'), 'utf8');
  const sitemap = await read('sitemap.xml');
  for (const route of Object.keys(pages)) {
    assert.ok(home.includes(`href="${route}"`), `home does not link ${route}`);
    assert.ok(guide.includes(`href="${route}"`), `guide does not link ${route}`);
    assert.ok(sitemap.includes(`<loc>https://irishvisaupdatetracker.pages.dev${route}</loc>`), `sitemap lacks ${route}`);
  }
  for (const route of ['/bangladesh-visa-decisions', '/nepal-visa-decisions', '/sri-lanka-visa-decisions']) {
    assert.ok(tracking.includes(`href="${route}"`), `visa tracking does not link ${route}`);
  }
  for (const html of [home, guide, tracking]) {
    assert.match(html, /Applications from Pakistan and Bangladesh are decided at the Irish Embassy in Dublin\./, 'country list lacks the Dublin country note');
    assert.ok(html.includes('href="/pakistan-visa-decisions"'), 'country list lacks the Pakistan page link');
  }

  const redirects = await read('_redirects');
  assert.doesNotMatch(redirects, /\/pakistan-visa-decisions(?:\\.html)? \/check#by-country 301/);
  const router = await read('functions/_lib/core/_router-shared.js');
  assert.doesNotMatch(router, /\["\/pakistan-visa-decisions(?:\.html)?", "\/check#by-country"\]/);
});

test('country pages and the approval list use the latest office date for dateModified', async (t) => {
  const temp = await mkdtemp(path.join(tmpdir(), 'iv-country-dates-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  buildGrowthPages({ assetsRootDir: ROOT, outDir: temp });

  const manifest = await readJson('data/data_manifest.json');
  const contentDates = await readJson('data/content-dates.json');
  const reportDate = (slug) => String(manifest.offices.find((office) => office.slug === slug).report_date).slice(0, 10);
  const newDelhiDate = reportDate('new-delhi');
  const abujaDate = reportDate('abuja');
  const dublinDate = reportDate('dublin');
  const cases = [
    ['india-visa-decisions.html', newDelhiDate],
    ['bangladesh-visa-decisions.html', dublinDate],
    ['pakistan-visa-decisions.html', dublinDate],
    ['nepal-visa-decisions.html', newDelhiDate],
    ['sri-lanka-visa-decisions.html', newDelhiDate],
    ['nigeria-visa-decisions.html', abujaDate],
    ['approval-list.html', newDelhiDate],
    ['south-africa-visa-decisions.html', contentDates.pages['/south-africa-visa-decisions']],
  ];
  for (const [file, expected] of cases) {
    const html = await readFile(path.join(temp, file), 'utf8');
    const jsonLd = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
    assert.equal(jsonLd.datePublished, '2026-12-12', `${file}: datePublished changed`);
    assert.equal(jsonLd.dateModified, expected, `${file}: dateModified is not the latest office date`);
  }
});

test('Nepal and Sri Lanka pages follow the New Delhi file and claim no national rate', async (t) => {
  const temp = await mkdtemp(path.join(tmpdir(), 'iv-country-file-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  buildGrowthPages({ assetsRootDir: ROOT, outDir: temp });

  const manifest = await readJson('data/data_manifest.json');
  const office = manifest.offices.find((entry) => entry.slug === 'new-delhi');
  assert.ok(office, 'data_manifest.json must contain New Delhi');
  const count = Number(office.decisions).toLocaleString('en-IE');
  const approved = Number(office.approved).toLocaleString('en-IE');
  const refused = Number(office.refused).toLocaleString('en-IE');
  const date = longDate(office.report_date);

  for (const [country, slug] of [['Nepal', 'nepal'], ['Sri Lanka', 'sri-lanka']]) {
    const html = await readFile(path.join(temp, `${slug}-visa-decisions.html`), 'utf8');
    assert.ok(html.includes(`${count} decisions`), `${country} page lacks the New Delhi count`);
    assert.ok(html.includes(`<time datetime="${office.report_date}">${date}</time>`), `${country} page lacks the New Delhi date`);
    assert.ok(html.includes(`<strong>${approved}</strong>`), `${country} page lacks the approved split`);
    assert.ok(html.includes(`<strong>${refused}</strong>`), `${country} page lacks the refused split`);
    assert.match(html, /This is not an approval rate or a promise of an outcome\./, `${country} page lacks the limit`);
    assert.doesNotMatch(html, /\b\d+(?:\.\d+)?%/, `${country} page invents a percentage`);
    assert.doesNotMatch(html, new RegExp(`${country} approval rate`, 'i'), `${country} page claims a national rate`);

    const title = html.match(/<title>([^<]+)<\/title>/)?.[1] || '';
    const description = html.match(/<meta name="description" content="([^"]+)"/)?.[1] || '';
    assert.ok(title.length > 0 && title.length <= 60, `${country} title is ${title.length} characters`);
    assert.ok(description.length > 0 && description.length <= 155, `${country} description is ${description.length} characters`);
    assert.ok(title.includes(count), `${country} title lacks the office count`);
    assert.match(title, /New Delhi/, `${country} title lacks the office`);
    assert.match(description, /No count by nationality\./, `${country} description does not separate the office count`);
    assert.ok(description.includes(count), `${country} description lacks the office count`);
    assert.ok(`${title} ${description}`.includes(date), `${country} snippet lacks the file date`);
    assert.match(`${title} ${description}`, /New Delhi/, `${country} snippet lacks the office`);
  }
});
