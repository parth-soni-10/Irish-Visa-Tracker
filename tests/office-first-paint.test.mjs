import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { OFFICE_SLUGS } from '../shared/offices.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, '.pages-dist');
const read = (file) => fs.readFileSync(file, 'utf8');
const readDist = (file) => read(path.join(DIST, file));

test('office pages inline only the first-screen CSS and defer the rest', () => {
  assert.ok(fs.existsSync(DIST), 'run npm run build first');
  for (const slug of OFFICE_SLUGS) {
    const file = `${slug}-visa-decisions.html`;
    const html = readDist(file);
    const bytes = Buffer.byteLength(html);
    assert.ok(bytes < 150 * 1024, `${file} is ${(bytes / 1024).toFixed(1)} KiB`);
    const style = html.match(/<style>([\s\S]*?)<\/style>/);
    assert.ok(style, `${file} has no inline first-paint style`);
    // Design tokens are inlined with the critical rules to remove the last
    // render-blocking stylesheet request (Lighthouse saved 90-150 ms).
    assert.ok(Buffer.byteLength(style[1]) < 86 * 1024, `${file} inline style is too large`);
    assert.ok(!/<link[^>]+rel="stylesheet"[^>]+href="\/styles\/design-tokens\.css/i.test(html), `${file} still has a render-blocking design-tokens link`);
    assert.match(style[1], /html\[data-theme=dark\]/, `${file} inline style lost the dark theme tokens`);
    assert.match(html, /data-late-css="\/styles\/office-extras-[a-f0-9]+\.css"/);
    assert.match(html, /<noscript><link rel="stylesheet" href="\/styles\/office-extras-[a-f0-9]+\.css"><\/noscript>/);
    assert.match(html, /<script src="\/scripts\/(?:office-deferred|site-bundle)\.js(?:\?[^" ]*)?"[^>]*><\/script>/);
    const marker = html.indexOf('<!-- first-paint:end -->');
    assert.ok(marker > -1, `${file} has no first-paint marker`);
    assert.ok(marker < html.indexOf('<section class="page-answer"'), `${file} marker is after the answer block`);
  }
});

test('the deferred office sheet exists and is fetched after load', () => {
  assert.ok(fs.existsSync(DIST), 'run npm run build first');
  const html = readDist('new-delhi-visa-decisions.html');
  const href = /data-late-css="([^"]+)"/.exec(html)[1];
  const file = path.join(DIST, href.replace(/^\//, ''));
  assert.ok(fs.existsSync(file), `${href} is missing`);
  assert.ok(fs.statSync(file).size > 50 * 1024, `${href} is unexpectedly small`);
  const loader = read(path.join(ROOT, 'scripts/office-deferred.js'));
  assert.match(loader, /document\.documentElement\.getAttribute\('data-late-css'\)/);
  assert.match(loader, /addEventListener\('load'/);
  assert.match(loader, /requestAnimationFrame/);
});

test('Dublin keeps the full data link and fetches the recent rows separately', () => {
  assert.ok(fs.existsSync(DIST), 'run npm run build first');
  const html = readDist('dublin-visa-decisions.html');
  assert.match(html, /data-office-decisions-src="\/data\/embassy-dublin\.json"/);
  assert.match(html, /data-office-decisions-preview-src="\/data\/office-recent-decisions\.json"/);
  assert.match(html, /<a class="small-note" href="\/data\/embassy-dublin\.json">Open the full data file<\/a>/);
  assert.match(html, /<noscript><p class="small-note">JavaScript is off, so the paged list cannot open\. Read <a href="\/data\/embassy-dublin\.json">/);
  const app = read(path.join(ROOT, 'scripts/office-decisions.js'));
  assert.match(app, /afterFirstPaint\(loadPreview\)/);
  assert.match(app, /load\(true\)/);
  assert.match(app, /Load all /);
});

test('the shared recent-rows file is small and carries every office', () => {
  const file = path.join(ROOT, 'data/office-recent-decisions.json');
  const preview = JSON.parse(read(file));
  assert.ok(fs.statSync(file).size < 60 * 1024, 'the recent-rows file is too large');
  for (const slug of OFFICE_SLUGS) {
    const office = preview.offices[slug];
    assert.ok(office, `${slug} is missing from the recent rows`);
    assert.ok(Array.isArray(office.rows), `${slug} rows are not an array`);
    assert.ok(office.rows.length <= 100, `${slug} has more than 100 recent rows`);
    assert.ok(office.total >= office.rows.length, `${slug} total is smaller than its preview`);
    for (const row of office.rows) {
      assert.equal(row.length, 3, `${slug} row is not [date, number, decision]`);
      assert.match(row[0], /^\d{4}-\d{2}-\d{2}$/);
      assert.ok(row[1] && row[2], `${slug} row is incomplete`);
    }
  }
});
