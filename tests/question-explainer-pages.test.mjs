import assert from 'node:assert/strict';
import { copyFile, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { buildGrowthPages } from '../tools/build/growth-pages.mjs';
import { buildHtmlIndex } from '../tools/build/html-index.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => readFile(path.join(ROOT, file), 'utf8');
const readJson = async (file) => JSON.parse(await read(file));
const number = (value) => Number(value).toLocaleString('en-IE');
const longDate = (value) => new Intl.DateTimeFormat('en-IE', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
}).format(new Date(`${value}T00:00:00Z`));

test('question explainer pages answer real queries with published figures and live links', async (t) => {
  const temp = await mkdtemp(path.join(tmpdir(), 'iv-question-explainers-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  buildGrowthPages({ assetsRootDir: ROOT, outDir: temp });

  const manifest = await readJson('data/data_manifest.json');
  const office = manifest.offices.find((entry) => entry.slug === 'new-delhi');
  assert.ok(office, 'data_manifest.json must contain New Delhi');
  const count = number(office.decisions);
  const approved = number(office.approved);
  const refused = number(office.refused);
  const reportDate = office.report_date;
  const dateLabel = longDate(reportDate);

  const pages = {
    '/approval-list': {
      file: 'approval-list.html',
      answer: /An Ireland visa approval list is the published decision list/,
      links: [
        '/new-delhi-visa-decisions',
        '/how-to-read-irish-visa-decision-list',
        '/visa?tab=search',
        '/decisions-by-office',
        '/india-visa-decisions',
        '/bangladesh-visa-decisions',
        '/pakistan-visa-decisions',
        '/nepal-visa-decisions',
        '/sri-lanka-visa-decisions',
        '/nigeria-visa-decisions',
        '/south-africa-visa-decisions',
        '/ireland-visa-decision-check',
        '/ireland-visa-decision-list',
        '/ireland-visa-tracking-india',
      ],
    },
    '/ireland-visa-decision-check': {
      file: 'ireland-visa-decision-check.html',
      splitFigures: false,
      answer: /To check an Irish visa decision, search your 8-digit application number/,
      links: [
        '/check',
        '/check#missing',
        '/visa?tab=search',
        '/how-to-read-irish-visa-decision-list',
        '/help#find-number',
        '/new-delhi-visa-decisions',
        '/beijing-visa-decisions',
        '/abu-dhabi-visa-decisions',
        '/abuja-visa-decisions',
        '/ankara-visa-decisions',
        '/dublin-visa-decisions',
        '/decisions-by-office',
        '/reports',
        '/visa-list-dates.ics',
      ],
    },
    '/ireland-visa-decision-list': {
      file: 'ireland-visa-decision-list.html',
      answer: /An Ireland visa decision list is a table of application numbers and published outcomes/,
      links: [
        '/new-delhi-visa-decisions',
        '/how-to-read-irish-visa-decision-list',
        '/approved-or-refused',
        '/decisions-by-office',
        '/reports',
        '/decisions',
        '/monthly-report',
        '/check',
        '/visa?tab=search',
        '/india-visa-decisions',
        '/approval-list',
        '/irish-visa-decision-dates-2026',
      ],
    },
    '/ireland-visa-tracking-india': {
      file: 'ireland-visa-tracking-india.html',
      answer: /New Delhi publishes a cumulative decision file, not a separate weekly report for India/,
      links: [
        '/new-delhi-visa-decisions',
        '/india-visa-decisions',
        '/how-to-read-irish-visa-decision-list',
        '/check',
        '/check#missing',
        '/visa?tab=search',
        '/decisions-by-office',
        '/decisions',
        '/reports',
        '/visa-list-dates.ics',
        '/approval-list',
      ],
    },
  };
  const allowedLinks = new Set(Object.values(pages).flatMap((page) => page.links));

  for (const [route, expected] of Object.entries(pages)) {
    const html = await readFile(path.join(temp, expected.file), 'utf8');
    const title = html.match(/<title>([^<]+)<\/title>/)?.[1] || '';
    const description = html.match(/<meta name="description" content="([^"]+)"/)?.[1] || '';
    assert.ok(title.length > 0 && title.length <= 60, `${route} title is ${title.length} characters`);
    assert.ok(description.length > 0 && description.length <= 155, `${route} description is ${description.length} characters`);
    assert.match(description, /not an approval rate/i, `${route} description lacks the limit`);

    const answerBlock = html.match(/<section class="page-answer page-answer-top"[^>]*>([\s\S]*?)<\/section>/)?.[1] || '';
    assert.ok(answerBlock, `${route} lacks the first answer block`);
    assert.ok(html.indexOf('answer-figure') < html.indexOf('<h2'), `${route} answer figure is not before the first section`);
    const answerText = answerBlock.replace(/<[^>]+>/g, ' ').replace(/&[a-z0-9#]+;/gi, ' ').replace(/\s+/g, ' ');
    assert.match(answerText, expected.answer, `${route} does not answer the query in the first answer block`);
    assert.ok(answerText.includes(count), `${route} first answer lacks the published New Delhi count`);
    assert.ok(html.includes(`<time datetime="${reportDate}">${dateLabel}</time>`), `${route} lacks the latest New Delhi report date`);
    assert.ok(html.includes(count), `${route} lacks the published New Delhi count`);
    if (expected.splitFigures !== false) {
      assert.ok(html.includes(approved), `${route} lacks the published approved count`);
      assert.ok(html.includes(refused), `${route} lacks the published refused count`);
    }
    assert.match(html, /not an approval rate or a promise of an outcome/i, `${route} lacks the outcome disclaimer`);
    assert.doesNotMatch(html, /\b(?:chance|odds|guarantee)\b/i, `${route} uses a banned word`);

    for (const href of expected.links) {
      assert.ok(html.includes(`href="${href}"`), `${route} lacks link ${href}`);
    }
    const main = html.match(/<main\b[\s\S]*?<\/main>/)?.[0] || '';
    for (const match of main.matchAll(/\bhref="(\/[^"]*)"/g)) {
      assert.ok(allowedLinks.has(match[1]), `${route} links an unexpected internal path ${match[1]}`);
    }
  }

  const sitemap = await read('sitemap.xml');
  const contentDates = await readJson('data/content-dates.json');
  for (const route of Object.keys(pages)) {
    const block = sitemap.match(new RegExp(`<url>\\s*<loc>https://irishvisaupdatetracker\\.pages\\.dev${route}</loc>([\\s\\S]*?)</url>`));
    assert.ok(block, `sitemap lacks ${route}`);
    const lastmod = block[1].match(/<lastmod>([^<]+)<\/lastmod>/)?.[1];
    assert.equal(lastmod, contentDates.pages[route], `${route} sitemap lastmod is stale`);
  }

  await copyFile(path.join(ROOT, 'sitemap.xml'), path.join(temp, 'sitemap.xml'));
  await copyFile(path.join(ROOT, 'index.html'), path.join(temp, 'index.html'));
  const index = buildHtmlIndex({ root: ROOT, distDir: temp });
  assert.ok(index.listed >= 60, `All pages index listed ${index.listed} URLs`);
  const pageIndex = await readFile(path.join(temp, 'page-index.html'), 'utf8');
  for (const route of Object.keys(pages)) {
    assert.ok(pageIndex.includes(`href="${route}"`), `All pages index does not link ${route}`);
  }
  const home = await read('index.html');
  const footer = home.match(/<!-- site-footer:start -->[\s\S]*?<!-- site-footer:end -->/)?.[0] || '';
  assert.ok(footer.includes('href="/page-index"'), 'homepage footer does not link the All pages index');
});
