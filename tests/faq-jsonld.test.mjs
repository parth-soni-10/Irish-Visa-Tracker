import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PAGES = [
  'how-to-read-irish-visa-decision-list.html',
  'approved-or-refused.html',
  'approval-list.html',
  'visa-tracking.html',
];

const words = (value) => String(value)
  .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
  .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&[a-z0-9#]+;/gi, ' ')
  .toLowerCase()
  .match(/[a-z0-9]+/g)?.join(' ') || '';

function collectFaq(value, found = []) {
  if (Array.isArray(value)) {
    for (const item of value) collectFaq(item, found);
    return found;
  }
  if (!value || typeof value !== 'object') return found;
  if (value['@type'] === 'FAQPage') {
    found.push(value);
    return found;
  }
  if (value['@graph']) collectFaq(value['@graph'], found);
  return found;
}

async function pageFaq(file) {
  const html = await readFile(path.join(ROOT, file), 'utf8');
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  assert.ok(blocks.length > 0, `${file} has no JSON-LD`);
  const docs = blocks.map((block, index) => {
    try {
      return JSON.parse(block[1]);
    } catch (error) {
      assert.fail(`${file}: JSON-LD block ${index + 1} is invalid: ${error.message}`);
    }
  });
  for (const doc of docs) assert.equal(doc['@context'], 'https://schema.org', `${file}: wrong @context`);
  const faqs = docs.flatMap((doc) => collectFaq(doc));
  assert.equal(faqs.length, 1, `${file} must have one FAQPage`);
  return { html, faq: faqs[0] };
}

test('each chosen FAQPage is valid and its answers appear in the page text', async () => {
  for (const file of PAGES) {
    const { html, faq } = await pageFaq(file);
    const questions = faq.mainEntity;
    assert.ok(Array.isArray(questions), `${file}: mainEntity is not an array`);
    assert.ok(questions.length >= 3 && questions.length <= 6, `${file}: expected 3 to 6 questions, found ${questions.length}`);
    const main = html.match(/<main\b[\s\S]*?<\/main>/i)?.[0] || '';
    assert.ok(main, `${file}: no main content`);
    const pageWords = words(main);
    for (const item of questions) {
      assert.equal(item['@type'], 'Question', `${file}: item is not a Question`);
      assert.ok(item.name && typeof item.name === 'string', `${file}: question has no name`);
      assert.equal(item.acceptedAnswer?.['@type'], 'Answer', `${file}: ${item.name} has no Answer`);
      assert.ok(item.acceptedAnswer.text && typeof item.acceptedAnswer.text === 'string', `${file}: ${item.name} has no answer text`);
      assert.doesNotMatch(`${item.name} ${item.acceptedAnswer.text}`, /\b(?:chance|odds|guarantee)\b/i, `${file}: ${item.name} uses a banned word`);
      assert.ok(pageWords.includes(words(item.acceptedAnswer.text)), `${file}: answer text is not in the page: ${item.acceptedAnswer.text}`);
    }
  }
});

test('the same FAQ question is not used on two chosen pages', async () => {
  const seen = new Map();
  for (const file of PAGES) {
    const { faq } = await pageFaq(file);
    for (const item of faq.mainEntity) {
      const key = words(item.name);
      assert.equal(seen.has(key), false, `${file} repeats the question from ${seen.get(key)}: ${item.name}`);
      seen.set(key, file);
    }
  }
});
