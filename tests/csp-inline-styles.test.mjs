/**
 * The inline-style CSP hash list has to describe the pages that are actually
 * served. The deployed function used to read a committed module that CI rebuilt
 * but never committed, so it shipped one build behind and 40 pages rendered
 * without any CSS. These pin the two halves: the verifier catches a page the
 * policy would block, and the deploy job derives the module from the artifact.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createHash } from 'node:crypto';

import {
  cspModuleSource,
  findBlockedInlineStyles,
  styleHashesInHeaders,
  styleHashesInHtml,
  styleHashesInPolicy,
} from '../tools/build/csp-inline-styles.mjs';

const hashOf = (css) => 'sha256-' + createHash('sha256').update(css, 'utf8').digest('base64');

function headersWith(hashes) {
  return [
    '/*',
    '  X-Frame-Options: DENY',
    `  Content-Security-Policy: default-src 'self'; style-src-elem 'self' ${hashes.map((h) => `'${h}'`).join(' ')}; font-src 'self'`,
    '',
  ].join('\n');
}

function fixtureTree(pages) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'csp-fixture-'));
  fs.writeFileSync(path.join(dir, '_headers'), headersWith([]));
  for (const [name, html] of Object.entries(pages)) {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, html);
  }
  return dir;
}

test('the important hashes are read out of the built _headers policy', () => {
  const list = [hashOf('a'), hashOf('b')];
  assert.deepEqual(styleHashesInHeaders(headersWith(list)), list);
  assert.deepEqual(
    styleHashesInPolicy("script-src 'self'; style-src-elem 'self' 'sha256-one' 'sha256-two'; font-src 'self'"),
    ['sha256-one', 'sha256-two'],
  );
  assert.deepEqual(styleHashesInHeaders('/*\n  Cache-Control: no-cache\n'), []);
});

test('every inline style block is hashed, including several on one page', () => {
  const html = '<style>a{}</style><p>x</p><style >b{}</style>';
  assert.deepEqual(styleHashesInHtml(html), [hashOf('a{}'), hashOf('b{}')]);
  assert.deepEqual(styleHashesInHtml('<p>no styles</p>'), []);
});

test('a page whose inlined styles the policy forbids is reported, not ignored', () => {
  const css = '.card{background:#fff}';
  const allowed = hashOf(css);
  const dir = fixtureTree({
    'ok.html': `<style>${css}</style>`,
    'stale.html': `<style>${css} /* an older build */</style>`,
    'nested/deep.html': `<style>${css}</style>`,
  });

  const blocked = findBlockedInlineStyles(dir, [allowed]);
  assert.deepEqual(blocked.map((entry) => entry.file).sort(), ['stale.html']);
  assert.equal(blocked[0].missing.length, 1);

  // The same tree passes once the list covers both copies.
  const all = findBlockedInlineStyles(dir, [allowed, hashOf(`${css} /* an older build */`)]);
  assert.deepEqual(all, []);
});

test('the generated module is stable, sorted and deduplicated', () => {
  const source = cspModuleSource([hashOf('b'), hashOf('a'), hashOf('a')]);
  assert.match(source, /export const INLINE_STYLE_SHA256S = \[/);
  const list = JSON.parse(source.match(/= (\[[^;]*\]);/)[1]);
  assert.deepEqual(list, [...new Set([hashOf('a'), hashOf('b')])].sort());
  assert.equal(cspModuleSource([hashOf('a'), hashOf('b')]), cspModuleSource([hashOf('b'), hashOf('a')]));
});

test('the deploy job derives the CSP module from the deployed artifact', () => {
  const workflow = fs.readFileSync(new URL('../.github/workflows/test.yml', import.meta.url), 'utf8');
  const deploy = workflow.slice(workflow.indexOf('  deploy:'));
  const align = deploy.indexOf('--write-module functions/_lib/http/_csp-inline-style.js');
  const upload = deploy.search(/wrangler\S* pages deploy/);
  assert.ok(align > 0, 'the deploy job must align the CSP hashes before uploading');
  assert.ok(upload > align, 'the alignment must run before the upload');
  assert.match(deploy.slice(0, upload), /--dist \.pages-dist/);
});

test('report date pages inline the shared CSS and preload the body fonts', () => {
  const html = fs.readFileSync(new URL('../.pages-dist/reports/new-delhi/2026-11-24.html', import.meta.url), 'utf8');
  assert.match(html, /<style>[\s\S]*font-family/, 'report date page has its shared CSS inline');
  for (const face of ['chakra-petch-600', 'ibm-plex-mono-400', 'ibm-plex-sans-var']) {
    assert.match(
      html,
      new RegExp(`<link rel="preload" href="[^"]*${face}[^"]*" as="font" type="font/woff2" crossorigin>`),
      `report date page preloads ${face}`,
    );
  }
  assert.doesNotMatch(
    html,
    /<link[^>]+rel="stylesheet"[^>]+href="\/(?:pages\.css|site-chrome\.css|styles\/blueprint\.css)/,
    'report date page does not leave a render-blocking shared stylesheet link',
  );
});

test('inline style hashes cover only CSS, not unrelated asset versions', () => {
  const build = fs.readFileSync(new URL('../tools/build/deploy-assets.mjs', import.meta.url), 'utf8');
  assert.match(build, /function stripAssetVersion\(css\)[\s\S]*?\?v=/);
  assert.match(build, /splitCssForFirstPaint\(stripAssetVersion\(css\), docs\)/);
  assert.match(build, /stripAssetVersion\(minifyAsset\(/);
  assert.match(build, /stripAssetVersion\(raw\n/);
});
