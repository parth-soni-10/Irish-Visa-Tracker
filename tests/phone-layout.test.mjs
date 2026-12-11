import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, '.pages-dist');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const readDist = (file) => fs.readFileSync(path.join(DIST, file), 'utf8');

test('phone chrome: one sticky header, one stamp, four tab links', () => {
  assert.ok(fs.existsSync(DIST), 'run npm run build first');
  const home = readDist('index.html');

  const tabbar = home.match(/<nav class="mobile-tabbar"[\s\S]*?<\/nav>/);
  assert.ok(tabbar, 'the four-item bottom bar is missing');
  const labels = [...tabbar[0].matchAll(/<a\b[^>]*>([^<]+)<\/a>/g)].map((match) => match[1]);
  assert.deepEqual(labels, ['Today', 'Offices', 'Find office', 'Help']);

  const stamp = home.match(/<p class="iv-stamp"[^>]*data-iv-stamp[^>]*>([\s\S]*?)<\/p>/);
  assert.ok(stamp, 'the shared last-updated stamp is missing');
  assert.match(stamp[1], /Last updated/);
  assert.match(stamp[1], /checked/);

  assert.match(home, /<meta name="viewport" content="[^"]*viewport-fit=cover/);
  assert.match(home, /class="sitebar"/);
  assert.match(home, /class="sitebar-menu"/);

  // The stamp is generated in one place, so every built page carries the same words.
  for (const file of ['help.html', 'status.html', 'new-delhi-visa-decisions.html', 'visa.html']) {
    const page = readDist(file);
    assert.ok(page.includes('class="iv-stamp"'), `${file} has no stamp`);
    assert.ok((page.match(/<nav class="mobile-tabbar"/g) || []).length === 1, `${file} needs one bottom bar`);
    assert.ok((page.match(/aria-label="Site"/g) || []).length === 1, `${file} needs one site nav`);
  }
});

test('phone touch and width rules are in the shared chrome sheet', () => {
  // The phone rules live in blueprint.css, which every template loads last.
  const css = read('styles/blueprint.css');
  assert.match(css, /\.sitebar\s*\{[^}]*position:\s*sticky/s);
  assert.match(css, /\.mobile-tabbar\s*\{[^}]*position:\s*fixed/s);
  assert.match(css, /overflow-x:\s*clip/);
  assert.match(css, /safe-area-inset-bottom/);
  assert.match(css, /min-height:\s*44px/);
  assert.match(css, /font-size:\s*16px/);
});

test('office pages keep the search and chips above a long list', () => {
  assert.ok(fs.existsSync(DIST), 'run npm run build first');
  const page = readDist('new-delhi-visa-decisions.html');
  assert.match(page, /class="office-dock no-print"/);
  assert.match(page, /class="office-chips" aria-label="Visa offices"/);
  assert.equal((page.match(/type="search"/g) || []).length, 1);
  assert.match(page, /enterkeyhint="search"/);
  assert.match(page, /inputmode="numeric"/);
  assert.match(read('styles/blueprint.css'), /\.office-dock\s*\{[\s\S]*?position:\s*sticky/);
});

test('the four data states use one shared set of words', () => {
  const state = read('scripts/state-copy.js');
  for (const key of ['loading', 'empty', 'stale', 'failed', 'retry']) {
    assert.match(state, new RegExp(`${key}:`), `state copy is missing ${key}`);
  }
  const app = read('scripts/index.js');
  assert.match(app, /stateCopy\('failed'/);
  assert.match(app, /stateCopy\('stale'/);
  assert.match(app, /stateCopy\('loading'/);
  assert.match(app, /stateCopy\('retry'/);
});

test('the home page stays under its phone weight and link budget', () => {
  assert.ok(fs.existsSync(DIST), 'run npm run build first');
  const home = readDist('index.html');
  assert.ok(Buffer.byteLength(home, 'utf8') < 120 * 1024, `home is ${(Buffer.byteLength(home) / 1024).toFixed(1)} KiB`);
  assert.ok((home.match(/<a\b/g) || []).length < 100, 'home keeps a link wall');
  assert.match(home, /class="home-today"/);
  assert.match(home, /class="home-office-strip"/);
});
