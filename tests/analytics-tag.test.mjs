import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import {
  GA_INLINE_HASH,
  GA_INLINE_SCRIPT,
  GA_MEASUREMENT_ID,
  analyticsTagHtml,
  analyticsTagProblems,
  injectAnalyticsTag,
} from '../tools/build/analytics-tag.mjs';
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

test('every served page head carries the GA4 tag and measurement ID', () => {
  assert.ok(fs.existsSync(DIST), `built pages are missing; run npm run build first (${DIST})`);
  const files = htmlFiles(DIST);
  assert.ok(files.length > 100, `expected the full served tree, found ${files.length} HTML page(s)`);
  const failures = [];
  for (const file of files) {
    const problems = analyticsTagProblems(fs.readFileSync(file, 'utf8'));
    if (problems.length) failures.push(`${path.relative(DIST, file)}: ${problems.join('; ')}`);
  }
  assert.deepEqual(failures, [], failures.join('\n'));
});

test('the inline gtag config hash matches the CSP in _headers and the router', () => {
  const inline = GA_INLINE_SCRIPT;
  assert.equal(
    GA_INLINE_HASH,
    'sha256-' + createHash('sha256').update(inline, 'utf8').digest('base64'),
  );
  const staticPolicy = HEADERS.split(/\r?\n/).find((line) => line.trim().startsWith('Content-Security-Policy:'));
  assert.ok(staticPolicy, 'expected a Content-Security-Policy line in _headers');
  assert.match(staticPolicy, /script-src [^;]*https:\/\/www\.googletagmanager\.com/);
  assert.ok(staticPolicy.includes(`'${GA_INLINE_HASH}'`), '_headers CSP lacks the gtag config hash');
  assert.match(staticPolicy, /connect-src [^;]*https:\/\/www\.google-analytics\.com/);
  assert.match(staticPolicy, /connect-src [^;]*https:\/\/region1\.google-analytics\.com/);
  assert.ok(!/script-src [^;]*'unsafe-inline'/.test(staticPolicy), 'script-src must not allow unsafe-inline');

  const routerPolicy = contentSecurityPolicy();
  assert.match(routerPolicy, /script-src [^;]*https:\/\/www\.googletagmanager\.com/);
  assert.ok(routerPolicy.includes(`'${GA_INLINE_HASH}'`), 'router CSP lacks the gtag config hash');
  assert.match(routerPolicy, /connect-src [^;]*https:\/\/www\.google-analytics\.com/);
  assert.match(routerPolicy, /connect-src [^;]*https:\/\/region1\.google-analytics\.com/);
  assert.ok(!/script-src [^;]*'unsafe-inline'/.test(routerPolicy), 'script-src must not allow unsafe-inline');
});

test('the served tag defers gtag.js until after load, uses the exact ID and the inline block matches the hash', () => {
  const html = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
  assert.ok(html.includes(analyticsTagHtml()));
  assert.doesNotMatch(
    html,
    new RegExp(`<script[^>]*src="https://www\\.googletagmanager\\.com/gtag/js\\?id=${GA_MEASUREMENT_ID}"`),
  );
  assert.match(html, /window\.addEventListener\('load'/);
  assert.match(html, /setTimeout\(function \(\) \{/);
  assert.match(html, new RegExp(`gtag\\('config', '${GA_MEASUREMENT_ID}'\\)`));
  assert.equal(analyticsTagProblems(html).length, 0);
});

test('the injector adds the tag to an arbitrary page once and reports a missing tag', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ga4-tag-'));
  try {
    fs.mkdirSync(path.join(dir, 'nested'));
    const page = '<!DOCTYPE html><html><head><title>Test</title></head><body>ok</body></html>';
    fs.writeFileSync(path.join(dir, 'index.html'), page);
    fs.writeFileSync(path.join(dir, 'nested', 'page.html'), page);
    assert.equal(analyticsTagProblems(page).length > 0, true);
    const first = injectAnalyticsTag({ dir });
    assert.equal(first.injected, 2);
    const second = injectAnalyticsTag({ dir });
    assert.equal(second.injected, 0);
    assert.equal(second.present, 2);
    const tagged = fs.readFileSync(path.join(dir, 'nested', 'page.html'), 'utf8');
    assert.equal(analyticsTagProblems(tagged).length, 0, 'the tag must be in the head');
    assert.equal(tagged.split(GA_MEASUREMENT_ID).length - 1, 2, 'ID appears once in the URL and once in the config');
    assert.equal(injectAnalyticsTag({ dir }).injected, 0, 'a second run must not duplicate the tag');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
