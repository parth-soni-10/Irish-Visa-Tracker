import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { auditSeo } from '../tools/seo-audit.mjs';
import { checkAssetBudget } from '../tools/asset-budget.mjs';

test('the built pages pass the SEO invariants', () => {
  assert.ok(fs.existsSync('.pages-dist'), 'run npm run build first');
  const { failures, warnings } = auditSeo();
  assert.deepEqual(failures, []);
  assert.deepEqual(warnings.filter((warning) => /title is \d+ chars/.test(warning)), []);
});

test('the homepage description names the six office queries', () => {
  const html = fs.readFileSync('.pages-dist/index.html', 'utf8');
  assert.match(
    html,
    /<meta name="description" content="Irish visa decisions for New Delhi, Beijing, Abu Dhabi, Abuja, Ankara and Dublin\./,
  );
});

test('every hreflang annotation points at the page that carries it', () => {
  // An annotation that names another URL tells a crawler this page is a
  // duplicate of that URL, and Bing drops annotated URLs with no return link,
  // so an invalid cluster can cost a page its place in the index.
  assert.ok(fs.existsSync('.pages-dist'), 'run npm run build first');
  let checked = 0;
  for (const file of fs.readdirSync('.pages-dist').filter((name) => name.endsWith('.html'))) {
    const html = fs.readFileSync(path.join('.pages-dist', file), 'utf8');
    const annotations = [...html.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)"/gi)];
    if (!annotations.length) continue;
    const canonical = (html.match(/<link rel="canonical" href="([^"]+)"/i) || [])[1];
    assert.ok(canonical, `${file}: hreflang without a canonical`);
    for (const [tag, lang, href] of annotations) {
      checked += 1;
      assert.equal(href, canonical, `${file}: hreflang ${lang} names ${href}, not ${canonical}`);
    }
  }
  assert.ok(checked > 0, 'no hreflang annotation was found in the built pages');
});

test('the shared asset directories stay inside their byte budgets', () => {
  assert.ok(fs.existsSync('.pages-dist'), 'run npm run build first');
  for (const row of checkAssetBudget()) {
    assert.ok(row.ok, `${row.dir} is ${(row.bytes / 1024).toFixed(0)} KiB, budget ${row.maxKiB} KiB`);
  }
});
