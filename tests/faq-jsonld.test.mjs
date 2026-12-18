import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Pages whose FAQPage markup has both the question and the answer visible.
const FAQ_PAGES = [
  'how-to-read-irish-visa-decision-list.html',
];
// These two pages explain the same answers without printing the FAQ question
// wording, so they must not carry FAQPage markup that claims otherwise.
const NO_FAQ_PAGES = [
  'approval-list.html',
  'approved-or-refused.html',
];

const words = (value) => String(value)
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

function collectType(value, type, found = []) {
  if (Array.isArray(value)) {
    for (const item of value) collectType(item, type, found);
    return found;
  }
  if (!value || typeof value !== 'object') return found;
  if (value['@type'] === type) found.push(value);
  if (value['@graph']) collectType(value['@graph'], type, found);
  return found;
}

async function parseLd(file) {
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
  const main = html.match(/<main\b[\s\S]*?<\/main>/i)?.[0] || '';
  assert.ok(main, `${file}: no main content`);
  const canonical = html.match(/<link[^>]+rel=["']canonical["'][^>]*>/i)?.[0] || '';
  const canonicalHref = canonical.match(/href=["']([^"']+)["']/i)?.[1] || '';
  return { html, docs, main, pageWords: words(main), canonicalHref };
}

async function pageFaq(file) {
  const parsed = await parseLd(file);
  const faqs = parsed.docs.flatMap((doc) => collectFaq(doc));
  assert.equal(faqs.length, 1, `${file} must have one FAQPage`);
  return { ...parsed, faq: faqs[0] };
}

test('each chosen FAQPage is valid and its questions and answers appear in the page text', async () => {
  for (const file of FAQ_PAGES) {
    const { faq, pageWords } = await pageFaq(file);
    const questions = faq.mainEntity;
    assert.ok(Array.isArray(questions), `${file}: mainEntity is not an array`);
    assert.ok(questions.length >= 3 && questions.length <= 6, `${file}: expected 3 to 6 questions, found ${questions.length}`);
    for (const item of questions) {
      assert.equal(item['@type'], 'Question', `${file}: item is not a Question`);
      assert.ok(item.name && typeof item.name === 'string', `${file}: question has no name`);
      assert.equal(item.acceptedAnswer?.['@type'], 'Answer', `${file}: ${item.name} has no Answer`);
      assert.ok(item.acceptedAnswer.text && typeof item.acceptedAnswer.text === 'string', `${file}: ${item.name} has no answer text`);
      assert.doesNotMatch(`${item.name} ${item.acceptedAnswer.text}`, /\b(?:chance|odds|guarantee)\b/i, `${file}: ${item.name} uses a banned word`);
      assert.ok(pageWords.includes(words(item.name)), `${file}: question text is not in the page: ${item.name}`);
      assert.ok(pageWords.includes(words(item.acceptedAnswer.text)), `${file}: answer text is not in the page: ${item.acceptedAnswer.text}`);
    }
  }
});

test('the same FAQ question is not used on two chosen pages', async () => {
  const seen = new Map();
  for (const file of FAQ_PAGES) {
    const { faq } = await pageFaq(file);
    for (const item of faq.mainEntity) {
      const key = words(item.name);
      assert.equal(seen.has(key), false, `${file} repeats the question from ${seen.get(key)}: ${item.name}`);
      seen.set(key, file);
    }
  }
});

test('pages without visible FAQ questions carry Article markup, not FAQPage', async () => {
  for (const file of NO_FAQ_PAGES) {
    const { docs, pageWords, canonicalHref } = await parseLd(file);
    assert.equal(docs.flatMap((doc) => collectFaq(doc)).length, 0, `${file} must not carry FAQPage markup`);
    assert.equal(docs.flatMap((doc) => collectType(doc, 'Question')).length, 0, `${file} must not carry Question markup`);
    const article = docs.flatMap((doc) => collectType(doc, 'Article'))[0];
    assert.ok(article, `${file} must have Article markup`);
    assert.ok(pageWords.includes(words(article.headline)), `${file}: headline is not in the page: ${article.headline}`);
    assert.equal(article.url, canonicalHref, `${file}: Article url is not the canonical URL`);
  }
});
