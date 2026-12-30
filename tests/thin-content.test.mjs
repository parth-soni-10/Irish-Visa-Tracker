import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { longDate } from '../shared/dates.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const json = (file) => JSON.parse(read(file));

test('the Dublin page shows the stored queue dates and stored list breakdown', () => {
  const html = read('dublin-visa-decisions.html');
  const queue = json('data/dublin_queues.json');
  assert.match(html, /<section id="dublin-queue">/);
  assert.ok(html.includes(`<time datetime="${queue.as_of}">${longDate(queue.as_of)}</time>`));
  for (const category of queue.categories) {
    assert.ok(html.includes(category.category), `missing Dublin queue category ${category.category}`);
    assert.ok(html.includes(`<time datetime="${category.applications_received}">${longDate(category.applications_received)}</time>`), `${category.category} applications date`);
    assert.ok(html.includes(`<time datetime="${category.appeals_received}">${longDate(category.appeals_received)}</time>`), `${category.category} appeals date`);
  }
  assert.ok(html.includes(`href="${queue.source_url}"`));

  const stored = json('data/embassy-dublin.json');
  const byDate = new Map();
  let total = 0;
  let approved = 0;
  let refused = 0;
  for (const row of stored.decisions) {
    const date = String(row.date || '').slice(0, 10);
    const cell = byDate.get(date) || { decisions: 0, approved: 0, refused: 0 };
    cell.decisions += 1;
    total += 1;
    if (/approv/i.test(String(row.decision))) { cell.approved += 1; approved += 1; }
    if (/refus/i.test(String(row.decision))) { cell.refused += 1; refused += 1; }
    byDate.set(date, cell);
  }
  assert.ok(html.includes(`<caption>Stored Dublin decisions by decision date: ${total.toLocaleString('en-IE')} rows (${approved.toLocaleString('en-IE')} approved, ${refused.toLocaleString('en-IE')} refused)</caption>`));
  for (const [date, cell] of byDate) {
    const pattern = new RegExp(`<time datetime="${date}">${longDate(date)}</time></td><td>${cell.decisions.toLocaleString('en-IE')}</td><td>${cell.approved.toLocaleString('en-IE')}</td><td>${cell.refused.toLocaleString('en-IE')}</td>`);
    assert.match(html, pattern, `stored breakdown row for ${date}`);
  }
});

test('the decision-list guide names all six offices and their file formats', () => {
  const html = read('how-to-read-irish-visa-decision-list.html');
  assert.match(html, /<h1>How to read the Irish visa decision list<\/h1>/);
  assert.doesNotMatch(html, /<h1>How to read the New Delhi/);
  assert.match(html, /"headline": "How to read the Irish visa decision list"/);
  assert.match(html, /<section id="file-formats">/);
  for (const route of ['new-delhi', 'beijing', 'abu-dhabi', 'abuja', 'ankara', 'dublin']) {
    assert.ok(html.includes(`href="/${route}-visa-decisions"`), `missing office route ${route}`);
  }
  for (const phrase of ['Cumulative ODS list', 'Cumulative ODS snapshot', 'Weekly PDF report', 'Official HTML snapshot']) {
    assert.ok(html.includes(phrase), `guide lacks format: ${phrase}`);
  }
});
