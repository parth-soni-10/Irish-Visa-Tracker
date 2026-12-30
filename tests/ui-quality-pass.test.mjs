import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as cheerio from 'cheerio';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, '.pages-dist');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

function walkHtml(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkHtml(full, out);
    else if (entry.name.endsWith('.html')) out.push(full);
  }
  return out;
}

function tokens() {
  const css = read('styles/design-tokens.css');
  return Object.fromEntries([...css.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;{}]+);/gi)].map((m) => [m[1], m[2].trim()]));
}

function resolved(tokensMap, name) {
  let value = tokensMap[name] || '';
  for (let i = 0; i < 6; i += 1) {
    const next = value.replace(/var\((--[a-z0-9-]+)\)/gi, (_, key) => tokensMap[key] || '');
    if (next === value) break;
    value = next;
  }
  return value.trim();
}

function luminance(hex) {
  const value = hex.replace('#', '');
  const channels = value.length === 3
    ? value.split('').map((c) => parseInt(c + c, 16))
    : [value.slice(0, 2), value.slice(2, 4), value.slice(4, 6)].map((c) => parseInt(c, 16));
  const linear = channels.map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrast(a, b) {
  const l1 = luminance(a);
  const l2 = luminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

test('the three neutral text roles meet 4.5:1 in both themes', () => {
  const map = tokens();
  for (const theme of ['light', 'dark']) {
    const selector = theme === 'light' ? ':root' : 'html[data-theme="dark"]';
    const block = read('styles/design-tokens.css').slice(read('styles/design-tokens.css').indexOf(selector));
    const roles = {};
    for (const name of ['--iv-role-bg', '--iv-role-text', '--iv-role-text-secondary', '--iv-role-text-muted', '--iv-role-accent']) {
      const match = block.match(new RegExp(`${name}:\\s*([^;]+);`));
      assert.ok(match, `${theme} ${name} is defined`);
      roles[name] = resolved(map, match[1].trim().replace(/^var\((--[^)]+)\)$/, '$1'));
    }
    const shades = new Set([roles['--iv-role-text'], roles['--iv-role-text-secondary'], roles['--iv-role-text-muted']]);
    assert.equal(shades.size, 3, `${theme} has three distinct neutral text shades`);
    for (const role of ['--iv-role-text', '--iv-role-text-secondary', '--iv-role-text-muted']) {
      const ratio = contrast(roles[role], roles['--iv-role-bg']);
      assert.ok(ratio >= 4.5, `${theme} ${role} is ${ratio.toFixed(2)}:1 on the page background`);
    }
    assert.ok(contrast(roles['--iv-role-accent'], roles['--iv-role-bg']) >= 3, `${theme} accent is visible on the page background`);
  }
});

test('dark theme uses the tinted palette, lightness elevation and readable softened states', () => {
  const map = tokens();
  const hex = (name) => resolved(map, name);
  const ratio = (a, b) => contrast(hex(a), hex(b));
  for (const [fg, bg, min] of [
    ['--c218', '--c212', 4.5], ['--c219', '--c212', 4.5], ['--c220', '--c212', 4.5],
    ['--c218', '--c213', 4.5], ['--c222', '--c221', 4.5], ['--c219', '--c221', 4.5],
    ['--c220', '--c221', 4.5], ['--c225', '--c212', 4.5], ['--c230', '--c212', 4.5],
    ['--c232', '--c212', 4.5], ['--c234', '--c212', 4.5], ['--c225', '--c228', 4.5],
    ['--c230', '--c231', 4.5], ['--c232', '--c233', 4.5], ['--c218', '--c214', 4.5],
  ]) {
    assert.ok(ratio(fg, bg) >= min, `${fg} on ${bg} is ${ratio(fg, bg).toFixed(2)}:1`);
  }
  assert.ok(luminance(hex('--c213')) > luminance(hex('--c212')), 'raised surface is lighter than the page');
  assert.ok(luminance(hex('--c214')) > luminance(hex('--c213')), 'menus and sheets are lighter than cards');
  assert.ok(luminance(hex('--c221')) < luminance(hex('--c212')), 'navigation is dimmer than the page');
  for (const file of ['pages.css', 'site-chrome.css', 'styles/index.css', 'styles/blueprint.css', 'styles/monthly-report.css']) {
    const css = read(file);
    assert.match(css, /html\[data-theme=['"]dark['"]\]|#visa-dash\[data-theme=['"]dark['"]\]/, `${file} has a dark block`);
  }
  const blueprint = read('styles/blueprint.css');
  assert.match(blueprint, /html\[data-theme='dark'\] \.sitebar-more-panel[\s\S]*?background: var\(--bp-paper-3\)/);
  assert.match(blueprint, /html\[data-theme='dark'\] main img[\s\S]*?filter: brightness\(\.88\) contrast\(1\.02\)/);
  assert.match(blueprint, /box-shadow: inset 0 1px 0 var\(--c239\)/);
  assert.match(blueprint, /html\[data-theme='dark'\] #visa-dash h1[\s\S]*?font-weight: 500/);
});

test('every decorative icon in the built site uses the one 1.8 stroke width', () => {
  assert.ok(fs.existsSync(DIST), 'run npm run build first');
  const bad = [];
  for (const file of walkHtml(DIST)) {
    const html = fs.readFileSync(file, 'utf8');
    for (const match of html.matchAll(/<svg\b[^>]*\baria-hidden="true"[^>]*>/gi)) {
      const stroke = match[0].match(/\bstroke-width="([^"]+)"/i);
      if (stroke && stroke[1] !== '1.8') bad.push(`${path.relative(DIST, file)}: stroke-width ${stroke[1]}`);
    }
  }
  assert.deepEqual(bad, []);
  for (const file of ['scripts/index.js', 'scripts/index-tabs.js', 'site-chrome.js']) {
    const source = read(file);
    assert.doesNotMatch(source, /stroke-width="(?!1\.8)/, `${file} icon stroke`);
  }
});

test('every built page has one h1 and never skips a heading level', () => {
  assert.ok(fs.existsSync(DIST), 'run npm run build first');
  for (const file of walkHtml(DIST)) {
    const $ = cheerio.load(fs.readFileSync(file, 'utf8'));
    $('script, style, template').remove();
    const headings = $('h1, h2, h3, h4, h5, h6').toArray()
      .filter((element) => !('hidden' in element.attribs) && element.attribs['aria-hidden'] !== 'true')
      .map((element) => Number(element.tagName.slice(1)));
    assert.equal(headings.filter((level) => level === 1).length, 1, `${path.relative(DIST, file)} has one h1`);
    for (let i = 1; i < headings.length; i += 1) {
      assert.ok(headings[i] - headings[i - 1] <= 1, `${path.relative(DIST, file)} skips from h${headings[i - 1]} to h${headings[i]}`);
    }
  }
});

test('shared components keep hover, focus, disabled, loading, empty and result states', () => {
  const blueprint = read('styles/blueprint.css');
  const pages = read('pages.css');
  const index = read('styles/index.css');
  for (const layer of [blueprint, pages]) {
    assert.match(layer, /\.btn:hover/);
    assert.match(layer, /\.btn:focus-visible/);
    assert.match(layer, /\.btn:disabled/);
    assert.match(layer, /\.btn\[aria-disabled/);
  }
  assert.match(blueprint, /input:focus-visible/);
  assert.match(blueprint, /select:focus-visible/);
  assert.match(blueprint, /textarea:focus-visible/);
  assert.match(index, /#visa-dash \.btn:focus-visible/);
  assert.match(index, /#visa-dash \.btn:disabled/);
  assert.match(pattern(index, blueprint), /\.skel/);
  assert.match(pattern(index, blueprint), /\.empty|\.case-empty/);
  assert.match(pages, /\.case-status\.is-ok/);
  assert.match(blueprint, /\.is-error/);
});

function pattern(...sources) {
  return sources.join('\n');
}
