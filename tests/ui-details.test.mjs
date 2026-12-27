import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

test('25-point details: sitebar menu enters from its trigger with a reduced-motion fallback', () => {
  const css = read('site-chrome.css');
  assert.match(css, /\.ui \.sitebar-more-panel \{[^}]*transform-origin: top right;[^}]*animation: sitebar-panel-in 160ms/s);
  assert.match(css, /\@media \(max-width: 760px\)[\s\S]*?\.ui \.sitebar-more-panel \{ transform-origin: bottom center; \}/);
  const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
  assert.match(reduced, /\.ui \.sitebar-more-panel \{ animation: none; \}/);
});

test('25-point details: theme toggle uses a blurred icon swap and a circular wipe with fallback', () => {
  const js = read('site-chrome.js');
  assert.match(js, /!document\.startViewTransition/);
  assert.match(js, /document\.startViewTransition\(function \(\) \{ applyTheme\(next, true\); \}\)/);
  assert.match(js, /duration: 220/);
  assert.match(js, /pseudoElement: '::view-transition-new\(root\)'/);
  assert.match(js, /duration:160/);
  assert.match(js, /filter:'blur\(3px\)'/);
  assert.match(js, /prefers-reduced-motion: reduce/);
  assert.match(js, /classList\.add\('ui'\)/);
});

test('25-point details: dates, counters and status numbers use tabular numerals', () => {
  const css = read('styles/blueprint.css');
  const block = css.match(/\.mono,[\s\S]*?font-variant-numeric: tabular-nums;\s*\}/);
  assert.ok(block, 'tabular numerals rule is present');
  for (const selector of ['time', '.status-card strong', '.freshness-chip', '.office-freshness']) {
    assert.ok(block[0].includes(selector), `${selector} uses tabular numerals`);
  }
});

test('25-point details: tracker tab underline slides and respects reduced motion', () => {
  const css = read('styles/index.css');
  assert.match(css, /#visa-dash \.navpills::after \{[\s\S]*?width: var\(--tab-w, 0px\);[\s\S]*?transition: transform 180ms[^;]*width 180ms/);
  assert.match(css, /#visa-dash \.navpills\[data-sliding-tab\]::after \{ opacity: 1; \}/);
  assert.match(css, /#visa-dash \.navpills\[data-sliding-tab\] \.navpill\.active \{ border-bottom-color: transparent; \}/);
  assert.match(css, /#visa-dash \.navpills::after \{ transition: none; \}/);
  const js = read('scripts/index.js');
  assert.match(js, /n\.style\.cssText = '--tab-w:' \+ a\.offsetWidth \+ 'px;--tab-x:' \+ a\.offsetLeft \+ 'px'/);
  assert.match(js, /tabBar\(\);\s*\}/);
  assert.match(js, /addEventListener\('resize', tabBar\);/);
});

test('25-point details: copy and watchlist confirmations pulse once, errors shake, both 180ms', () => {
  const css = read('styles/index.css');
  assert.match(css, /#visa-dash \.lookup-result-btn\.is-confirmed \{ animation: ui-confirm-pulse 180ms ease-out !important; \}/);
  assert.match(css, /#visa-dash #home-search\.is-error-shake \{ animation: ui-error-shake 180ms/);
  assert.match(css, /#visa-dash \.lookup-result-btn\.is-confirmed,\s*#visa-dash #home-search\.is-error-shake \{ animation: none !important; \}/);
  const js = read('scripts/index.js');
  assert.match(js, /function restart\(el, cls\) \{ el\.classList\.remove\(cls\); el\.offsetWidth; el\.classList\.add\(cls\); \}/);
  assert.match(js, /status\.textContent = 'Application number copied\.';[\s\S]*?restart\(btn, 'is-confirmed'\);/);
  assert.match(js, /btn\.textContent = saved \? 'Tracking' : 'Save to watchlist';[\s\S]*?restart\(btn, 'is-confirmed'\);/);
  assert.match(js, /changed && next\.state === 'error' && input\) restart\(input, 'is-error-shake'\)/);
});

test('25-point details: revealed directory and guide rows stagger in, reduced motion disables it', () => {
  const css = read('styles/blueprint.css');
  assert.match(css, /@media \(prefers-reduced-motion: no-preference\) \{\s*\.bp-reveal \.office-directory-list > li,\s*\.bp-reveal \.landing-guides > \* \{ animation: bp-reveal-in 200ms/);
  assert.match(css, /animation-delay: 25ms;/);
  assert.match(css, /animation-delay: 100ms;/);
  assert.match(css, /::view-transition-old\(root\), ::view-transition-new\(root\), \.bp-reveal \{ animation: none; \}/);
});

test('25-point details: first chart tooltip waits then later tooltips are instant, keyboard stays instant', () => {
  const js = read('analytics-chart.js');
  assert.match(js, /var tipSeen = false, tipTimer = null, tipPending = 0;/);
  assert.match(js, /global\.setTimeout\(function \(\) \{\s*tipTimer = null;\s*tipSeen = true;\s*show\(tipPending\);\s*\}, 350\)/);
  assert.match(js, /if \(tipSeen\) return show\(index\);/);
  assert.match(js, /plot\.addEventListener\('pointerdown', function \(e\) \{\s*global\.clearTimeout\(tipTimer\); tipTimer = null; tipSeen = true;\s*show\(indexAt\(e\.clientX\)\);/s);
  assert.match(js, /el\.addEventListener\('focus', function \(\) \{ tipSeen = true; show\(state\.at\); \}\);/s);
});
