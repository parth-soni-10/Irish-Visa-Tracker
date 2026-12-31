import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

test('the check page carries the saved-case tools and the old URL redirects', () => {
  const html = read('.pages-dist/check.html');
  for (const id of [
    'my-case-recheck', 'my-case-watchlist', 'my-case-timeline',
    'my-case-recent', 'my-case-saved-form', 'my-case-saved-list',
    'my-case-bulk-form', 'my-case-appeal-form',
  ]) {
    assert.match(html, new RegExp(`id="${id}"`), `${id} is missing`);
  }
  assert.match(html, /scripts\/my-case\.js/);
  assert.match(read('functions/_lib/core/_router.js'), /path: "\/check"/);
  assert.match(read('functions/_lib/core/_router-shared.js'), /\["\/my-case", "\/check#saved"\]/);
  assert.match(read('tools/build/site-chrome.mjs'), /file: 'check\.html'/);
  assert.match(read('tools/build/site-chrome.mjs'), /'\/check'/);
  assert.match(read('sitemap.xml'), /\/check<\/loc>/);
  assert.doesNotMatch(read('sitemap.xml'), /\/my-case</);
});

test('the my-case script reuses the tracker storage keys and the search API', () => {
  const script = read('scripts/my-case.js');
  assert.match(script, /'visa-watchlist'/);
  assert.match(script, /'visa-recent-searches'/);
  assert.match(script, /'visa-saved-searches'/);
  assert.match(script, /\/api\/search/);
  // The appeal calculator never assumes a deadline; it requires the letter.
  assert.match(read('.pages-dist/check.html'), /does not assume a deadline/i);
  assert.match(script, /from your letter/i);
});

test('the check page carries dismiss controls for saved, bulk, appeal and finder results', () => {
  const html = read('.pages-dist/check.html');
  for (const id of [
    'my-case-recheck-status-dismiss',
    'my-case-saved-status-dismiss',
    'my-case-bulk-status-dismiss',
    'my-case-appeal-result-dismiss',
    'office-finder-result-dismiss',
  ]) {
    assert.match(html, new RegExp(`id="${id}"[^>]*hidden[^>]*>Dismiss result<\\/button>`), `${id} is missing`);
  }
  assert.match(read('scripts/my-case.js'), /setStatusText/);
  assert.match(read('scripts/find-office.js'), /office-finder-result-dismiss/);
  // The office finder fragment is generated; keep its dismiss control in the
  // generator as well as in the checked-in content/merged copy.
  assert.match(read('tools/build/growth-pages.mjs'), /id="office-finder-result-dismiss"/);
  assert.match(read('content/merged/find-my-office.html'), /id="office-finder-result-dismiss"/);
});
