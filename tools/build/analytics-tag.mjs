/**
 * Google Analytics 4 tag for every served page.
 *
 * The site serves static HTML from `.pages-dist`. The build writes the GA4
 * gtag.js snippet into the `<head>` of every HTML page in that tree after all
 * page generators have run, so hand-written pages and generated pages (office,
 * insight, growth, monthly, report and date pages) carry the same tag.
 *
 * The inline config block is covered by one fixed SHA-256 hash in the CSP
 * (`_headers` and the router), so the policy can keep script-src free of
 * 'unsafe-inline'. If the text below changes, update GA_INLINE_HASH and both
 * CSP copies; `tests/analytics-tag.test.mjs` fails when they drift.
 */

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const GA_MEASUREMENT_ID = 'G-R4XS5QG7CK';
export const GA_SCRIPT_URL = `https://www.googletagmanager.com/gtag/js?id=${GA_MEASUREMENT_ID}`;

// Exact text between <script> and </script>; the CSP hash covers these bytes.
// gtag.js waits until the page load event plus 2.5 s so the third-party
// script does not compete with first paint, critical scripts or the main
// thread during startup. The inline queue still records the pageview.
export const GA_INLINE_SCRIPT =
  `\nwindow.dataLayer = window.dataLayer || [];\n` +
  `function gtag(){dataLayer.push(arguments);}\n` +
  `gtag('js', new Date());\n` +
  `gtag('config', '${GA_MEASUREMENT_ID}');\n` +
  `window.addEventListener('load', function () {\n` +
  `  setTimeout(function () {\n` +
  `    var s = document.createElement('script');\n` +
  `    s.async = true;\n` +
  `    s.src = '${GA_SCRIPT_URL}';\n` +
  `    document.head.appendChild(s);\n` +
  `  }, 2500);\n` +
  `});\n`;

export const GA_INLINE_HASH = 'sha256-' +
  createHash('sha256').update(GA_INLINE_SCRIPT, 'utf8').digest('base64');

export function analyticsTagHtml(indent = '  ') {
  return `${indent}<script>${GA_INLINE_SCRIPT}</script>`;
}

/** Problems with the GA4 tag in one page, or an empty list when it is correct. */
export function analyticsTagProblems(html) {
  const head = String(html).match(/<head\b[^>]*>([\s\S]*?)<\/head>/i)?.[1] ?? '';
  const problems = [];
  if (!head) return ['no <head> block'];
  if (!head.includes(`https://www.googletagmanager.com/gtag/js?id=${GA_MEASUREMENT_ID}`)) {
    problems.push('gtag.js loader URL is missing from <head>');
  }
  if (/<script\b[^>]*\bsrc="https:\/\/www\.googletagmanager\.com\/gtag\/js\?id=G-R4XS5QG7CK"/i.test(head)) {
    problems.push('gtag.js must load after page load, not eagerly in <head>');
  }
  if (!head.includes(`<script>${GA_INLINE_SCRIPT}</script>`)) {
    problems.push('inline gtag loader block is missing from <head>');
  }
  if (!head.includes(GA_MEASUREMENT_ID)) problems.push(`measurement ID ${GA_MEASUREMENT_ID} is missing from <head>`);
  return problems;
}

/**
 * Insert the GA4 snippet before `</head>` in every HTML page under `dir`.
 * A page that already carries the measurement ID is left unchanged.
 */
export function injectAnalyticsTag({ dir, indent = '  ' } = {}) {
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
      if (html.includes(GA_MEASUREMENT_ID) && !analyticsTagProblems(html).length) {
        result.present += 1;
        continue;
      }
      if (!/<\/head>/i.test(html)) {
        result.skipped += 1;
        continue;
      }
      const next = html.replace(/<\/head>/i, `${analyticsTagHtml(indent)}\n</head>`);
      fs.writeFileSync(full, next);
      result.injected += 1;
      result.files.push(path.relative(target, full).replace(/\\/g, '/'));
    }
  };
  walk(target);
  return result;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const dir = process.argv[2] || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../.pages-dist');
  const result = injectAnalyticsTag({ dir });
  console.log(`GA4 tag: ${result.injected} page(s) injected, ${result.present} already present, ${result.skipped} skipped.`);
  console.log(`Inline config hash: ${GA_INLINE_HASH}`);
}
