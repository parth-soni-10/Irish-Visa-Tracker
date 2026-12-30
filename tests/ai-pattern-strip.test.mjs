import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { OFFICES } from '../shared/offices.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

test('primary screens use exact action labels instead of generic buttons', () => {
  assert.match(read('index.html'), /<button class="btn" type="submit">Check published decision<\/button>/);
  assert.match(read('check.html'), /<button class="btn primary" type="submit">Check published decision<\/button>/);
  assert.match(read('help.html'), /<button class="btn primary" type="submit">Check application number<\/button>/);
  assert.match(read('404.html'), /<button type="submit">Search tracker by number<\/button>/);
  assert.match(read('forecast-scoreboard.html'), /<a class="btn primary" href="\/visa\?tab=search">Check a published decision<\/a>/);
  for (const office of OFFICES) {
    const html = read(`${office.slug}-visa-decisions.html`);
    assert.ok(html.includes(`Check ${office.name} decisions`), office.slug + ' needs an exact search action');
    assert.match(html, /<button class="btn primary" type="submit">Check /, office.slug);
  }
  const script = read('scripts/index.js');
  assert.match(script, /id="search-submit">Search decisions<\/button>/);
  assert.match(script, /<span class="tracker-cta">Open ' \+ title\.toLowerCase\(\) \+ '<\/span>/);
  assert.doesNotMatch(script, /<span class="tracker-cta">Open<\/span>/);
  for (const file of ['index.html', 'check.html', 'help.html', '404.html']) {
    assert.doesNotMatch(read(file), />\s*(Check|Search|Open)\s*<\/button>/, file + ' keeps a generic button label');
  }
});

test('decorative eyebrows and retired success/sparkle CSS are gone', () => {
  const index = read('scripts/index.js');
  assert.doesNotMatch(index, /lookup-result-kicker/);
  assert.doesNotMatch(index, /<p class="lookup-result-kicker">Published decision<\/p>/);
  const css = read('styles/index.css');
  for (const dead of [
    'lookup-result-kicker',
    'home-lookup-kicker',
    'static-kicker',
    'sugg-success',
    'spark-pop',
    'check-draw',
    'alerts-push-item',
    'gn-goo',
    'gn-svg',
    'stutter-badge',
    'theme-switch',
    'lang-btn'
  ]) {
    assert.equal(css.includes(dead), false, `dead visual pattern remains: ${dead}`);
  }
  const officeBuilder = read('tools/build/office-pages.mjs');
  assert.doesNotMatch(officeBuilder, /^\s*kicker:/m, 'unused decorative kicker metadata is gone');
});

test('key task screens carry one filled primary action above the content', () => {
  for (const [file, needle] of [
    ['check.html', 'class="btn primary" type="submit">Check published decision'],
    ['help.html', 'class="btn primary" type="submit">Check application number'],
    ['forecast-scoreboard.html', 'class="btn primary" href="/visa?tab=search">Check a published decision'],
  ]) {
    const html = read(file);
    assert.ok(html.includes(needle), file + ' is missing its primary action');
    const main = html.slice(html.indexOf('<main'), html.indexOf('</main>'));
    assert.ok(main.indexOf(needle) < main.indexOf('</h2>') + 2500, file + ' primary action sits too far below the fold');
  }
});
