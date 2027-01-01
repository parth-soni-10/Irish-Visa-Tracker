import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

// Item 192: the site has to show who runs it, how a file is collected and
// checked, and a correction route a person reads. These read the checked-in
// generated pages, so a generator change that drops the line fails here.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

const AUTHOR_LINE = /By <a href="\/about">Parth Soni<\/a> in Dublin/;
const INDEPENDENT = /Independent and unofficial/i;
const EMAIL = /mailto:soni\.soni\.parth@gmail\.com/;
const ISSUES = /https:\/\/github\.com\/parth-soni-10\/Irish-Visa-Tracker\/issues/;

test('the about page names who runs the site and what it is not', () => {
  const html = read('about.html');
  assert.match(html, /Parth Soni/);
  assert.match(html, /Dublin/);
  assert.match(html, /independent data project/i);
  assert.match(html, /not an\s+official Irish government or visa service/i);
  assert.match(html, /unofficial tracker/i);
});

test('the about page says how often the files are collected and how a row is checked', () => {
  const html = read('about.html');
  // The real schedule, read from the scrape workflow: one daily run at 08:15 UTC.
  assert.match(html, /08:15 UTC/);
  assert.match(html, /every day/i);
  assert.match(html, /decision count and the report date/i);
  assert.match(html, /cross-checked/i);
  assert.match(html, /<a href="\/accuracy">/);
});

test('the study, the method and the monthly report carry the author line', () => {
  for (const file of ['data-study.html', 'methodology.html', 'monthly-report.html']) {
    const html = read(file);
    assert.match(html, AUTHOR_LINE, `${file} is missing the author line`);
    assert.match(html, INDEPENDENT, `${file} is missing the independent and unofficial wording`);
  }
});

test('contact and corrections name a real address a person reads', () => {
  for (const file of ['contact.html', 'corrections.html']) {
    const html = read(file);
    assert.match(html, EMAIL, `${file} is missing the email address`);
    assert.match(html, ISSUES, `${file} is missing the GitHub issues link`);
  }
  const contact = read('contact.html');
  assert.match(contact, /id="correction-form"/);
  assert.match(contact, /soni\.soni\.parth@gmail\.com<\/a> directly/);
});
