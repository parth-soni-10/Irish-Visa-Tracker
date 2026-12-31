/**
 * Pre-paint theme choice for every served page.
 *
 * The shared chrome script is deferred, so a stored dark theme used to paint
 * one light frame before the controller set data-theme. This tiny inline
 * script runs while the head is parsed and applies the stored choice before
 * first paint. It mirrors the theme key and meta update in site-chrome.js.
 *
 * The inline block is covered by one fixed SHA-256 hash in the CSP
 * (`_headers` and the router), so script-src stays free of 'unsafe-inline'.
 * If the text below changes, update THEME_PREPAINT_HASH and both CSP copies;
 * tests/theme-prepaint.test.mjs fails when they drift.
 */

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

// Exact text between <script> and </script>; the CSP hash covers these bytes.
export const THEME_PREPAINT_SCRIPT =
  `\n(function () {\n` +
  `  try {\n` +
  `    var dark = localStorage.getItem('visa-theme') === 'dark';\n` +
  `    var root = document.documentElement;\n` +
  `    root.setAttribute('data-theme', dark ? 'dark' : 'light');\n` +
  `    root.style.colorScheme = dark ? 'dark' : 'light';\n` +
  `    var meta = document.querySelector('meta[name="theme-color"]');\n` +
  `    if (meta) meta.setAttribute('content', dark ? '#0b1220' : '#ffffff');\n` +
  `  } catch (error) { /* storage unavailable */ }\n` +
  `})();\n`;

export const THEME_PREPAINT_HASH = 'sha256-' +
  createHash('sha256').update(THEME_PREPAINT_SCRIPT, 'utf8').digest('base64');

export function themePrepaintTagHtml(indent = '  ') {
  return `${indent}<script>${THEME_PREPAINT_SCRIPT}</script>`;
}

/** Problems with the pre-paint theme block in one page, or [] when correct. */
export function themePrepaintProblems(html) {
  const head = String(html).match(/<head\b[^>]*>([\s\S]*?)<\/head>/i)?.[1] ?? '';
  if (!head) return ['no <head> block'];
  const tag = themePrepaintTagHtml('');
  const count = head.split(tag).length - 1;
  if (count === 0) return ['inline theme pre-paint block is missing from <head>'];
  if (count > 1) return ['inline theme pre-paint block is duplicated'];
  return [];
}

/**
 * Insert the inline theme pre-paint block before </head> in every HTML page
 * under `dir`. Idempotent: a page that already carries the block is untouched.
 */
export function injectThemePrepaint({ dir, indent = '  ' } = {}) {
  const target = path.resolve(dir);
  const result = { injected: 0, present: 0, skipped: 0, files: [] };
  if (!fs.existsSync(target)) return result;
  const walk = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.isFile() || !entry.name.endsWith('.html')) continue;
      const html = fs.readFileSync(full, 'utf8');
      if (!themePrepaintProblems(html).length) {
        result.present += 1;
        continue;
      }
      if (!/<\/head>/i.test(html)) {
        result.skipped += 1;
        continue;
      }
      const next = html.replace(/<\/head>/i, `${themePrepaintTagHtml(indent)}\n</head>`);
      fs.writeFileSync(full, next);
      result.injected += 1;
      result.files.push(path.relative(target, full).replace(/\\/g, '/'));
    }
  };
  walk(target);
  return result;
}
