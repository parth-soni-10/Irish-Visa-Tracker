import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

test('the my-case page is registered, routable and linked from the footer', () => {
  const html = read('my-case.html');
  for (const id of [
    'my-case-recheck', 'my-case-watchlist', 'my-case-timeline',
    'my-case-recent', 'my-case-saved-form', 'my-case-saved-list',
    'my-case-bulk-form', 'my-case-appeal-form',
  ]) {
    assert.match(html, new RegExp(`id="${id}"`), `${id} is missing`);
  }
  assert.match(html, /scripts\/my-case\.js/);
  assert.match(read('functions/_router.js'), /path: "\/my-case"/);
  assert.match(read('tools/site-chrome.mjs'), /file: 'my-case\.html'/);
  assert.match(read('tools/site-chrome.mjs'), /href="\/my-case"/);
  assert.match(read('sitemap.xml'), /\/my-case<\/loc>/);
});

test('the my-case script reuses the tracker storage keys and the search API', () => {
  const script = read('scripts/my-case.js');
  assert.match(script, /'visa-watchlist'/);
  assert.match(script, /'visa-recent-searches'/);
  assert.match(script, /'visa-saved-searches'/);
  assert.match(script, /\/api\/search/);
  // The appeal calculator never assumes a deadline; it requires the letter.
  assert.match(read('my-case.html'), /does not assume a deadline/i);
  assert.match(script, /from your letter/i);
});
