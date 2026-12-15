import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitCssForFirstPaint } from '../tools/build/css-split.mjs';

const page = `<!DOCTYPE html><html lang="en"><head><title>t</title></head><body>
<div id="visa-dash">
  <nav class="navpills" aria-label="Sections"><button class="navpill" data-tab="search">Search</button></nav>
  <section class="page-title-block"><p class="page-meta">meta</p></section>
</div>
</body></html>`;

test('rules for the served shell stay inline and unrendered surfaces defer', () => {
  const css = ':root{--ink:#111}'
    + '.navpill{color:#111;font-weight:600}'
    + '.page-meta{color:#222}'
    + '.history-row{color:#333}'
    + '.result-card{padding:8px}';
  const { critical, deferred, criticalRules, deferredRules } = splitCssForFirstPaint(css, [page]);
  assert.match(critical, /:root\{--ink:#111\}/);
  assert.match(critical, /\.navpill\{/);
  assert.match(critical, /\.page-meta\{/);
  assert.doesNotMatch(critical, /\.history-row\{/);
  assert.doesNotMatch(critical, /\.result-card\{/);
  assert.match(deferred, /\.history-row\{/);
  assert.match(deferred, /\.result-card\{/);
  assert.equal(criticalRules + deferredRules, 5);
});

test('a state variant of a rendered element stays inline', () => {
  // The scripts add .active to a pill the shell already renders; the selected
  // tab must not wait for the deferred sheet.
  const { critical, deferred } = splitCssForFirstPaint(
    '.navpill.active{color:#fff}.navpill:hover{color:#eee}.history-row.active{color:#000}',
    [page],
  );
  assert.match(critical, /\.navpill\.active\{/);
  assert.match(critical, /\.navpill:hover\{/);
  assert.doesNotMatch(deferred, /\.navpill/);
  assert.match(deferred, /\.history-row\.active\{/);
});

test('custom properties, font faces and keyframes are always inline', () => {
  const css = '@font-face{font-family:X;src:url(/x.woff2)}'
    + '@keyframes spin{from{transform:rotate(0)}to{transform:rotate(360deg)}}'
    + '.result-card{animation:spin 1s}';
  const { critical, deferred } = splitCssForFirstPaint(css, [page]);
  assert.match(critical, /@font-face\{/);
  assert.match(critical, /@keyframes spin\{/);
  assert.doesNotMatch(critical, /\.result-card\{/);
  assert.match(deferred, /\.result-card\{/);
});

test('media queries are preserved and split by the rules inside them', () => {
  const css = '@media(max-width:480px){.page-meta{font-size:11px}.result-card{padding:2px}}';
  const { critical, deferred } = splitCssForFirstPaint(css, [page]);
  assert.equal(critical.includes('@media(max-width:480px){.page-meta{font-size:11px}}'), true);
  assert.equal(deferred.includes('@media(max-width:480px){.result-card{padding:2px}}'), true);
});

test('the split neither drops nor duplicates a rule', () => {
  const css = '.navpill{color:#111}.result-card{padding:8px}@media (min-width:900px){.history-row{color:#444}}'
    + '.navpill.active{color:#fff}:root{--x:1}';
  const { critical, deferred } = splitCssForFirstPaint(css, [page, page]);
  const combined = critical + deferred;
  for (const rule of ['.navpill{color:#111}', '.result-card{padding:8px}', '.history-row{color:#444}', '.navpill.active{color:#fff}', ':root{--x:1}']) {
    assert.equal(combined.split(rule).length - 1, 1, `${rule} appears exactly once`);
  }
});
