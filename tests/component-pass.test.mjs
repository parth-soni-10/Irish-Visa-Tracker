import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, '.pages-dist');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const readDist = (file) => fs.readFileSync(path.join(DIST, file), 'utf8');

test('the theme control carries a sun and moon icon beside the current-theme label', () => {
  assert.ok(fs.existsSync(DIST), 'run npm run build first');
  for (const file of ['index.html', 'status.html', '404.html', 'visa.html']) {
    const html = readDist(file);
    const buttons = [...html.matchAll(/<button[^>]*data-theme-toggle[\s\S]*?<\/button>/g)].map((match) => match[0]);
    assert.equal(buttons.length, 2, `${file} needs the desktop and menu theme controls`);
    for (const button of buttons) {
      assert.match(button, /class="sitebar-pref-icon sitebar-pref-icon-sun"[^>]*aria-hidden="true"/);
      assert.match(button, /class="sitebar-pref-icon sitebar-pref-icon-moon"[^>]*aria-hidden="true"[^>]*hidden/);
      assert.match(button, /<span data-theme-label>Light<\/span>/);
    }
  }
  const script = read('site-chrome.js');
  assert.match(script, /sun\.toggleAttribute\('hidden', dark\);/);
  assert.match(script, /moon\.toggleAttribute\('hidden', !dark\);/);
});

test('each phone bottom-bar link has one decorative icon and keeps its text label', () => {
  assert.ok(fs.existsSync(DIST), 'run npm run build first');
  const home = readDist('index.html');
  const tabbar = home.match(/<nav class="mobile-tabbar"[\s\S]*?<\/nav>/)[0];
  const links = [...tabbar.matchAll(/<a\b[^>]*>[\s\S]*?<\/a>/g)].map((match) => match[0]);
  assert.equal(links.length, 4);
  for (const link of links) {
    assert.equal((link.match(/<svg class="tabbar-icon"[^>]*aria-hidden="true"/g) || []).length, 1);
    assert.match(link, /<span>[^<]+<\/span>/);
  }
  const css = read('styles/blueprint.css');
  assert.match(css, /\.mobile-tabbar a \{[\s\S]*?flex-direction: column;/);
});

test('the scroll-to-top control clears the phone bottom bar', () => {
  const css = read('styles/index.css');
  const phone = css.slice(css.lastIndexOf('@media (max-width: 960px)'));
  assert.match(phone, /#visa-dash \.scroll-top-btn \{[\s\S]*?bottom: calc\(56px \+ 18px \+ env\(safe-area-inset-bottom\)\);/);
});

test('printing hides the phone bottom bar while screen keeps it', () => {
  const css = read('styles/blueprint.css');
  const print = css.slice(css.indexOf('@media print'));
  assert.match(print, /\.mobile-tabbar\s*\{\s*display:\s*none\s*!important;/);
  assert.match(css, /@media \(max-width: 960px\)[\s\S]*?\.mobile-tabbar\s*\{[\s\S]*?display:\s*grid;/);
});

test('the old dark emerald fill no longer overrides secondary buttons', () => {
  const css = read('styles/index.css');
  assert.doesNotMatch(css, /html\[data-theme="dark"\] #visa-dash \.btn\s*\{\s*background: #047857/);
  assert.doesNotMatch(css, /html\[data-theme="dark"\] #visa-dash \.btn:hover\s*\{\s*background: #065f46/);
  assert.match(css, /#visa-dash\[data-theme="dark"\] \.btn:not\(\.secondary\):not\(\.ghost\)/);
});

test('the 404 page has display digits, a labelled search and readable links', () => {
  assert.ok(fs.existsSync(DIST), 'run npm run build first');
  const html = readDist('404.html');
  assert.match(html, /<span class="notfound-digits" aria-hidden="true">404<\/span>/);
  assert.doesNotMatch(html, /notfound-kicker/, 'the 404 page has no eyebrow above its heading');
  assert.match(html, /<form class="notfound-search" action="\/" method="get" role="search">/);
  assert.match(html, /name="q"/);
  assert.match(html, /name="tracker" value="visa"/);
  assert.match(html, /name="tab" value="search"/);
  const links = html.match(/<nav class="notfound-links"[^>]*>([\s\S]*?)<\/nav>/);
  assert.ok(links, 'the 404 links need their own labelled nav');
  assert.deepEqual(
    [...links[1].matchAll(/<a\b[^>]*>([^<]+)<\/a>/g)].map((match) => match[1]),
    ['Back to the tracker', 'Sitemap', 'Agent guide', 'About'],
  );
  const css = read('styles/blueprint.css');
  assert.match(css, /\.notfound-digits \{[\s\S]*?font-family: var\(--bp-font-display\);/);
  const notFound = /\.notfound-links a \{[^}]*?min-height: 44px;[^}]*?font-size:\s*var\((--t\d+)\);/.exec(css);
  assert.ok(notFound, 'notfound links use the 13px type token');
  assert.match(read('styles/design-tokens.css'), new RegExp(`${notFound[1]}:\\s*13px;`));
});
