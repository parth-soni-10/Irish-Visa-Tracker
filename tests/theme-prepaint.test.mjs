import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import {
  THEME_PREPAINT_HASH,
  THEME_PREPAINT_SCRIPT,
  injectThemePrepaint,
  themePrepaintProblems,
  themePrepaintTagHtml,
} from '../tools/build/theme-prepaint.mjs';
import { contentSecurityPolicy } from '../functions/_lib/core/_router.js';

const DIST = path.resolve(process.env.SITE_HTML_BASE || '.pages-dist');
const HEADERS = fs.readFileSync(path.resolve('.pages-dist/_headers'), 'utf8');

function htmlFiles(dir) {
  const out = [];
  const walk = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.html$/i.test(entry.name)) out.push(full);
    }
  };
  walk(dir);
  return out;
}

test('every served page carries the inline dark-theme pre-paint block in its head', () => {
  assert.ok(fs.existsSync(DIST), `built pages are missing; run npm run build first (${DIST})`);
  const files = htmlFiles(DIST);
  assert.ok(files.length > 100, `expected the full served tree, found ${files.length} HTML page(s)`);
  const failures = [];
  for (const file of files) {
    const problems = themePrepaintProblems(fs.readFileSync(file, 'utf8'));
    if (problems.length) failures.push(`${path.relative(DIST, file)}: ${problems.join('; ')}`);
  }
  assert.deepEqual(failures, [], failures.join('\n'));
});

test('the inline theme pre-paint hash matches the CSP in _headers and the router', () => {
  assert.equal(
    THEME_PREPAINT_HASH,
    'sha256-' + createHash('sha256').update(THEME_PREPAINT_SCRIPT, 'utf8').digest('base64'),
  );
  const staticPolicy = HEADERS.split(/\r?\n/).find((line) => line.trim().startsWith('Content-Security-Policy:'));
  assert.ok(staticPolicy, 'expected a Content-Security-Policy line in _headers');
  assert.ok(staticPolicy.includes(`'${THEME_PREPAINT_HASH}'`), '_headers CSP lacks the theme pre-paint hash');
  const routerPolicy = contentSecurityPolicy();
  assert.ok(routerPolicy.includes(`'${THEME_PREPAINT_HASH}'`), 'router CSP lacks the theme pre-paint hash');
  assert.doesNotMatch(staticPolicy, /script-src [^;]*'unsafe-inline'/);
  assert.doesNotMatch(routerPolicy, /script-src [^;]*'unsafe-inline'/);
});

test('the theme pre-paint injector adds the block once and reports pages without a head', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'theme-prepaint-'));
  try {
    fs.mkdirSync(path.join(dir, 'nested'));
    const page = '<!DOCTYPE html><html><head><meta name="theme-color" content="#ffffff"><title>Test</title></head><body>ok</body></html>';
    fs.writeFileSync(path.join(dir, 'index.html'), page);
    fs.writeFileSync(path.join(dir, 'nested', 'page.html'), page);
    fs.writeFileSync(path.join(dir, 'no-head.html'), '<p>no head</p>');
    assert.equal(themePrepaintProblems(page).length > 0, true);
    const first = injectThemePrepaint({ dir });
    assert.equal(first.injected, 2);
    assert.equal(first.skipped, 1);
    const second = injectThemePrepaint({ dir });
    assert.equal(second.injected, 0);
    assert.equal(second.present, 2);
    const tagged = fs.readFileSync(path.join(dir, 'nested', 'page.html'), 'utf8');
    assert.equal(themePrepaintProblems(tagged).length, 0, 'the block must be in the head');
    assert.ok(tagged.includes(themePrepaintTagHtml('')), 'the exact hashed block was not written');
    assert.equal(themePrepaintProblems(fs.readFileSync(path.join(dir, 'no-head.html'), 'utf8'))[0], 'no <head> block');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
