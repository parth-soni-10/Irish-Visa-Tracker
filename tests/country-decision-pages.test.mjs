import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { buildGrowthPages } from '../tools/growth-pages.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => readFile(path.join(ROOT, file), 'utf8');
const readJson = async (file) => JSON.parse(await read(file));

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

  const pages = {
    '/india-visa-decisions': 'india-visa-decisions.html',
    '/nigeria-visa-decisions': 'nigeria-visa-decisions.html',
    '/pakistan-visa-decisions': 'pakistan-visa-decisions.html',
    '/south-africa-visa-decisions': 'south-africa-visa-decisions.html',
    '/approval-list': 'approval-list.html',
  };
  const expected = {
    '/india-visa-decisions': ['46,384', '10 December 2026', 'New Delhi', 'not a count for India alone'],
    '/nigeria-visa-decisions': ['420', '6 December 2026', 'Abuja', 'not a count for Nigeria alone'],
    '/pakistan-visa-decisions': ['10', '9 December 2026', 'Dublin', 'not a count for Pakistan alone'],
    '/south-africa-visa-decisions': ['No country figure', 'do not record nationality'],
    '/approval-list': ['46,384', '38,817', '7,567', '10 December 2026', 'not an approval list'],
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

  const india = await readFile(path.join(temp, 'india-visa-decisions.html'), 'utf8');
  assert.match(india, /<time datetime="2026-12-10">10 December 2026<\/time>/, 'India page lacks the file date');
  assert.match(india, /not a count for India alone/, 'India page implies a country-only count');
  const southAfrica = await readFile(path.join(temp, 'south-africa-visa-decisions.html'), 'utf8');
  assert.doesNotMatch(southAfrica, /\b\d[\d,]* (?:decisions|applications)\b/, 'South Africa page invents a count');

  const home = await read('index.html');
  const guide = await readFile(path.join(temp, 'how-to-read-irish-visa-decision-list.html'), 'utf8');
  for (const route of Object.keys(pages)) {
    assert.ok(home.includes(`href="${route}"`), `home does not link ${route}`);
    assert.ok(guide.includes(`href="${route}"`), `guide does not link ${route}`);
    assert.ok((await read('sitemap.xml')).includes(`<loc>https://irishvisaupdatetracker.pages.dev${route}</loc>`), `sitemap lacks ${route}`);
  }
});
