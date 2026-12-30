import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { compactDate, fullDate } from '../tools/build/office-seo.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FILE_OFFICE = {
  'new-delhi-visa-decisions.html': 'new-delhi',
  'beijing-visa-decisions.html': 'beijing',
  'abu-dhabi-visa-decisions.html': 'abu-dhabi',
  'abuja-visa-decisions.html': 'abuja',
  'ankara-visa-decisions.html': 'ankara',
  'dublin-visa-decisions.html': 'dublin',
  'india-visa-decisions.html': 'new-delhi',
  'bangladesh-visa-decisions.html': 'dublin',
  'pakistan-visa-decisions.html': 'dublin',
  'nepal-visa-decisions.html': 'new-delhi',
  'sri-lanka-visa-decisions.html': 'new-delhi',
  'nigeria-visa-decisions.html': 'abuja',
};
const FILES = [
  'new-delhi-visa-decisions.html',
  'beijing-visa-decisions.html',
  'abu-dhabi-visa-decisions.html',
  'abuja-visa-decisions.html',
  'ankara-visa-decisions.html',
  'dublin-visa-decisions.html',
  'india-visa-decisions.html',
  'bangladesh-visa-decisions.html',
  'pakistan-visa-decisions.html',
  'nepal-visa-decisions.html',
  'sri-lanka-visa-decisions.html',
  'nigeria-visa-decisions.html',
  'south-africa-visa-decisions.html',
];

async function snippets() {
  const entries = [];
  for (const file of FILES) {
    const html = await readFile(path.join(ROOT, file), 'utf8');
    const title = html.match(/<title>([\s\S]*?)<\/title>/)?.[1] || '';
    const description = html.match(/<meta name="description" content="([^"]*)"/)?.[1] || '';
    entries.push({ file, title, description });
  }
  return entries;
}

test('office and country titles and descriptions fit the search-result limits', async () => {
  const entries = await snippets();
  const manifest = JSON.parse(await readFile(path.join(ROOT, 'data/data_manifest.json'), 'utf8'));
  const officeDate = (slug) => manifest.offices.find((office) => office.slug === slug).report_date;
  assert.equal(entries.length, 13);
  for (const { file, title, description } of entries) {
    assert.ok(title.length > 0 && title.length <= 60, `${file}: title is ${title.length} characters`);
    assert.ok(description.length > 0 && description.length <= 155, `${file}: description is ${description.length} characters`);
    assert.match(description, /not an approval rate/i, `${file}: description lacks the limit`);
  }
  const COUNTRY_FILES = new Set([
    'india-visa-decisions.html', 'bangladesh-visa-decisions.html', 'pakistan-visa-decisions.html',
    'nepal-visa-decisions.html', 'sri-lanka-visa-decisions.html', 'nigeria-visa-decisions.html',
  ]);
  for (const { file, title, description } of entries.filter((entry) => !COUNTRY_FILES.has(entry.file) && entry.file !== 'south-africa-visa-decisions.html')) {
    assert.match(title, /\d[\d,]*/, `${file}: title lacks a count`);
    assert.match(description, /\d[\d,]*/, `${file}: description lacks a count`);
    const reportDate = officeDate(FILE_OFFICE[file]);
    const shortDate = compactDate(reportDate).replace(/ \d{4}$/, '');
    assert.ok(title.includes(shortDate), `${file}: title lacks the newest date ${shortDate}`);
    assert.ok(description.includes(fullDate(reportDate)), `${file}: description lacks the newest date ${fullDate(reportDate)}`);
    if (file === 'ankara-visa-decisions.html') {
      assert.match(title, /^Ankara visa decisions Ireland:/, `${file}: title lacks the searched Ankara wording`);
      assert.match(description, /^Ankara visa decisions Ireland:/, `${file}: description lacks the searched Ankara wording`);
      assert.match(description, /weekly file/, `${file}: description lacks the weekly file wording`);
      assert.match(description, /Checked \d{1,2} [A-Z][a-z]{2} \d{4}\./, `${file}: description lacks the checked date`);
      assert.doesNotMatch(description, /decided by/i, `${file}: description should use plain words`);
    }
    if (file === 'new-delhi-visa-decisions.html') {
      assert.match(title, /^Ireland visa decision New Delhi: /, `${file}: title lacks the singular New Delhi wording`);
      assert.match(description, /^Ireland visa decision New Delhi: /, `${file}: description lacks the singular New Delhi wording`);
      assert.match(description, /Ireland visa decisions Delhi\./, `${file}: description lacks the plural Delhi wording`);
    }
  }
  for (const { file, title, description } of entries.filter((entry) => COUNTRY_FILES.has(entry.file))) {
    assert.match(title, /\d[\d,]*/, `${file}: title lacks the office count`);
    if (file === 'india-visa-decisions.html') {
      assert.match(title, /^Ireland visa decisions India: /, `${file}: title lacks the India query wording`);
      assert.match(description, /^Ireland visa decision India list: /, `${file}: description lacks the India query wording`);
    } else {
      assert.match(title, /Irish visa decisions|^Ireland visa decisions Abuja:/, `${file}: title lacks the decisions phrase`);
    }
    assert.match(description, /\d[\d,]*/, `${file}: description lacks the office count`);
    if (file === 'nigeria-visa-decisions.html') {
      assert.match(title, /^Ireland visa decisions Abuja:/, `${file}: title lacks the Abuja query wording`);
      assert.match(description, /^Visa decisions Ireland Abuja:/, `${file}: description lacks the Abuja query wording`);
      assert.match(description, /Abuja office/, `${file}: description lacks the Abuja office wording`);
      assert.match(description, /No count by nationality\./, `${file}: description does not separate the office count`);
      assert.match(description, /No count by nationality|not an? .* count/i, `${file}: description does not separate the office count`);
      assert.match(description, /Checked \d{1,2} [A-Z][a-z]{2} \d{4}\./, `${file}: description lacks the checked date`);
    } else {
      assert.match(description, /No count by nationality\./, `${file}: description does not separate the office count`);
      assert.match(description, /No count by nationality|not an? .* count/i, `${file}: description does not separate the office count`);
    }
    const reportDate = officeDate(FILE_OFFICE[file]);
    const shortDate = compactDate(reportDate).replace(/ \d{4}$/, '');
    assert.ok(title.includes(shortDate), `${file}: title lacks the newest date ${shortDate}`);
    assert.ok(description.includes(fullDate(reportDate)), `${file}: description lacks the newest date ${fullDate(reportDate)}`);
  }
  const southAfrica = entries.find((entry) => entry.file === 'south-africa-visa-decisions.html');
  assert.match(southAfrica.title, /no count or file/);
  assert.match(southAfrica.description, /no country count or file date/);
});

test('no two office or country pages share a description', async () => {
  const entries = await snippets();
  const descriptions = new Map();
  for (const { file, description } of entries) {
    assert.equal(descriptions.has(description), false, `${file} shares a description with ${descriptions.get(description)}`);
    descriptions.set(description, file);
  }
});

test('no office or country title or description uses chance, odds or guarantee', async () => {
  for (const { file, title, description } of await snippets()) {
    assert.doesNotMatch(`${title}\n${description}`, /\b(?:chance|odds|guarantee)\b/i, `${file} uses a banned word`);
  }
});
