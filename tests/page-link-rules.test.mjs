import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const freshness = JSON.parse(read('data/freshness.json'));
const offices = freshness.offices.map((office) => office.slug);
const officeRoute = (slug) => `/${slug}-visa-decisions`;
const newestDate = (prefix) => fs.readdirSync(path.join(ROOT, prefix))
  .filter((name) => /^\d{4}-\d{2}-\d{2}\.html$/.test(name))
  .sort()
  .at(-1);

test('every office page links the other offices, the newest list and the monthly report', () => {
  for (const slug of offices) {
    const html = read(`${slug}-visa-decisions.html`);
    for (const other of offices.filter((item) => item !== slug)) {
      assert.ok(html.includes(`href="${officeRoute(other)}"`),
        `${slug} links ${other}`);
    }
    assert.ok(html.includes('href="/irish-visa-decisions-today"'),
      `${slug} links the newest decision list`);
    assert.ok(html.includes('href="/monthly-report'),
      `${slug} links the monthly report`);
  }
});

test('every dated report page links its office page and the newest list', () => {
  for (const slug of offices) {
    const file = newestDate(`reports/${slug}`);
    assert.ok(file, `${slug} has a dated report page`);
    const html = read(`reports/${slug}/${file}`);
    assert.ok(html.includes(`href="${officeRoute(slug)}"`),
      `${slug} report ${file} links the office page`);
    assert.ok(html.includes('href="/irish-visa-decisions-today'),
      `${slug} report ${file} links the newest list`);
  }
});

test('every date archive page links its office pages and the newest list', () => {
  const file = newestDate('decisions');
  assert.ok(file, 'there is a date archive page');
  const html = read(`decisions/${file}`);
  for (const slug of offices) {
    assert.ok(html.includes(`href="${officeRoute(slug)}"`),
      `date page ${file} links ${slug}`);
  }
  assert.ok(html.includes('href="/irish-visa-decisions-today"'),
    `date page ${file} links the newest list`);
});
