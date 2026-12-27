import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FILES = [
  'new-delhi-visa-decisions.html',
  'beijing-visa-decisions.html',
  'abu-dhabi-visa-decisions.html',
  'abuja-visa-decisions.html',
  'ankara-visa-decisions.html',
  'dublin-visa-decisions.html',
  'india-visa-decisions.html',
  'bangladesh-visa-decisions.html',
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
  assert.equal(entries.length, 12);
  for (const { file, title, description } of entries) {
    assert.ok(title.length > 0 && title.length <= 60, `${file}: title is ${title.length} characters`);
    assert.ok(description.length > 0 && description.length <= 155, `${file}: description is ${description.length} characters`);
    assert.match(description, /not an approval rate/i, `${file}: description lacks the limit`);
  }
  const COUNTRY_FILES = new Set([
    'india-visa-decisions.html', 'bangladesh-visa-decisions.html', 'nepal-visa-decisions.html',
    'sri-lanka-visa-decisions.html', 'nigeria-visa-decisions.html',
  ]);
  for (const { file, title, description } of entries.filter((entry) => !COUNTRY_FILES.has(entry.file) && entry.file !== 'south-africa-visa-decisions.html')) {
    assert.match(title, /\d[\d,]*/, `${file}: title lacks a count`);
    assert.match(description, /\d[\d,]*/, `${file}: description lacks a count`);
    assert.match(`${title} ${description}`, /(?:Dec|December) 2026/, `${file}: snippet lacks the newest date`);
    if (file === 'ankara-visa-decisions.html') {
      assert.match(title, /^Weekly Turkey Irish visa decisions:/, `${file}: title lacks the weekly Turkey wording`);
      assert.match(description, /applicants in Turkey/, `${file}: description lacks the audience wording`);
      assert.match(description, /from the Ankara office/, `${file}: description lacks the Ankara office wording`);
      assert.match(description, /Checked \d{1,2} [A-Z][a-z]{2} \d{4}\./, `${file}: description lacks the checked date`);
      assert.doesNotMatch(description, /decided by/i, `${file}: description should use the plain from wording`);
    }
  }
  for (const { file, title, description } of entries.filter((entry) => COUNTRY_FILES.has(entry.file))) {
    assert.match(title, /\d[\d,]*/, `${file}: title lacks the office count`);
    assert.match(title, /Irish visa decisions/, `${file}: title lacks the decisions phrase`);
    assert.match(description, /\d[\d,]*/, `${file}: description lacks the office count`);
    if (file === 'nigeria-visa-decisions.html') {
      assert.match(title, /^Weekly Nigeria Irish visa decisions:/, `${file}: title lacks the weekly Nigeria wording`);
      assert.match(description, /applicants in Nigeria/, `${file}: description lacks the audience wording`);
      assert.match(description, /Abuja office/, `${file}: description lacks the Abuja office wording`);
      assert.match(description, /Checked \d{1,2} [A-Z][a-z]{2} \d{4}\./, `${file}: description lacks the checked date`);
    } else {
      assert.match(description, /No count by nationality\./, `${file}: description does not separate the office count`);
      assert.match(description, /not an? .* count/i, `${file}: description does not separate the office count`);
    }
    assert.match(`${title} ${description}`, /(?:Dec|December) 2026/, `${file}: snippet lacks the newest date`);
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
