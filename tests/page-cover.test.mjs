/**
 * Build-time page-cover tests.
 *
 *   node --test tests/page-cover.test.mjs
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { wrapPageCoverHtml } from '../tools/page-cover.mjs';

const page = `<!doctype html>
<html><body>
<main id="main-content" class="page">
<nav class="breadcrumbs"><a href="/">Home</a></nav>
<p class="page-kicker">Office</p>
<h1>New Delhi visa decisions</h1>
<p class="page-subhead">India</p>
<p class="page-lede">The latest official file.</p>
<section><h2>What changed</h2></section>
</main>
</body></html>`;

test('wraps the heading through the page lede and leaves the rest in place', () => {
  const result = wrapPageCoverHtml(page);
  assert.equal(result.wrapped, true);
  assert.match(result.html, /<main[^>]*>\s*<div class="bp-page-cover" data-bp-cover>\s*<nav class="breadcrumbs">/);
  // The cover no longer repeats the brand/disclaimer strip from the header and footer.
  assert.doesNotMatch(result.html, /bp-cover-topline/);
  assert.match(result.html, /<p class="page-lede">The latest official file\.<\/p><\/div>\s*<section>/);
  assert.equal((result.html.match(/bp-page-cover/g) || []).length, 1);
  assert.equal((result.html.match(/<h1>/g) || []).length, 1);
});

test('is idempotent and does not wrap a second time', () => {
  const once = wrapPageCoverHtml(page).html;
  const twice = wrapPageCoverHtml(once);
  assert.equal(twice.wrapped, false);
  assert.equal(twice.reason, 'already-wrapped');
  assert.equal(twice.html, once);
});

test('uses the note class for the monthly wrap layout', () => {
  const monthly = page
    .replace('class="page"', 'class="wrap"')
    .replace('class="page-lede"', 'class="note"');
  const result = wrapPageCoverHtml(monthly);
  assert.equal(result.wrapped, true);
  assert.match(result.html, /<p class="note">The latest official file\.<\/p><\/div>/);
});

test('leaves pages without a main or heading untouched', () => {
  assert.deepEqual(wrapPageCoverHtml('<div>No main</div>'), {
    html: '<div>No main</div>',
    wrapped: false,
    reason: 'no-main'
  });
  const noHeading = '<main class="page"><p class="page-lede">No heading</p></main>';
  assert.equal(wrapPageCoverHtml(noHeading).wrapped, false);
  assert.equal(wrapPageCoverHtml(noHeading).reason, 'no-heading');
});
