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
  const labels = [...tabbar[0].matchAll(/<a\b[^>]*>[\s\S]*?<span>([^<]+)<\/span><\/a>/g)].map((match) => match[1]);
  assert.deepEqual(labels, ['Latest', 'Offices', 'Check case', 'Help']);
  assert.equal((tabbar[0].match(/class="tabbar-icon"/g) || []).length, 4, 'each bottom-bar link needs one decorative icon');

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

const tokenCss = read('styles/design-tokens.css');
const tokenValues = new Map([...tokenCss.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;}{]+);/gi)].map((m) => [m[1], m[2].trim()]));

function resolveSize(value, local = new Map()) {
  let text = value.trim();
  for (let i = 0; i < 6; i += 1) {
    const next = text.replace(/var\((--[a-z0-9-]+)\)/gi, (m, name) => tokenValues.get(name) || local.get(name) || m);
    if (next === text) break;
    text = next;
  }
  const px = /^([\d.]+)px$/.exec(text);
  return px ? Number(px[1]) : null;
}

function fontSizesFor(css, needle) {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const local = new Map([...clean.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;}{]+);/gi)].map((m) => [m[1], m[2].trim()]));
  const sizes = [];
  const blocks = /([^{}]+)\{([^{}]*)\}/g;
  let match;
  while ((match = blocks.exec(clean))) {
    if (!match[1].includes(needle)) continue;
    for (const size of match[2].matchAll(/font-size:\s*([^;!}]+)/gi)) {
      const px = resolveSize(size[1], local);
      if (px !== null) sizes.push(px);
    }
  }
  return sizes;
}

test('page meta and small notes stay at 13px or more', () => {
  for (const file of ['pages.css', 'styles/blueprint.css', 'styles/index.css']) {
    const css = read(file);
    for (const needle of ['.page-meta', '.small-note']) {
      for (const size of fontSizesFor(css, needle)) {
        assert.ok(size >= 13, `${file} ${needle} is ${size}px`);
      }
    }
  }
});

test('/visa puts the office strip above the tabs, outside the tab body', () => {
  const html = read('visa.html');
  const strip = html.indexOf('id="visa-office-strip"');
  const tabs = html.indexOf('class="navpills"');
  const body = html.indexOf('id="tab-body"');
  assert.ok(strip > -1, 'the office strip is missing');
  assert.ok(strip < tabs, 'the office strip must come before the tabs');
  assert.ok(tabs < body, 'the tabs must come before the tab body');
  assert.equal((html.match(/class="home-office-strip"/g) || []).length, 1, 'the strip is duplicated');
  const app = read('scripts/index.js');
  const lookup = app.slice(app.indexOf('function homeLookupHTML'), app.indexOf('function loadOfficeLookupMeta'));
  assert.doesNotMatch(lookup, /home-office-strip/, 'the Search tab must not rebuild the strip');
});

test('phone touch and width rules are in the shared chrome sheet', () => {
  // The phone rules live in blueprint.css, which every template loads last.
  const css = read('styles/blueprint.css');
  assert.match(css, /\.sitebar\s*\{[^}]*position:\s*sticky/s);
  assert.match(css, /\.mobile-tabbar\s*\{[^}]*position:\s*fixed/s);
  assert.match(css, /overflow-x:\s*clip/);
  assert.match(css, /safe-area-inset-bottom/);
  assert.match(css, /min-height:\s*44px/);
  const phoneSizes = [...css.matchAll(/font-size:\s*(?:16px|var\((--t\d+)\))/g)];
  assert.ok(phoneSizes.some((m) => !m[1] || tokenValues.get(m[1]) === '16px'), 'phone text rule keeps 16px');
});

test('breadcrumb links have a 44px target on phone layouts', () => {
  const css = read('styles/blueprint.css');
  assert.match(css, /@media \(max-width: 760px\) \{[\s\S]*?\.breadcrumbs a \{[\s\S]*?justify-content: center;[\s\S]*?min-width: 44px;/);
  const pages = read('pages.css');
  assert.match(pages, /@media \(max-width: 760px\) \{[\s\S]*?\.breadcrumbs a,[\s\S]*?min-height: 44px;/);
});

test('table links have a 44px target on phone layouts', () => {
  const pages = read('pages.css');
  assert.match(pages, /@media \(max-width: 760px\) \{[\s\S]*?td > a,\s+th > a,\s+\.office-table a,\s+\.compare-table a \{\s+justify-content: center;\s+min-width: 44px;/);
});

test('check answer links have a 44px target on phone layouts', () => {
  const pages = read('pages.css');
  assert.match(pages, /@media \(max-width: 760px\) \{[\s\S]*?\.answer-links > a,[\s\S]*?min-height: 44px;/);
});

test('the header menu summary is a 44px target at 320px', () => {
  const css = read('styles/blueprint.css');
  assert.match(css, /\.sitebar-menu > summary \{[\s\S]*?min-height: 44px;[\s\S]*?min-width: 44px;/);
});

test('long unbroken text wraps at the document root', () => {
  const css = read('styles/blueprint.css');
  assert.match(css, /body \{[\s\S]*?overflow-wrap:\s*anywhere;/);
});

test('office pages keep the search and chips above a long list', () => {
  assert.ok(fs.existsSync(DIST), 'run npm run build first');
  const page = readDist('new-delhi-visa-decisions.html');
  assert.match(page, /class="office-dock no-print"/);
  assert.match(page, /class="office-chips" aria-label="Visa offices"/);
  assert.equal((page.match(/type="search"/g) || []).length, 1);
  assert.match(page, /enterkeyhint="search"/);
  assert.match(page, /inputmode="numeric"/);
  const blueprint = read('styles/blueprint.css');
  assert.match(blueprint, /@media\s*\(max-width:\s*760px\)\s*\{[\s\S]*?\.office-dock\s*\{[\s\S]*?position:\s*static/);
  assert.doesNotMatch(blueprint, /\.office-dock\s*\{[^}]*position:\s*sticky/);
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
  // The monthly archive adds one link per month (12), the share and alert
  // blocks add four links, the channel follow links add four more (body and
  // footer), and the forecast scoreboard adds one quick link plus its nav and
  // footer links. Keep a ceiling anyway: a future section must not turn the
  // home page into a wall.
  assert.ok((home.match(/<a\b/g) || []).length < 132, 'home keeps a link wall');
  assert.match(home, /class="home-today"/);
  assert.match(home, /class="home-office-strip"/);
});
