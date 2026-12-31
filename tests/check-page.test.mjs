import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { checkAnswer, checkPageResponse, classifyQuery, parseDate } from '../functions/_lib/content/_check-page.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const longDate = (value) => new Intl.DateTimeFormat('en-IE', {
  day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
}).format(new Date(`${value}T00:00:00Z`));
// The check page reads the latest office file, where New Delhi restates each
// application against the current report date. Read the same file instead of
// pinning one report date that moves with every official publication.
const newDelhi = JSON.parse(read('data/embassy-new-delhi.json'));
const numberRow = newDelhi.decisions.find((row) => String(row.number) === '48850812');
assert.ok(numberRow, 'fixture application 48850812 is missing from the New Delhi file');

// The page reads its data and its HTML through the Pages asset binding.
const env = {
  ASSETS: {
    async fetch(request) {
      const pathname = new URL(request.url).pathname;
      const file = pathname === '/check.html'
        ? path.join(ROOT, '.pages-dist', 'check.html')
        : path.join(ROOT, pathname);
      if (!fs.existsSync(file)) return new Response('missing', { status: 404 });
      const json = file.endsWith('.json');
      return new Response(fs.readFileSync(file), {
        status: 200,
        headers: { 'content-type': json ? 'application/json' : 'text/html; charset=utf-8' },
      });
    },
  },
};

const ask = (value) => checkAnswer(new Request(`https://irishvisaupdatetracker.pages.dev/check?q=${encodeURIComponent(value)}`), env, value);

test('one box classifies a number, a date and a name', () => {
  assert.equal(classifyQuery('48850812').kind, 'number');
  assert.equal(classifyQuery('2026-12-10').kind, 'date');
  assert.equal(classifyQuery('10 December 2026').kind, 'date');
  assert.equal(classifyQuery('India').kind, 'name');
  assert.equal(classifyQuery('  ').kind, 'empty');
  assert.equal(parseDate('2026-12-10'), '2026-12-10');
  assert.equal(parseDate('10 December 2026'), '2026-12-10');
});

test('a decided number gives one dated answer from the stored files', async () => {
  const html = await ask('48850812');
  assert.match(html, new RegExp(`Decided on ${longDate(numberRow.date)}\\.`));
  assert.match(html, new RegExp(`<strong>${numberRow.decision}</strong>`));
  assert.match(html, /id="check-answer-dismiss" href="\/check#case">Dismiss result<\/a>/);
  assert.doesNotMatch(html, /chance|odds|guarantee/i);
});

test('a number with no decision says so plainly', async () => {
  const html = await ask('99999999');
  assert.match(html, /Not in any list yet\./);
  assert.doesNotMatch(html, /Decided on/);
});

test('a country names its office and an unknown name says there is no match', async () => {
  assert.match(await ask('India'), /New Delhi visa office\./);
  assert.match(await ask('Moscow'), /No office matches/);
});

test('a date gives the office counts for that day', async () => {
  const date = newDelhi.report_date;
  assert.match(await ask(date), new RegExp(`${longDate(date)}: [\\d,]+ decisions\\.`));
});

test('the answer is in the served HTML, not only in script', async () => {
  const response = await checkPageResponse(new Request('https://irishvisaupdatetracker.pages.dev/check?q=48850812'), env);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'text/html; charset=utf-8');
  const html = await response.text();
  assert.match(html, new RegExp(`Decided on ${longDate(numberRow.date)}\\.`));
  assert.match(html, new RegExp(`id="check-answer"[\\s\\S]*Decided on ${longDate(numberRow.date)}\\.[\\s\\S]*<\\/div>`));
  assert.match(html, /id="check-q"[^>]*value="48850812"/);
  assert.match(html, /id="check-q-hint"/);
  assert.doesNotMatch(html, /<meta name="robots" content="noindex"/);
});

test('every retired case URL has a permanent redirect to its section', () => {
  const redirects = read('_redirects');
  for (const [from, to] of [
    ['/my-case', '/check#saved'],
    ['/missing-decision', '/check#missing'],
    ['/visa-tracking', '/check#offices'],
    ['/find-my-office', '/check#office'],
    ['/bulk-tools', '/check#bulk'],
  ]) {
    assert.ok(redirects.includes(`${from} ${to} 301`), `${from} does not redirect`);
    assert.ok(redirects.includes(`${from}.html ${to} 301`), `${from}.html does not redirect`);
  }
});

test('the sitemap lists the new page and no retired URL', () => {
  const sitemap = read('sitemap.xml');
  assert.match(sitemap, /<loc>https:\/\/irishvisaupdatetracker\.pages\.dev\/check<\/loc>/);
  for (const retired of ['/my-case', '/missing-decision', '/visa-tracking', '/find-my-office', '/bulk-tools']) {
    assert.ok(!sitemap.includes(`<loc>https://irishvisaupdatetracker.pages.dev${retired}</loc>`), `sitemap still lists ${retired}`);
  }
});
