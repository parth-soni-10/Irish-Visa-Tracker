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
  'nigeria-visa-decisions.html',
  'pakistan-visa-decisions.html',
  'south-africa-visa-decisions.html',
];

const decode = (value) => String(value)
  .replace(/&#39;|&#x27;/g, "'")
  .replace(/&quot;/g, '"')
  .replace(/&amp;/g, '&')
  .replace(/&lt;/g, '<')
  .replace(/&gt;/g, '>');

async function snippets() {
  const entries = [];
  for (const file of FILES) {
    const html = await readFile(path.join(ROOT, file), 'utf8');
    const title = decode(html.match(/<title>([\s\S]*?)<\/title>/)?.[1] || '');
    const description = decode(html.match(/<meta name="description" content="([^"]*)"/)?.[1] || '');
    entries.push({ file, title, description });
  }
  return entries;
}

test('office and country titles and descriptions fit the search-result limits', async () => {
  const entries = await snippets();
  assert.equal(entries.length, 10);
  for (const { file, title, description } of entries) {
    assert.ok(title.length > 0 && title.length <= 60, `${file}: title is ${title.length} characters`);
    assert.ok(description.length > 0 && description.length <= 155, `${file}: description is ${description.length} characters`);
    assert.match(description, /not an approval rate/i, `${file}: description lacks the limit`);
  }
  for (const { file, title, description } of entries.filter((entry) => entry.file !== 'south-africa-visa-decisions.html')) {
    assert.match(title, /\d[\d,]*/, `${file}: title lacks a count`);
    assert.match(description, /\d[\d,]*/, `${file}: description lacks a count`);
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
