/**
 * Deploy Pages Build Script
 * Builds the static assets and copies them to .pages-dist for Cloudflare Pages deployment
 */

import fs from 'fs';
import path from 'path';
import { createHash } from 'node:crypto';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';
import { writeFileIfChanged } from './write-json.mjs';
import { buildSearchFallback } from './build-search-fallback.mjs';
import { buildSearchPreview } from './build-search-preview.mjs';
import { buildVisaCompact } from './build-visa-compact.mjs';
import { splitCssForFirstPaint } from './css-split.mjs';
import { buildInsightPages } from './insight-pages.mjs';
import { buildGrowthPages } from './growth-pages.mjs';
import { buildMonthlyPages } from './monthly-pages.mjs';
import { mergePages } from './merge-pages.mjs';
import { buildHtmlIndex } from './html-index.mjs';
import { buildDecisionsByOffice } from './decisions-by-office.mjs';
import { injectTableCitations } from './table-citations.mjs';
import { injectStatusQuality } from './status-quality.mjs';
import { injectFeedLinks } from './feed-links.mjs';
import { buildSocialCards } from './social-cards.mjs';
import { injectSurfaceOg } from './surface-og.mjs';
import { stampInfo, stampMarkup, sitebarDateMarkup } from './site-chrome.mjs';
import { buildLastmodMap, formatLastmodResult, updateSitemap } from './sitemap-lastmod.mjs';
import { splitSitemap } from './sitemap-index.mjs';
import { officeAnalysis, officeAnalysisHtml } from './office-analysis.mjs';
import { distinctReports } from './report-entries.mjs';
import { injectDailyRecent } from './daily-recent.mjs';
import { loadFreshness, writeFreshness, longDate, checkedStamp, timeHTML, SNAPSHOT_OFFICES } from './freshness.mjs';
import { deriveOfficeHistory, summarizeDecisions } from './office-history.mjs';
import { freshnessFooterHTML, freshnessHistoryHTML } from './freshness-ui.mjs';
import { loadStreamFreshness, reliabilityAsOf } from './reliability.mjs';
import { injectStreamsSection } from './reliability-ui.mjs';
import { versionAssets } from './version-assets.mjs';
import { withInlineStyleHashes } from './csp-headers.mjs';
import { cspModuleSource, findBlockedInlineStyles, styleHashesInHeaders } from './csp-inline-styles.mjs';
import { auditDiscovery } from './audit-discovery.mjs';
import { officeTitle, officeDescription, compactDate } from './office-seo.mjs';
import { refusalFigure } from './office-refusal.mjs';
import { reportSource } from './report-sources.mjs';
import { wrapPageCoversInDir } from './page-cover.mjs';
import { transformSync } from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Parse command line arguments
const args = process.argv.slice(2);
let assetsDir = '.';
let outDir = '.pages-dist';

for (let i = 0; i < args.length; i++) {
  if (args[i] === '--assets' && i + 1 < args.length) {
    assetsDir = args[i + 1];
    i++;
  } else if (args[i] === '--out' && i + 1 < args.length) {
    outDir = args[i + 1];
    i++;
  }
}

const rootDir = path.resolve(__dirname, '..');
const assetsRootDir = path.resolve(rootDir, assetsDir);
const distDir = path.resolve(rootDir, outDir);

// Files and directories to copy to .pages-dist
// Only includes files that actually exist
const assetsToCopy = [
  'index.html',
  'visa.html',
  '404.html',
  'about.html',
  'help.html',
  'vfs-tracking.html',
  'status.html',
  'contact.html',
  'corrections.html',
  'daily-summaries.html',
  'new-delhi-visa-decisions.html',
  'beijing-visa-decisions.html',
  'abu-dhabi-visa-decisions.html',
  'abuja-visa-decisions.html',
  'ankara-visa-decisions.html',
  'dublin-visa-decisions.html',
  'when-will-i-hear-new-delhi.html',
  'when-will-i-hear-beijing.html',
  'when-will-i-hear-abu-dhabi.html',
  'when-will-i-hear-abuja.html',
  'when-will-i-hear-ankara.html',
  'when-will-i-hear-dublin.html',
  'employment-permit-processing-dates.html',
  'privacy.html',
  'terms.html',
  'monthly-report.html',
  'missing-decision.html',
  'find-my-office.html',
  'bulk-tools.html',
  'my-case.html',
  'how-to-read-irish-visa-decision-list.html',
  'approved-or-refused.html',
  'methodology.html',
  'decisions.html',
  'decisions-by-office.html',

  'stamp-1g-processing-dates.html',
  'visa-processing-times.html',
  'refusal-reasons.html',
  'wait-times.html',
  'seasonal.html',
  '_headers',
  '_redirects',
  '_routes.json',
  'manifest.json',
  'sw.js',
  'icon-72.png',
  'icon-96.png',
  'icon-128.png',
  'icon-144.png',
  'icon-152.png',
  'icon-192.png',
  'icon-384.png',
  'icon-512.png',
  'icon.svg',
  'apple-touch-icon.png',
  'og-image.png',
  '5ba7cee4d0b7816bb7950443892c3b7d.txt',
  'robots.txt',
  'security.txt',
  'sitemap.xml',
  'llms.txt',
  // JS modules
  'analytics-chart.js',
  'site-chrome.js',
  // CSS files
  'analytics-chart.css',
  'pages.css',
  'site-chrome.css',
  // Data files
  'data/embassy-abu-dhabi.json',
  'data/embassy-abuja.json',
  'data/embassy-ankara.json',
  'data/embassy-beijing.json',
  'data/embassy-dublin.json',
  'data/embassy-new-delhi.json',
  'data/visa_meta.json',
  'data/visa_decisions.json',
  'data/stamp_1g.json',
  'data/work_permits.json',
];

// Directories to copy recursively
const dirsToCopy = [
  'assets',
  'data',
  'fonts',
  'scripts',
  'styles',
];

async function copyFile(src, dest) {
  const destDir = path.dirname(dest);
  if (!fs.existsSync(destDir)) {
    fs.mkdirSync(destDir, { recursive: true });
  }
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, dest);
    console.log(`Copied: ${path.relative(rootDir, src)} -> ${path.relative(rootDir, dest)}`);
    return true;
  } else {
    console.warn(`Warning: File not found: ${path.relative(rootDir, src)}`);
    return false;
  }
}

async function copyDir(src, dest) {
  if (!fs.existsSync(dest)) {
    fs.mkdirSync(dest, { recursive: true });
  }
  const entries = fs.readdirSync(src, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    // Raw source PDFs/ODS files are committed for audit and replay only. They
    // are not site assets and must not be uploaded to Pages.
    if (path.relative(rootDir, srcPath).replace(/\\/g, '/') === 'data/source-artifacts') continue;
    // Parser/scraper modules use Node.js-only dependencies (cheerio, xlsx, pdfjs-dist,
    // tesseract.js, canvas, web-push) that don't work in the Cloudflare edge runtime.
    // They are only used by the GitHub Actions scraper, not the edge runtime.
    const relPath = path.relative(rootDir, srcPath).replace(/\\/g, '/');
    if (relPath.startsWith('functions/parsers/') || relPath === 'functions/push.js') continue;
    if (entry.isDirectory()) {
      await copyDir(srcPath, destPath);
    } else {
      if (fs.existsSync(srcPath)) {
        fs.copyFileSync(srcPath, destPath);
        console.log(`Copied: ${path.relative(rootDir, srcPath)} -> ${path.relative(rootDir, destPath)}`);
      } else {
        console.warn(`Warning: File not found: ${path.relative(rootDir, srcPath)}`);
      }
    }
  }
}

import { SITE_ORIGIN, DEFAULT_SITE_ORIGIN } from './site-config.mjs';

/** Rewrite every generated public URL when a custom origin is configured. */
function rewriteSiteOrigin() {
  if (SITE_ORIGIN === DEFAULT_SITE_ORIGIN) return;
  const extensions = new Set(['.html', '.xml', '.txt', '.js', '.css', '.md']);
  let changed = 0;
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(file);
        continue;
      }
      if (!extensions.has(path.extname(entry.name).toLowerCase())) continue;
      const before = fs.readFileSync(file, 'utf8');
      const defaultHost = new URL(DEFAULT_SITE_ORIGIN).host;
      const nextHost = new URL(SITE_ORIGIN).host;
      const after = before
        .split(DEFAULT_SITE_ORIGIN).join(SITE_ORIGIN)
        .split(`webcal://${defaultHost}`).join(`webcal://${nextHost}`);
      if (after !== before) {
        fs.writeFileSync(file, after);
        changed += 1;
      }
    }
  };
  walk(distDir);
  console.log(`Site origin: rewrote ${changed} generated file(s) to ${SITE_ORIGIN}.`);
}

/** Let fixed phone controls respect the notch and home-indicator safe areas. */
export function withSafeAreaViewport(html) {
  return html.replace(/<meta\b(?=[^>]*\bname=["']viewport["'])[^>]*>/gi, (tag) => {
    if (/viewport-fit\s*=\s*cover/i.test(tag)) return tag;
    return tag.replace(/\bcontent=(["'])(.*?)\1/i, (attribute, quote, content) =>
      `content=${quote}${content}, viewport-fit=cover${quote}`);
  });
}

function enableSafeAreaViewport() {
  let changed = 0;
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(file);
        continue;
      }
      if (path.extname(entry.name).toLowerCase() !== '.html') continue;
      const before = fs.readFileSync(file, 'utf8');
      const after = withSafeAreaViewport(before);
      if (after === before) continue;
      fs.writeFileSync(file, after);
      changed += 1;
    }
  };
  walk(distDir);
  return changed;
}

/**
 * Let the browser decode images off the main thread.
 *
 * Every image this site ships in a page is a small SVG icon, but decoding it
 * still competes with first paint on a low-end phone. The social cards stay
 * PNG on purpose: Open Graph consumers do not reliably accept WebP, and no
 * page loads them.
 */
function addAsyncImageDecoding() {
  let pages = 0;
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(file);
        continue;
      }
      if (path.extname(entry.name).toLowerCase() !== '.html') continue;
      const before = fs.readFileSync(file, 'utf8');
      if (!/<img\b/i.test(before)) continue;
      const after = before.replace(/<img\b(?![^>]*\bdecoding=)/gi, '<img decoding="async"');
      if (after === before) continue;
      fs.writeFileSync(file, after);
      pages += 1;
    }
  };
  walk(distDir);
  return pages;
}

function buildCommit() {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA;
  try {
    return execSync('git rev-parse HEAD', { cwd: rootDir, encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

// Keep the checked-in page modular for local development, but serve a single
// stylesheet and script in production. This removes 35 render/fetch requests
// from the tracker's first load without adding a framework or bundler.
function minifyAsset(source, loader) {
  return transformSync(source, {
    loader,
    minify: true,
    legalComments: 'none',
    target: loader === 'css' ? ['chrome100'] : ['es2019'],
  }).code;
}

function bundleIndexAssets() {
  // The landing page and the static /visa entry share one stylesheet and one
  // script bundle. /visa ships the tracker shell so its LCP is the served
  // document; the bundle work is identical, so process both here.
  const pages = ['index.html', 'visa.html'];
  let wroteCss = false;
  let wroteJs = false;
  let cssCount = 0;
  let scriptCount = 0;
  for (const name of pages) {
    const pagePath = path.resolve(distDir, name);
    if (!fs.existsSync(pagePath)) continue;
    let html = fs.readFileSync(pagePath, 'utf8');
    const cssFiles = [];
    const deferredCssFiles = [];
    let cssInserted = false;
    html = html.replace(/<link\b[^>]*\brel="stylesheet"[^>]*>/gi, (tag) => {
      const match = tag.match(/\bhref="([^"]+)"/i);
      const file = localDistPath(match && match[1]);
      if (!file || !fs.existsSync(file)) return tag;
      if (/\bdata-deferred\b/i.test(tag)) {
        deferredCssFiles.push(file);
        return '';
      }
      cssFiles.push(file);
      if (cssInserted) return '';
      cssInserted = true;
      return '<link rel="stylesheet" href="/styles/index-bundle.css">';
    });
    if (!wroteCss && cssFiles.length) {
      fs.writeFileSync(
        path.resolve(distDir, 'styles', 'index-bundle.css'),
        minifyAsset(cssFiles.map((file) => fs.readFileSync(file, 'utf8')).join('\n'), 'css')
      );
      const deferredCssPath = path.resolve(distDir, 'styles', 'index-deferred.css');
      if (deferredCssFiles.length) {
        fs.writeFileSync(
          deferredCssPath,
          minifyAsset(deferredCssFiles.map((file) => fs.readFileSync(file, 'utf8')).join('\n'), 'css')
        );
      } else {
        fs.rmSync(deferredCssPath, { force: true });
      }
      wroteCss = true;
      cssCount = cssFiles.length;
    }

    const scriptFiles = [];
    const deferredFiles = [];
    let scriptInserted = false;
    html = html.replace(/<script\b[^>]*\bsrc="([^"]+)"[^>]*>\s*<\/script>/gi, (tag, href) => {
      // The loader itself is already tiny and must stay outside the bundle so it
      // can request the optional bundle after the load event.
      if (/\bdata-bundle-skip\b/i.test(tag)) return tag;
      const file = localDistPath(href);
      if (!file || !fs.existsSync(file)) return tag;
      if (/\bdata-deferred\b/i.test(tag)) {
        deferredFiles.push(file);
        return '';
      }
      scriptFiles.push(file);
      if (scriptInserted) return '';
      scriptInserted = true;
      // Inert data block, not an executable script: a parser-visible script is
      // fetched before the first paint, and everything that completes before
      // the largest contentful paint is render-blocking work on a slow device.
      // index-loader.js swaps the real script in after the first contentful
      // paint; the URL stays in the document so asset versioning still sees it.
      return '<script src="/scripts/index-bundle.js" type="text/plain" data-bundle-late></script>';
    });
    if (!wroteJs && scriptFiles.length) {
      fs.writeFileSync(
        path.resolve(distDir, 'scripts', 'index-bundle.js'),
        minifyAsset(scriptFiles.map((file) => fs.readFileSync(file, 'utf8')).join('\n;\n'), 'js')
      );
      const deferredPath = path.resolve(distDir, 'scripts', 'index-deferred.js');
      if (deferredFiles.length) {
        fs.writeFileSync(
          deferredPath,
          minifyAsset(deferredFiles.map((file) => fs.readFileSync(file, 'utf8')).join('\n;\n'), 'js')
        );
      } else {
        fs.rmSync(deferredPath, { force: true });
      }
      wroteJs = true;
      scriptCount = scriptFiles.length;
    }
    fs.writeFileSync(pagePath, html);
  }
  // Resource hints are added in inlineIndexStyles() to avoid duplication
  // (inlineIndexStyles runs after bundleIndexAssets).
  console.log(`Bundled ${cssCount} stylesheets and ${scriptCount} scripts for index.html and visa.html`);
}

// Office, Today and the daily summaries linked two small stylesheets, so the
// document laid out once while the CSS was in flight and again after it landed,
// and the font request could not start until the CSS had been parsed. Inlining
// both sheets and preloading the one webfont they use removes that pass.
// Measured on the throttled mobile profile (1.6 Mbps, 150 ms RTT, 4x CPU):
// office LCP 2140 -> 1288 ms, Today 1904 -> 1100 ms, daily summaries
// 1424 -> 916 ms, a date page 1352 -> 884 ms.
//
// The CSP refuses inline <style> elements, so the build hashes the exact text it
// inlines and writes functions/_csp-inline-style.js; the router adds that one
// source to style-src-elem. Each page's inline text gets its own hash: the
// homepage inlines only its first screen, while visa.html inlines its whole
// shell, so the two blocks are no longer identical.
const INLINE_STYLE_PAGES = [
  /^[a-z0-9-]+-visa-decisions\.html$/,
  /^irish-visa-decisions-today\.html$/,
  /^daily-summaries\.html$/,
  // /help is the longest static document and the one with the worst field CLS
  // (`html > body`, 0.842). It links the same three sheets as about/contact,
  // so it inlines to the same text and the same CSP hash; inlining also lets it
  // preload the body face instead of swapping it in after first paint.
  /^help\.html$/,
  // /data-study had a font-swap CLS on the freshness line above the lede.
  // Inlining its three sheets also lets the build preload the body and mono
  // faces, so the line cannot reflow after first paint.
  /^data-study\.html$/,
  /^(about|contact|privacy|terms)\.html$/,
];

const INLINE_STYLE_MODULE = path.resolve(rootDir, 'functions', '_csp-inline-style.js');

// Scripts that every content page repeats verbatim. They are independent
// IIFEs, so one shared, immutably cached bundle can replace four requests on
// each page without changing execution order or per-page behaviour.
const CONTENT_BUNDLE_SCRIPTS = [
  '/scripts/state-copy.js',
  '/scripts/freshness.js',
  '/scripts/error-reporting.js',
  '/scripts/time-mode.js',
  '/site-chrome.js',
];

/**
 * Bundle the four scripts every content page loads into one request.
 *
 * These files are byte-identical across ~50 pages, so the per-page bundle is
 * pointless: it would defeat cross-page caching. One shared
 * /scripts/site-bundle.js is versioned by version-assets.mjs like any other
 * asset and is cached immutably, so a visitor pays for it once per build.
 */
function bundleContentPageScripts() {
  const sources = CONTENT_BUNDLE_SCRIPTS.map((href) => path.resolve(distDir, href.slice(1)));
  if (!sources.every((file) => fs.existsSync(file))) {
    console.warn('Content script bundle skipped: a shared script is missing');
    return { pages: 0 };
  }
  const bundle = minifyAsset(sources.map((file) => fs.readFileSync(file, 'utf8')).join('\n;\n'), 'js');
  fs.writeFileSync(path.resolve(distDir, 'scripts', 'site-bundle.js'), bundle);

  const scriptTag = /<script\b[^>]*\bsrc="([^"]+)"[^>]*>\s*<\/script>/gi;
  let pages = 0;
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(file);
        continue;
      }
      if (!entry.name.endsWith('.html') || entry.name === 'index.html' || entry.name === 'visa.html') continue;
      const html = fs.readFileSync(file, 'utf8');
      let replaced = false;
      const next = html.replace(scriptTag, (tag, href) => {
        if (/\bdata-(?:deferred|bundle-skip)\b/i.test(tag)) return tag;
        if (!CONTENT_BUNDLE_SCRIPTS.includes(href.split('?')[0])) return tag;
        if (replaced) return '';
        replaced = true;
        return '<script src="/scripts/site-bundle.js" defer></script>';
      });
      if (replaced) {
        fs.writeFileSync(file, next);
        pages += 1;
      }
    }
  };
  walk(distDir);
  console.log(`Content script bundle: ${sources.length} scripts -> /scripts/site-bundle.js on ${pages} page(s).`);
  return { pages, bytes: Buffer.byteLength(bundle) };
}

// The shared sheets are served raw and also inlined into content pages. Minify
// the built copies once, before versioning and inlining, so both the external
// file and the inline text lose the comments and whitespace. Source files stay
// readable for review; the CSS checker and token registry still read those.
function minifySharedStylesheets() {
  for (const rel of ['pages.css', 'site-chrome.css', 'styles/blueprint.css']) {
    const file = path.resolve(distDir, rel);
    if (!fs.existsSync(file)) continue;
    const css = fs.readFileSync(file, 'utf8');
    const minified = minifyAsset(css, 'css');
    if (minified.length < css.length) fs.writeFileSync(file, minified);
  }
}

function inlineStyleHash(css) {
  return 'sha256-' + createHash('sha256').update(css, 'utf8').digest('base64');
}

/** The homepage and the content pages inline different stylesheet text, so the
 *  CSP has to allow both hashes; the router adds each one as a quoted source. */
function writeInlineStyleHashes(hashes) {
  const list = [...new Set(hashes.filter(Boolean))].sort();
  const source = cspModuleSource(list);
  if (!fs.existsSync(INLINE_STYLE_MODULE) || fs.readFileSync(INLINE_STYLE_MODULE, 'utf8') !== source) {
    writeFileIfChanged(INLINE_STYLE_MODULE, source);
  }
  return list;
}

/** The policy Pages serves with static assets comes from the built `_headers`
 *  file, and that header is the one the browser enforces on the homepage. Write
 *  the hashes there too, or the inlined stylesheet is refused and the page ships
 *  without any CSS. */
function allowInlineStylesInHeaders(list) {
  const file = path.resolve(distDir, '_headers');
  if (!fs.existsSync(file)) return false;
  const current = fs.readFileSync(file, 'utf8');
  const next = withInlineStyleHashes(current, list);
  if (next === current) return false;
  fs.writeFileSync(file, next);
  return true;
}

const OFFICE_PAGE_PATTERN = /^[a-z0-9-]+-visa-decisions\.html$/;
const OFFICE_RECENT_SLUGS = ['new-delhi', 'beijing', 'dublin', 'abu-dhabi', 'abuja', 'ankara'];

/** The newest 100 rows per office, for the Dublin stored list to show after
 *  first paint. The full office data file stays the source for "Load all". */
function readRecentDecisionRows(assetsRoot, slug) {
  const file = path.resolve(assetsRoot, 'data', slug === 'new-delhi' ? 'visa_decisions.json' : `embassy-${slug}.json`);
  if (!fs.existsSync(file)) return { total: 0, rows: [] };
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return { total: 0, rows: [] };
  }
  const list = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.decisions) ? parsed.decisions : []);
  const rows = [];
  for (const row of list) {
    if (!row) continue;
    const date = String(Array.isArray(row) ? row[0] : (row.date || '')).slice(0, 10);
    const number = String(Array.isArray(row) ? row[1] : (row.number || row.irl || ''));
    const decision = String(Array.isArray(row) ? row[2] : (row.decision || ''));
    if (!number || !decision) continue;
    rows.push([date, number, decision]);
  }
  rows.sort((a, b) => b[0].localeCompare(a[0]) || b[1].localeCompare(a[1]));
  return { total: rows.length, rows: rows.slice(0, 100) };
}

function writeOfficeRecentDecisions() {
  const offices = {};
  for (const slug of OFFICE_RECENT_SLUGS) offices[slug] = readRecentDecisionRows(assetsRootDir, slug);
  const text = `${JSON.stringify({ offices }, null, 2)}\n`;
  writeFileIfChanged(path.resolve(assetsRootDir, 'data', 'office-recent-decisions.json'), text);
  const distData = path.resolve(distDir, 'data');
  fs.mkdirSync(distData, { recursive: true });
  writeFileIfChanged(path.resolve(distData, 'office-recent-decisions.json'), text);
  return { bytes: Buffer.byteLength(text), offices: OFFICE_RECENT_SLUGS.length };
}

function officeFirstPaintDoc(html) {
  const end = html.indexOf('<!-- first-paint:end -->');
  if (end === -1) return null;
  const head = html.match(/<head[\s\S]*?<\/head>/i);
  const body = html.indexOf('<body');
  if (!head || body === -1) return null;
  return head[0] + html.slice(body, end) + '</body></html>';
}

/** Office pages inline only the rules their first screen paints. The shared
 *  report, table, FAQ and footer rules travel in one hashed sheet, requested
 *  by office-deferred.js after load. A <noscript> link keeps the whole page
 *  styled when scripting is off. */
function inlineOfficePageStyles() {
  const sheets = new Map();
  for (const name of ['pages.css', 'site-chrome.css', 'styles/blueprint.css']) {
    const file = path.resolve(distDir, name);
    if (fs.existsSync(file)) sheets.set(name, fs.readFileSync(file, 'utf8'));
  }
  if (!sheets.size) return null;

  const pages = fs.readdirSync(distDir)
    .filter((name) => OFFICE_PAGE_PATTERN.test(name))
    .map((name) => ({ file: path.resolve(distDir, name), html: fs.readFileSync(path.resolve(distDir, name), 'utf8') }));
  if (!pages.length) return null;

  const docs = pages.map((page) => officeFirstPaintDoc(page.html));
  if (docs.some((doc) => !doc)) {
    throw new Error('office page is missing the first-paint marker');
  }

  const css = minifyAsset(['pages.css', 'site-chrome.css', 'styles/blueprint.css']
    .map((name) => sheets.get(name))
    .filter(Boolean)
    .join('\n')
    .replace(/\r\n?/g, '\n')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\n[ \t]+/g, '\n'), 'css');
  if (/<\/style/i.test(css)) {
    throw new Error('office stylesheet contains a closing </style> sequence and cannot be inlined');
  }
  const split = splitCssForFirstPaint(css, docs);
  const deferredName = `office-extras-${createHash('sha256').update(split.deferred, 'utf8').digest('hex').slice(0, 10)}.css`;
  const stylesDir = path.resolve(distDir, 'styles');
  fs.writeFileSync(path.resolve(stylesDir, deferredName), split.deferred);
  for (const old of fs.readdirSync(stylesDir)) {
    if (/^office-extras-[a-f0-9]+\.css$/.test(old) && old !== deferredName) {
      fs.rmSync(path.resolve(stylesDir, old), { force: true });
    }
  }

  const displayUrl = (split.critical.match(/url\('?([^')]*chakra-petch-600[^')]*)'?\)/) || [])[1];
  const monoUrl = (split.critical.match(/url\('?([^')]*ibm-plex-mono-400[^')]*)'?\)/) || [])[1];
  const bodyUrl = (split.critical.match(/url\('?([^')]*ibm-plex-sans-var[^')]*)'?\)/) || [])[1];
  const resourceHints = [
    '<link rel="preconnect" href="https://cdn.jsdelivr.net" crossorigin>',
    '<link rel="dns-prefetch" href="https://cdn.jsdelivr.net">',
    '<link rel="preconnect" href="https://irishvisaupdatetracker.pages.dev" crossorigin>',
  ].join('\n    ');
  const replacement = [
    displayUrl ? `<link rel="preload" href="${displayUrl}" as="font" type="font/woff2" crossorigin>` : '',
    monoUrl ? `<link rel="preload" href="${monoUrl}" as="font" type="font/woff2" crossorigin>` : '',
    bodyUrl ? `<link rel="preload" href="${bodyUrl}" as="font" type="font/woff2" crossorigin>` : '',
    `<style>${split.critical}</style>`,
    `<noscript><link rel="stylesheet" href="/styles/${deferredName}"></noscript>`,
    resourceHints,
  ].filter(Boolean).join('\n');

  let inlined = 0;
  for (const page of pages) {
    const links = [...page.html.matchAll(/<link\b[^>]*>/gi)]
      .map((match) => match[0])
      .filter((tag) => /\brel="stylesheet"/i.test(tag) && /\bhref="\/(?:pages\.css|site-chrome\.css|styles\/blueprint\.css)/i.test(tag));
    if (!links.length) continue;
    let inserted = false;
    const next = page.html.replace(/<link\b[^>]*>/gi, (tag) => {
      if (!/\brel="stylesheet"/i.test(tag) || !/\bhref="\/(?:pages\.css|site-chrome\.css|styles\/blueprint\.css)/i.test(tag)) return tag;
      if (inserted) return '';
      inserted = true;
      return replacement + '\n    ';
    }).replace(/<html\b([^>]*)>/i, `<html$1 data-late-css="/styles/${deferredName}">`);
    fs.writeFileSync(page.file, next);
    inlined += 1;
  }

  return {
    pages: inlined,
    hash: inlineStyleHash(split.critical),
    deferred: deferredName,
    criticalBytes: Buffer.byteLength(split.critical),
    deferredBytes: Buffer.byteLength(split.deferred),
    criticalRules: split.criticalRules,
    deferredRules: split.deferredRules,
  };
}

function inlineContentPageStyles() {
  const sheets = new Map();
  for (const name of ['pages.css', 'site-chrome.css', 'styles/blueprint.css']) {
    const file = path.resolve(distDir, name);
    if (fs.existsSync(file)) sheets.set(name, fs.readFileSync(file, 'utf8'));
  }
  if (!sheets.size) return 0;

  const sheetFor = (tag) => {
    const href = (tag.match(/\bhref="([^"]+)"/i) || [])[1] || '';
    return sheets.get(href.split('?')[0].replace(/^\//, '')) || null;
  };
  const isStylesheetLink = (tag) => /\brel="stylesheet"/i.test(tag) && sheetFor(tag);

  const targets = [];
  for (const name of fs.readdirSync(distDir)) {
    if (name.endsWith('.html') && !OFFICE_PAGE_PATTERN.test(name) && INLINE_STYLE_PAGES.some((pattern) => pattern.test(name))) {
      targets.push(path.resolve(distDir, name));
    }
  }
  const decisionsDir = path.resolve(distDir, 'decisions');
  if (fs.existsSync(decisionsDir)) {
    for (const name of fs.readdirSync(decisionsDir)) {
      if (/^[0-9-]+\.html$/.test(name)) targets.push(path.resolve(decisionsDir, name));
    }
  }

  let canonical = null;
  let inlined = 0;
  for (const file of targets) {
    const html = fs.readFileSync(file, 'utf8');
    const links = [...html.matchAll(/<link\b[^>]*>/gi)].map((match) => match[0]).filter(isStylesheetLink);
    if (!links.length) continue;
    // The comments and indentation that make the shared sheets readable would
    // ride along in every page, so the copy that ships in the document is
    // stripped of them; the standalone files keep their comments.
    // Line endings are normalised to LF because the browser parses the style
    // text that way; a Windows checkout would otherwise hash CRLF and the CSP
    // hash would not match.
    const css = minifyAsset(links.map(sheetFor).join('\n')
      .replace(/\r\n?/g, '\n')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\n[ \t]+/g, '\n'), 'css');
    if (canonical === null) canonical = css;
    if (css !== canonical) {
      throw new Error(`${path.basename(file)}: inlined styles differ from the other content pages, so the CSP hash would not match`);
    }
    // The cover uses Chakra Petch for the H1 and IBM Plex Mono for the
    // topline. Preload every face used above the search form so a late swap
    // cannot reflow the cover. Inter is deliberately absent: the Blueprint
    // pages set --sc-sans to IBM Plex Sans and no element on an inlined page
    // resolves to Inter, so preloading it fetched 47 KB nobody rendered.
    const displayUrl = (css.match(/url\('?([^')]*chakra-petch-600[^')]*)'?\)/) || [])[1];
    // The cover topline and page meta use IBM Plex Mono. Without a preload the
    // mono face swapped after first paint, the topline wrapped to another line,
    // and everything below it moved by about 45 px.
    const monoUrl = (css.match(/url\('?([^')]*ibm-plex-mono-400[^')]*)'?\)/) || [])[1];
    // The body face carries almost all of a content page. Field CLS on /help
    // reported the largest shift against `html > body` at 0.842, which is what
    // a document-wide reflow looks like when the body font swaps in after first
    // paint. Preload it with the other faces used above the fold.
    const bodyUrl = (css.match(/url\('?([^')]*ibm-plex-sans-var[^')]*)'?\)/) || [])[1];
    // Add resource hints for faster third-party connections (same as homepage)
    const resourceHints = [
      '<link rel="preconnect" href="https://cdn.jsdelivr.net" crossorigin>',
      '<link rel="dns-prefetch" href="https://cdn.jsdelivr.net">',
      // Font origin (self-hosted) - preconnect helps with font preloads
      '<link rel="preconnect" href="https://irishvisaupdatetracker.pages.dev" crossorigin>',
    ].join('\n    ');

    const replacement = [
      displayUrl ? `<link rel="preload" href="${displayUrl}" as="font" type="font/woff2" crossorigin>` : '',
      monoUrl ? `<link rel="preload" href="${monoUrl}" as="font" type="font/woff2" crossorigin>` : '',
      bodyUrl ? `<link rel="preload" href="${bodyUrl}" as="font" type="font/woff2" crossorigin>` : '',
      `<style>${css}</style>`,
    ].filter(Boolean).join('\n');
    let inserted = false;
    const next = html.replace(/<link\b[^>]*>/gi, (tag) => {
      if (!isStylesheetLink(tag)) return tag;
      if (inserted) return '';
      inserted = true;
      return replacement + '\n    ' + resourceHints;
    });
    fs.writeFileSync(file, next);
    inlined += 1;
  }
  return { pages: inlined, hash: canonical !== null ? inlineStyleHash(canonical) : null };
}

/**
 * The homepage links one ~200 KiB stylesheet bundle. Inlining it removes the
 * last render-blocking request from the page that carries the traffic: the
 * combined brotli payload is unchanged (HTML and CSS compress to the same
 * total either way), and the browser no longer waits a round trip for the CSS
 * before first paint. Re-measured against an external index-bundle.css on the
 * same throttled mobile profile: inline LCP median 1918 ms, external 2794 ms
 * over three runs, so the homepage keeps the inline copy. The bundle file
 * stays on disk because an HTML copy that a browser or edge cached just before
 * this deploy still references it.
 *
 * The inline copy also makes the homepage's webfonts `optional` instead of
 * `swap`. The hero is the first paint and carries the LCP, so a font that
 * arrives after it re-lays out the h1, search hint and office strip. In the
 * 2 Dec 2026 field window that late swap measured about 0.10 CLS on mobile
 * (blocking every font URL dropped a throttled lab run from 0.111 to 0.006),
 * while preloading the fonts had already been measured as an LCP and TBT
 * regression. `optional` keeps the fallback for that first paint and uses the
 * font on the next navigation, once it is cached; the long-lived external
 * bundle and every other page keep `swap`.
 */
function inlineIndexStyles() {
  const bundlePath = path.resolve(distDir, 'styles', 'index-bundle.css');
  if (!fs.existsSync(bundlePath)) return null;
  const linkPattern = /<link\b[^>]*\brel="stylesheet"[^>]*\bhref="\/styles\/index-bundle\.css(?:\?[^"]*)?"[^>]*>/i;
  const targets = ['index.html', 'visa.html']
    .map((name) => path.resolve(distDir, name))
    .filter((pagePath) => fs.existsSync(pagePath) && linkPattern.test(fs.readFileSync(pagePath, 'utf8')));
  if (!targets.length) return null;
  const raw = fs.readFileSync(bundlePath, 'utf8');
  const css = raw
    .replace(/\r\n?/g, '\n')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/font-display:\s*swap/g, 'font-display: optional');
  if (/<\/style/i.test(css)) {
    throw new Error('index-bundle.css contains a closing </style> sequence and cannot be inlined');
  }
  // Most of the sheet styles surfaces that only exist after a script renders a
  // tab: results, history, saved, alerts and tools. Keeping those rules out of
  // the served document and requesting them after the load event cut first
  // contentful paint on the throttled mobile profile from 928 ms to 728 ms
  // without changing what the static shell paints.
  // Split each page against what it paints before scroll. The homepage marks
  // the end of its first screen with `first-paint:end`: the office directory,
  // latest-report list and footer stay below the fold, so their rules travel in
  // the deferred sheet instead of the document. visa.html has no marker and is
  // split against its whole served shell.
  const paintDoc = (html) => {
    const end = html.indexOf('<!-- first-paint:end -->');
    if (end === -1) return html;
    const head = html.match(/<head[\s\S]*?<\/head>/i);
    const body = html.indexOf('<body');
    if (!head || body === -1) return html;
    return head[0] + html.slice(body, end);
  };
  const pages = targets.map((pagePath) => ({
    name: path.basename(pagePath),
    html: fs.readFileSync(pagePath, 'utf8'),
  }));
  // The homepage inlines only its first screen, so it drops substantially more
  // than visa.html, which keeps its whole shell inline. Each page therefore has
  // its own critical text; both share the homepage's deferred sheet. That sheet
  // contains every rule the homepage did not inline, including the few that
  // visa.html already has inline: a late duplicate of an identical rule is
  // harmless, and one shared file keeps the styles budget in bounds.
  const home = pages.find((page) => page.name === 'index.html') || pages[0];
  const homeSplit = splitCssForFirstPaint(css, [paintDoc(home.html)]);
  const visa = pages.find((page) => page.name === 'visa.html');
  const visaSplit = visa ? splitCssForFirstPaint(css, [visa.html]) : homeSplit;
  const extrasHash = createHash('sha256').update(homeSplit.deferred, 'utf8').digest('hex').slice(0, 10);
  const extrasName = `index-extras-${extrasHash}.css`;
  // Hashed sheets from earlier builds stay on disk otherwise; they count
  // against the styles budget and are never requested again.
  for (const old of fs.readdirSync(path.resolve(distDir, 'styles'))) {
    if (/^index-extras-[a-f0-9]+\.css$/.test(old) && old !== extrasName) {
      fs.rmSync(path.resolve(distDir, 'styles', old), { force: true });
    }
  }
  fs.writeFileSync(path.resolve(distDir, 'styles', extrasName), homeSplit.deferred);
  const resourceHints = [
    '<link rel="preconnect" href="https://cdn.jsdelivr.net" crossorigin>',
    '<link rel="dns-prefetch" href="https://cdn.jsdelivr.net">',
    '<link rel="preconnect" href="https://irishvisaupdatetracker.pages.dev" crossorigin>',
  ].join('\n    ');
  const newHead = `    ${resourceHints}\n  </head>`;
  let inlined = 0;
  const hashes = [];
  for (const page of pages) {
    if (!linkPattern.test(page.html)) continue;
    const split = page.name === 'index.html' ? homeSplit : visaSplit;
    const withStyle = page.html
      .replace(linkPattern, `<style>${split.critical}</style>`)
      .replace(/<html\b([^>]*)>/i, `<html$1 data-late-css="/styles/${extrasName}">`);
    fs.writeFileSync(path.resolve(distDir, page.name), withStyle.replace('</head>', newHead));
    hashes.push(inlineStyleHash(split.critical));
    inlined += 1;
  }
  if (!inlined) return null;
  return {
    hash: inlineStyleHash(homeSplit.critical),
    hashes,
    bytes: Buffer.byteLength(homeSplit.critical, 'utf8'),
    deferredBytes: Buffer.byteLength(homeSplit.deferred, 'utf8'),
    deferred: extrasName,
    pages: inlined,
  };
}

function matchingClose(html, tag, from) {
  const re = new RegExp(`<\\/?${tag}\\b[^>]*>`, 'gi');
  re.lastIndex = from;
  let depth = 1;
  let match;
  while ((match = re.exec(html))) {
    if (match[0][1] === '/') {
      depth -= 1;
      if (depth === 0) return match.index;
    } else if (!/\/>$/.test(match[0])) {
      depth += 1;
    }
  }
  return -1;
}

function replaceFields(html, attribute, values) {
  const re = new RegExp(`<([a-z0-9]+)\\b[^>]*\\b${attribute}="([^"]+)"[^>]*>`, 'gi');
  let result = '';
  let cursor = 0;
  let match;
  while ((match = re.exec(html))) {
    const key = match[2];
    if (!Object.prototype.hasOwnProperty.call(values, key)) continue;
    const tag = match[1].toLowerCase();
    const start = match.index + match[0].length;
    const close = matchingClose(html, tag, start);
    if (close === -1) continue;
    result += html.slice(cursor, start) + values[key];
    cursor = close;
    re.lastIndex = close + `</${tag}>`.length;
  }
  return result + html.slice(cursor);
}

const REPORT_HISTORY_LIMIT = 8;
const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const escapeHtml = (value) => String(value).replace(/[&<>"]/g, (char) => HTML_ESCAPES[char]);
const officeUpdateLabel = (name) => `Get updates: ${name} publication updates on Telegram`;

function replaceMetaContent(html, attribute, value) {
  const pattern = new RegExp(`(<meta ${attribute} content=")[^"]*(")`, 'i');
  return html.replace(pattern, (match, open, close) => open + escapeHtml(value) + close);
}

function httpUrl(value) {
  const raw = String(value || '').trim();
  if (!/^https?:\/\//i.test(raw)) return '';
  try {
    return new URL(raw).href;
  } catch {
    return '';
  }
}

function loadReportArchive(assetsRoot) {
  const file = path.resolve(assetsRoot, 'data', 'reports', 'index.json');
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    console.warn('Warning: data/reports/index.json is not valid JSON; keeping office report-history fallbacks');
    return null;
  }
}

function summarizeOfficeDecisions(rows) {
  const byDate = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const date = String(row && row.date || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    if (!byDate.has(date)) byDate.set(date, { total: 0, approved: 0, refused: 0 });
    const bucket = byDate.get(date);
    bucket.total += 1;
    if (/^approved/i.test(String(row.decision || ''))) bucket.approved += 1;
    else bucket.refused += 1;
  }
  return byDate;
}

function loadOfficeDecisionSummary(assetsRoot, slug) {
  const file = path.resolve(assetsRoot, 'data', `embassy-${slug}.json`);
  if (!fs.existsSync(file)) return new Map();
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return summarizeOfficeDecisions(parsed && parsed.decisions);
  } catch {
    console.warn(`Warning: data/embassy-${slug}.json is not valid JSON; using archive counts without row outcomes`);
    return new Map();
  }
}

/**
 * Rows for the office page's report-history table, newest first.
 *
 * The report index supplies report-specific outcomes where they were recorded.
 * The manifest's archive_reports supplies every archived report date, including
 * older reports whose outcomes are absent from the report index. For those
 * dates, approved/refused counts come from the office's own decision file,
 * grouped by report-period date. A date links to a report permalink only when
 * that permalink exists in the report index. Consecutive entries with the same
 * counts and source are one unchanged snapshot checked again (Dublin's list)
 * and are collapsed into one row.
 */
function buildReportHistory(office, reports, decisionSummary = new Map()) {
  const entries = distinctReports(
    reports && reports.offices && Array.isArray(reports.offices[office.slug])
      ? reports.offices[office.slug]
      : [],
  );
  const indexed = new Map();
  for (const entry of entries) {
    if (!entry || !/^\d{4}-\d{2}-\d{2}/.test(String(entry.report_date || ''))) continue;
    indexed.set(String(entry.report_date).slice(0, 10), entry);
  }

  const archived = new Map();
  for (const report of Array.isArray(office.archive_reports) ? office.archive_reports : []) {
    if (!report || !/^\d{4}-\d{2}-\d{2}/.test(String(report.report_date || ''))) continue;
    const date = String(report.report_date).slice(0, 10);
    if (!archived.has(date)) archived.set(date, report);
  }

  const dates = [...new Set([...indexed.keys(), ...archived.keys()])]
    .sort((a, b) => b.localeCompare(a));
  const rows = [];
  let previous = '';
  for (const date of dates) {
    const report = indexed.get(date);
    const archiveReport = archived.get(date);
    const summary = decisionSummary.get(date);
    const decisions = Math.max(0,
      Number(report && report.decisions) ||
      Number(archiveReport && archiveReport.decisions) ||
      Number(summary && summary.total) || 0);

    let approved = report ? Number(report.approved) : NaN;
    let refused = report ? Number(report.refused) : NaN;
    let hasOutcomes = Boolean(report) && Number.isFinite(approved) && Number.isFinite(refused) &&
      (approved + refused > 0 || decisions === 0);
    if (!hasOutcomes && summary) {
      approved = Math.max(0, Number(summary.approved) || 0);
      refused = Math.max(0, Number(summary.refused) || 0);
      hasOutcomes = true;
    }
    if (!Number.isFinite(approved)) approved = 0;
    if (!Number.isFinite(refused)) refused = 0;

    const sourceEntry = report && (report.source_file || report.source_url)
      ? report
      : archiveReport && (archiveReport.source_file || archiveReport.source_url)
        ? archiveReport
        : { source_file: office.source_file, report_date: office.report_date };
    const sourceFile = reportSource(sourceEntry, office).href;
    const row = {
      reportDate: date,
      decisions,
      approved: Math.max(0, approved),
      refused: Math.max(0, refused),
      sourceFile,
      hasReportPage: Boolean(report),
      hasOutcomes,
    };
    const key = [
      row.decisions, row.approved, row.refused, row.sourceFile, row.hasReportPage, row.hasOutcomes,
    ].join('|');
    if (key === previous) continue;
    previous = key;
    rows.push(row);
    if (rows.length >= REPORT_HISTORY_LIMIT) break;
  }

  // An office missing from both public archives still gets its latest manifest report.
  if (!rows.length && /^\d{4}-\d{2}-\d{2}/.test(String(office.report_date || ''))) {
    const reportDate = String(office.report_date).slice(0, 10);
    rows.push({
      reportDate,
      decisions: Math.max(0, Number(office.decisions) || 0),
      approved: Math.max(0, Number(office.approved) || 0),
      refused: Math.max(0, Number(office.refused) || 0),
      sourceFile: reportSource({ source_file: office.source_file, report_date: office.report_date }, office).href,
      hasReportPage: indexed.has(reportDate),
      hasOutcomes: Number.isFinite(Number(office.approved)) && Number.isFinite(Number(office.refused)),
    });
  }

  const html = !rows.length
    ? '<tr><td colspan="6">No dated reports are recorded yet.</td></tr>'
    : rows.map((row) => {
    const rate = row.hasOutcomes && row.decisions
      ? `${((row.approved / row.decisions) * 100).toFixed(1)}%`
      : '—';
    const href = httpUrl(row.sourceFile) || httpUrl(office.source_url);
    const source = href
      ? `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${row.sourceFile === office.source_url ? 'Official page' : 'Official source'}</a>`
      : '—';
    const dateCell = row.hasReportPage
      ? `<a href="/reports/${office.slug}/${row.reportDate}"><time datetime="${row.reportDate}">${escapeHtml(longDate(row.reportDate))}</time></a>`
      : `<time datetime="${row.reportDate}">${escapeHtml(longDate(row.reportDate))}</time>`;
    return `<tr><td>${dateCell}</td>` +
      `<td>${row.decisions.toLocaleString('en-IE')}</td>` +
      `<td>${row.approved.toLocaleString('en-IE')}</td>` +
      `<td>${row.refused.toLocaleString('en-IE')}</td>` +
      `<td>${rate}</td>` +
      `<td>${source}</td></tr>`;
  }).join('\n            ');
  return { rows, html };
}

function isWeekday(date) {
  const value = new Date(`${date}T00:00:00Z`);
  return value.getUTCDay() !== 0 && value.getUTCDay() !== 6;
}

function addDays(date, days) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function reportDateLinks(rows) {
  const links = rows
    .filter((row) => row.decisions >= 10 && isWeekday(row.reportDate))
    .slice(0, 8)
    .map((row) => `<a href="/decisions/${row.reportDate}">${escapeHtml(longDate(row.reportDate))}</a>`);
  return `${links.length ? `${links.join(' · ')} · ` : ''}<a href="/decisions">All dates in the archive</a>`;
}

function nextExpectedDate(office, latestDate) {
  if (!latestDate || SNAPSHOT_OFFICES.has(office.slug)) return '';
  const today = new Date().toISOString().slice(0, 10);
  if (office.slug === 'new-delhi') {
    let date = addDays(latestDate > today ? latestDate : today, 1);
    while (!isWeekday(date)) date = addDays(date, 1);
    return date;
  }
  let date = addDays(latestDate, 7);
  while (date < today) date = addDays(date, 7);
  return date;
}

function share(approved, total) {
  return total ? `${((approved / total) * 100).toFixed(1)}%` : '0.0%';
}

function whatChangedHtml(office, reports) {
  const entries = distinctReports(
    (reports && reports.offices && reports.offices[office.slug]) || [],
  );
  const latest = entries[0] || {};
  const latestDate = String(latest.report_date || office.report_date || '').slice(0, 10);
  const latestDecisions = Math.max(0, Number(latest.decisions ?? office.decisions) || 0);
  const latestApproved = Math.max(0, Number(latest.approved ?? office.approved) || 0);
  const previous = entries.find((entry) => String(entry.report_date).slice(0, 10) !== latestDate) || null;
  const prevDate = previous ? String(previous.report_date).slice(0, 10) : '';
  const prevDecisions = previous ? Math.max(0, Number(previous.decisions) || 0) : 0;
  const prevApproved = previous ? Math.max(0, Number(previous.approved) || 0) : 0;
  const latestShare = share(latestApproved, latestDecisions);
  const prevShare = share(prevApproved, prevDecisions);
  const shareText = prevShare === latestShare
    ? `the approval share is unchanged at ${latestShare}`
    : `the approval share moved from ${prevShare} to ${latestShare}`;

  let change;
  if (!previous) {
    change = `The tracker holds one ${office.name} ${SNAPSHOT_OFFICES.has(office.slug) ? 'snapshot' : 'report'} (${longDate(latestDate)}, ${latestDecisions.toLocaleString('en-IE')} decisions), so there is no earlier file to compare.`;
  } else if (latestDecisions === prevDecisions) {
    change = `The latest ${office.name} file (${longDate(latestDate)}) contains ${latestDecisions.toLocaleString('en-IE')} decisions, the same total as the file dated ${longDate(prevDate)}; ${shareText}.`;
  } else {
    const delta = latestDecisions - prevDecisions;
    change = `The latest ${office.name} file (${longDate(latestDate)}) contains ${latestDecisions.toLocaleString('en-IE')} decisions, ${Math.abs(delta).toLocaleString('en-IE')} ${delta > 0 ? 'more' : 'fewer'} than the file dated ${longDate(prevDate)}; ${shareText}.`;
  }

  const next = nextExpectedDate(office, latestDate);
  let nextText;
  if (next) {
    nextText = office.slug === 'new-delhi'
      ? `The next weekday file is expected on ${longDate(next)}; New Delhi normally publishes each weekday morning.`
      : `The next weekly report is expected on ${longDate(next)}.`;
  } else if (office.slug === 'dublin') {
    nextText = 'Dublin publishes its list on Tuesdays; the tracker checks daily for a newer snapshot.';
  } else {
    nextText = 'This office publishes a snapshot rather than a dated series; the tracker checks daily for a newer file.';
  }
  return `${change} ${nextText}`;
}

/**
 * The home page and daily summaries are static HTML. Write the latest New
 * Delhi count and report date into that text at build time so readers without
 * JavaScript - and AI tools that do not execute it - see the same fresh
 * figures as the dashboard. The checked-in HTML carries the same sentence as
 * a fallback for local development.
 */
export function injectLiveSummary(options = {}) {
  const assetsRoot = path.resolve(options.assetsRootDir || assetsRootDir);
  const dist = path.resolve(options.distDir || distDir);
  // visa_meta.fileDate is null on a weekend/holiday run (the scraper
  // deliberately preserves the last file date), which used to leave the
  // checked-in "19 November / checked 20 November" sentence frozen in the
  // build. Read the manifest instead: it carries the report date, the count
  // and the actual fetch time for every office.
  const freshness = loadFreshness(assetsRoot);
  const office = freshness.bySlug['new-delhi'];
  if (!office || !office.report_date) return;

  const fileDate = longDate(office.report_date);
  const checked = office.checked_at ? timeHTML(office.checked_at) : fileDate;
  // Plain text for the <time> element itself: timeHTML() already returns a
  // complete <time> element, so nesting it inside #visa-as-of appended one
  // stray </time> per build.
  const checkedText = office.checked_label || fileDate;
  const count = office.decisions.toLocaleString('en-IE');
  const through = longDate(office.official_data_through);
  const observation = office.observation_note ? ` ${office.observation_note}` : '';
  const summary = `${count} New Delhi decisions in the latest official file (report ${fileDate}` +
    (through && through !== fileDate ? `; official decisions dated through ${through}` : '') +
    `). Checked ${checked}.${observation}`;
  // The homepage keeps the observation sentence: without it a reader cannot
  // tell that search covers decisions dated after the official file.
  const homeSummary = summary;

  for (const page of ['index.html', 'daily-summaries.html']) {
    const file = path.resolve(dist, page);
    if (!fs.existsSync(file)) continue;
    const html = fs.readFileSync(file, 'utf8').replace(
      /(<p[^>]*data-live-summary[^>]*>)[\s\S]*?(<\/p>)/,
      `$1${page === 'index.html' ? homeSummary : summary}$2`
    );
    fs.writeFileSync(file, html);
  }

  // Keep the daily summaries freshness line fresh for no-JavaScript readers too.
  const dailyPath = path.resolve(dist, 'daily-summaries.html');
  if (fs.existsSync(dailyPath)) {
    const iso = String(office.checked_at || office.report_date).slice(0, 10);
    const daily = fs.readFileSync(dailyPath, 'utf8')
      .replace(/(<time id="visa-as-of" datetime=")[^"]*(">)[\s\S]*?(<\/time>)/, `$1${iso}$2${checkedText}$3`)
      .replace(/(<span id="visa-rows">)[\s\S]*?(<\/span>)/, `$1${count}$2`);
    fs.writeFileSync(dailyPath, daily);
  }

  console.log(`Live summary: ${summary}`);
}

/**
 * The homepage's newest-publication sentence.
 *
 * The title promises "today", so the body must not date the page itself: an
 * "As of <build day>" sentence reads stale as soon as the result is served the
 * next day. Naming the newest official publication keeps the checkable fact —
 * which file is newest — without claiming the page was built today, and stays
 * true until a newer file is published.
 */
export function newestPublicationLine(freshness) {
  const offices = Array.isArray(freshness && freshness.offices) ? freshness.offices : [];
  const latest = offices
    .map((office) => String(office.report_date || '').slice(0, 10))
    .filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date))
    .sort()
    .at(-1);
  if (!latest) return '';
  const newest = offices.filter(
    (office) => String(office.report_date || '').slice(0, 10) === latest,
  );
  const names = newest.map((office) => escapeHtml(office.name || office.slug)).join(', ');
  const publication = newest.length > 1 ? 'publications' : 'publication';
  return `Newest official ${publication}: ${longDate(latest)}${names ? ` (${names})` : ''}. The tracker checks every weekday.`;
}

/** Write the newest-publication line into the homepage. */
export function injectNewestPublicationLine(options = {}) {
  const assetsRoot = path.resolve(options.assetsRootDir || assetsRootDir);
  const dist = path.resolve(options.distDir || distDir);
  const pagePath = path.resolve(dist, 'index.html');
  if (!fs.existsSync(pagePath)) return;
  const copy = newestPublicationLine(loadFreshness(assetsRoot));
  if (!copy) return;
  const html = fs.readFileSync(pagePath, 'utf8').replace(
    /(<p[^>]*data-newest-publication-line[^>]*>)[\s\S]*?(<\/p>)/,
    `$1${copy}$2`,
  );
  fs.writeFileSync(pagePath, html);
  console.log(`Newest publication line: ${copy}`);
}

/** A short date in the same shape the browser formats search impacts with. */
function shortDateLabel(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || ''));
  if (!match) return '';
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/**
 * The sentence for one office behind schedule.
 *
 * Keep in step with `officeSearchImpact()` in scripts/index.js: the static
 * banner and the hydrated banner must render the same markup, or the later one
 * becomes a larger LCP candidate and undoes the point of rendering it early.
 */
function staticOfficeImpact(office) {
  const name = office.name || office.slug;
  const report = shortDateLabel(office.report_date);
  const missing = ' A decision published after that may not appear in a search yet.';
  if (office.status === 'error') {
    return `The ${name} source was unavailable at the last check.` +
      (report ? ` The latest official report is ${report}.` : '') + missing;
  }
  if (office.overdue) {
    const due = shortDateLabel(office.due_at);
    return `The ${name} report is overdue` + (due ? ` (expected since ${due})` : '') + '.' +
      (report ? ` The latest official report is ${report}.` : '') + missing;
  }
  if (office.stale) {
    return `The latest ${name} report is ${office.age_label || 'older than expected'}.` +
      (report ? ` It is dated ${report}.` : '') + missing;
  }
  if (office.attention) {
    return `The latest ${name} report needs attention.` +
      (report ? ` The latest official report is ${report}.` : '') + missing;
  }
  return '';
}

/**
 * Render the "Some search results may be incomplete" banner into the page.
 *
 * Cloudflare RUM showed LCP on this site is always text and always late for the
 * same reason: `lcpResourceLoadDelay` is 0 and 65% of the mobile LCP is element
 * render delay, because the shell in scripts/index.js builds the banner after
 * first paint. It was the LCP element in 140 of 1,020 sampled sessions. The same
 * markup in the served HTML paints with the document, and because the hydrated
 * banner is the same size it does not replace the candidate.
 */
export function staticFreshnessBannerHTML(freshness = loadFreshness(assetsRootDir)) {
  // `attention` covers error, a non-official status, overdue and stale; use it
  // as well as the individual flags so the static and hydrated banners agree.
  const issues = freshness.offices.filter((office) =>
    office.attention || office.status === 'error' || office.overdue || office.stale);
  if (!issues.length) return { html: '', offices: [] };
  const items = issues.map((office) =>
    `<li>${escapeHtml(staticOfficeImpact(office))} ` +
    `<a href="/${escapeHtml(office.slug)}-visa-decisions">` +
    `${escapeHtml(office.name || office.slug)} visa decisions</a></li>`).join('');
  return {
    offices: issues.map((office) => office.slug),
    html: '<div class="site-freshness" role="status"><details class="site-freshness-details">' +
      '<summary><strong>Some search results may be incomplete.</strong>' +
      `<span class="site-freshness-count">${issues.length}${issues.length === 1 ? ' office' : ' offices'} flagged</span></summary>` +
      `<div class="site-freshness-body"><ul class="site-freshness-list">${items}</ul>` +
      '<p>Check the office page before assuming a decision is not published. ' +
      '<a href="/status">See what each office covers</a>.</p></div></details></div>',
  };
}

/** Write the static banner between the markers in the homepage article. */
export function injectStaticFreshness(options = {}) {
  const assetsRoot = path.resolve(options.assetsRootDir || assetsRootDir);
  const dist = path.resolve(options.distDir || distDir);
  const pagePath = path.resolve(dist, 'index.html');
  if (!fs.existsSync(pagePath)) return { written: false, reason: 'no-page', offices: [] };
  const banner = staticFreshnessBannerHTML(loadFreshness(assetsRoot));
  const html = fs.readFileSync(pagePath, 'utf8');
  const pattern = /<!-- static-freshness:start -->[\s\S]*?<!-- static-freshness:end -->/;
  if (!pattern.test(html)) return { written: false, reason: 'no-marker', offices: [] };
  fs.writeFileSync(pagePath, html.replace(pattern,
    `<!-- static-freshness:start -->${banner.html}<!-- static-freshness:end -->`));
  return { written: true, offices: banner.offices };
}

/**
 * Homepage search snippet. "ireland visa decisions today" is the query with
 * the most impressions and it currently lands on `/`, so the snippet has to
 * state the newest official file date and its decision count; a generic
 * "search all 6 offices" title gives a searcher nothing to click. The same
 * figures are also the India-first entry point, because New Delhi is the file
 * that query is about.
 */
export function injectHomepageSeo(options = {}) {
  const assetsRoot = path.resolve(options.assetsRootDir || assetsRootDir);
  const dist = path.resolve(options.distDir || distDir);
  const pagePath = path.resolve(dist, 'index.html');
  if (!fs.existsSync(pagePath)) return;
  const office = loadFreshness(assetsRoot).bySlug['new-delhi'];
  if (!office || !office.report_date) return;
  const decisions = Number(office.decisions) || 0;
  if (!decisions) return;

  const reportDate = String(office.report_date).slice(0, 10);
  const count = decisions.toLocaleString('en-IE');
  // The head queries ("irish visa decisions", "ireland visa decisions today",
  // and the New Delhi variants) all need the same answer in the snippet: the
  // office, the number of published decisions and the newest file date. This
  // build runs when the data updates, so the date is current rather than stale
  // boilerplate. The word "today" is not used as a promise; the date says what
  // the office published.
  const title = `Irish visa decision list: ${count} New Delhi, ${compactDate(reportDate)}`;
  const description = `The latest New Delhi decision list has ${count} published decisions to ${longDate(reportDate)}. See all six Irish visa offices. Not an approval rate.`;
  const headline = `New Delhi visa decisions: ${count} to ${longDate(reportDate)}`;
  const checked = checkedStamp(office.last_success_at) || checkedStamp(reportDate);
  const freshnessLine = `<strong>Last checked:</strong> <time datetime="${escapeHtml(String(office.last_success_at || '').slice(0, 10))}">${escapeHtml(checked)}</time> &middot; <strong>New Delhi publishes each weekday, around 11:00 IST.</strong> <a href="/status">All six offices</a>.`;
  const indiaLine = `<strong>India:</strong> <a href="/new-delhi-visa-decisions">New Delhi Irish visa decisions</a> — latest official file ${longDate(reportDate)}, ${count} decisions.`;

  let html = fs.readFileSync(pagePath, 'utf8');
  html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtml(title)}</title>`);
  html = replaceMetaContent(html, 'name="description"', description);
  html = replaceMetaContent(html, 'property="og:title"', title);
  html = replaceMetaContent(html, 'property="og:description"', description);
  html = replaceMetaContent(html, 'name="twitter:title"', title);
  html = replaceMetaContent(html, 'name="twitter:description"', description);
  html = html.replace(
    /(<h1[^>]*data-home-headline[^>]*>)[\s\S]*?(<\/h1>)/i,
    `$1${escapeHtml(headline)}$2`,
  );
  html = html.replace(
    /(<p[^>]*data-india-line[^>]*>)[\s\S]*?(<\/p>)/,
    `$1${indiaLine}$2`,
  );
  html = html.replace(
    /(<p[^>]*data-freshness-line[^>]*>)[\s\S]*?(<\/p>)/,
    `$1${freshnessLine}$2`,
  );
  fs.writeFileSync(pagePath, html);
  console.log(`Homepage snippet: ${title}`);
}

export function injectOfficePages(options = {}) {
  const assetsRoot = path.resolve(options.assetsRootDir || assetsRootDir);
  const dist = path.resolve(options.distDir || distDir);
  const manifestPath = path.resolve(assetsRoot, 'data', 'data_manifest.json');
  if (!fs.existsSync(manifestPath)) return;
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch {
    console.warn('Warning: data_manifest.json is not valid JSON; keeping office fallbacks');
    return;
  }
  if (!Array.isArray(manifest.offices)) return;

  const reports = loadReportArchive(assetsRoot);
  const freshness = loadFreshness(assetsRoot);

  const decisionsPath = path.resolve(assetsRoot, 'data', 'visa_decisions.json');
  if (!fs.existsSync(decisionsPath)) {
    console.warn('Warning: data/visa_decisions.json is missing; keeping office fallbacks');
    return;
  }
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(decisionsPath, 'utf8'));
  } catch {
    console.warn('Warning: data/visa_decisions.json is not valid JSON; keeping office fallbacks');
    return;
  }
  if (!Array.isArray(parsed)) {
    console.warn('Warning: data/visa_decisions.json is not an array; keeping office fallbacks');
    return;
  }
  // Notice rows such as "NO_FILE_2026-11-21 — Visa Office is closed" are not
  // decisions. Counting one as a published day made the office page claim 129
  // days of history and a 21 Nov decision date.
  const visaRows = parsed.filter((row) => Array.isArray(row) && /^(approved|refused)$/i.test(String(row[2] || '').trim()));

  const byDate = summarizeDecisions(visaRows);
  if (!byDate.size) {
    console.warn('Warning: data/visa_decisions.json has no dated decisions; keeping office fallbacks');
    return;
  }
  const allDates = [...byDate.keys()].sort();

  for (const office of manifest.offices) {
    const file = `${office.slug}-visa-decisions.html`;
    const pagePath = path.resolve(dist, file);
    if (!fs.existsSync(pagePath)) continue;
    const decisionSummary = loadOfficeDecisionSummary(assetsRoot, office.slug);
    const canonical = freshness.bySlug[office.slug];

    const decisions = canonical ? canonical.decisions : Number(office.decisions) || 0;
    const approved = canonical ? canonical.approved : Number(office.approved) || 0;
    const refused = canonical ? canonical.refused : Number(office.refused) || 0;
    const approvalShare = decisions ? `${((approved / decisions) * 100).toFixed(1)}%` : '0.0%';
    const refusedShare = decisions ? `${((refused / decisions) * 100).toFixed(1)}%` : '0.0%';
    const latestDate = canonical ? canonical.report_date : office.report_date;
    const latest = longDate(latestDate);
    const isSnapshot = canonical ? canonical.snapshot : SNAPSHOT_OFFICES.has(office.slug);
    const checked = canonical
      ? checkedStamp(canonical.checked_at) || latest
      : longDate(office.as_of || office.fetched_at);
    const successLabel = canonical
      ? canonical.last_success_label || checkedStamp(canonical.checked_at) || latest
      : checked;
    const attemptLabel = canonical
      ? canonical.last_attempt_label || checkedStamp(canonical.last_attempt_at) || successLabel
      : successLabel;
    const attemptIsLater = Boolean(canonical && canonical.last_attempt_at && canonical.last_success_at &&
      Date.parse(canonical.last_attempt_at) > Date.parse(canonical.last_success_at));
    const checkFailure = canonical && canonical.warning ? ` (${escapeHtml(canonical.warning)})` : '';
    const checkCopy = canonical && canonical.status === 'error'
      ? (attemptIsLater
        ? `The last successful check on ${escapeHtml(successLabel)} found no newer decision-file link than the ${escapeHtml(latest)} snapshot. The tracker's latest check on ${escapeHtml(attemptLabel)} failed${checkFailure}, so this snapshot may be older than the office's current file. That does not mean no decisions have been made since; it means the tracker has not yet found a newer published file.`
        : `The last successful check on ${escapeHtml(successLabel)} found no newer decision-file link than the ${escapeHtml(latest)} snapshot. The tracker's latest check failed${checkFailure}, so this snapshot may be older than the office's current file. That does not mean no decisions have been made since; it means the tracker has not yet found a newer published file.`)
      : `The last check on ${escapeHtml(successLabel)} found no newer decision-file link than the ${escapeHtml(latest)} snapshot. That does not mean no decisions have been made since; it means the tracker has not found a newer published file.`;
    const reportCount = Array.isArray(office.archive_reports) && office.archive_reports.length
      ? office.archive_reports.length
      : 1;
    const archiveTotal = Number(office.archive_decisions) || decisions;
    const historyState = deriveOfficeHistory({
      slug: office.slug,
      snapshot: isSnapshot,
      reportCount,
      archiveTotal,
      dates: allDates,
      byDate,
      officialDate: office.report_date,
    });

    const checkedHTML = canonical
      ? timeHTML(canonical.last_success_at || canonical.checked_at)
      : escapeHtml(checked);
    const refusal = refusalFigure({ slug: office.slug, decisions, refused, latest: latestDate });
    const fields = {
      'latest-date': latest,
      'refusal-rate': escapeHtml(refusal.rateText),
      'refusal-month': escapeHtml(refusal.month),
      'refusal-sample': escapeHtml(refusal.sample),
      'refusal-scope': escapeHtml(refusal.scope),
      'refusal-line': escapeHtml(refusal.line),
      'checked-date': checkedHTML,
      decisions: decisions.toLocaleString('en-IE'),
      approved: approved.toLocaleString('en-IE'),
      refused: refused.toLocaleString('en-IE'),
      'approval-share': approvalShare,
      'refused-share': refusedShare,
      'check-copy': checkCopy,
      history: historyState.history,
      archive: historyState.archive,
    };

    if (office.slug === 'new-delhi' && historyState.latestDay) {
      // The official file date is the cutoff for the latest published file.
      // New Delhi rows can exist after that date; show them separately and
      // label them as a partial tracker day rather than calling them the
      // latest official-file day.
      fields['latest-day'] = historyState.latestDay;
      fields['tracker-latest'] = historyState.trackerLatest;
    }

    let html = replaceFields(fs.readFileSync(pagePath, 'utf8'), 'data-office', fields);
    const reportHistory = buildReportHistory(office, reports, decisionSummary);
    html = replaceFields(html, 'data-report-history', {
      [office.slug]: reportHistory.html,
    });
    html = replaceFields(html, 'data-report-dates', {
      [office.slug]: reportDateLinks(reportHistory.rows),
    });
    html = replaceFields(html, 'data-office-change', {
      [office.slug]: whatChangedHtml(office, reports),
    });
    // The analysis section is rebuilt from the whole archived series so an
    // office page never shows a stale cadence or a summed cumulative file.
    const analysis = officeAnalysis(
      office.slug,
      distinctReports((reports && reports.offices && reports.offices[office.slug]) || []),
      { checkedDate: String(canonical && (canonical.last_success_at || canonical.checked_at) || '').slice(0, 10) },
    );
    html = replaceFields(html, 'data-office-analysis', {
      [office.slug]: officeAnalysisHtml(analysis, { name: office.name }),
    });

    // Every office page gets a current-fact snippet: the named office query,
    // the latest official publication date, the countries covered and the
    // application-number action. New Delhi, Abu Dhabi and Ankara are the first
    // priority for CTR, but the same template keeps all six consistent.
    const seoCoverage = {
      'new-delhi': 'India, Bangladesh, Nepal and Sri Lanka',
      beijing: 'China, Hong Kong, Macau and Mongolia',
      'abu-dhabi': 'the UAE, Afghanistan, Algeria, Bahrain, Jordan, Kuwait, Lebanon, Libya, Morocco, Oman, Qatar, Sudan, Syria and Tunisia',
      abuja: 'Nigeria, Ghana, Côte d’Ivoire and Senegal',
      ankara: 'Türkiye, Azerbaijan and Saudi residents',
      dublin: 'Pakistan and transferred applications',
    }[office.slug] || 'its published applications';
    const seoTitle = officeTitle(office.slug, latestDate, decisions, refused) || `${office.name} visa decisions — ${decisions.toLocaleString('en-IE')} — ${latest}`;
    const seoDescription = officeDescription(office.slug, latestDate, decisions, approved, refused)
      || `The ${office.name} ${isSnapshot ? 'snapshot' : 'file'} for ${latest} lists ${decisions.toLocaleString('en-IE')} decisions: ${approved.toLocaleString('en-IE')} approved and ${refused.toLocaleString('en-IE')} refused. Not an approval rate.`;
    html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtml(seoTitle)}</title>`);
    html = replaceMetaContent(html, 'property="og:title"', seoTitle);
    html = replaceMetaContent(html, 'name="twitter:title"', seoTitle);
    html = replaceMetaContent(html, 'name="description"', seoDescription);
    html = replaceMetaContent(html, 'property="og:description"', seoDescription);
    html = replaceMetaContent(html, 'name="twitter:description"', seoDescription);

    const latestSource = reportSource(office, office).href;
    if (latestSource) {
      html = html.replace(
        /(<a[^>]*data-office="source-file"[^>]*href=")[^"]*(")/i,
        (match, open, close) => open + latestSource.replace(/"/g, '&quot;') + close,
      );
    }
    // The page changes when its own file is successfully read, not when the
    // shared pipeline last ran. Using the manifest's build date let Beijing
    // claim 21 Nov on a page whose visible last check was 18 Nov.
    const modifiedAt = canonical
      ? String(canonical.last_success_at || canonical.checked_at || canonical.report_date || '').slice(0, 10)
      : String(office.as_of || office.fetched_at || office.report_date || '').slice(0, 10);
    if (modifiedAt) {
      html = html.replace(/"dateModified":\s*"\d{4}-\d{2}-\d{2}"/g, `"dateModified": "${modifiedAt}"`);
    }
    fs.writeFileSync(pagePath, html);
  }
  console.log('Office pages: injected latest manifest data.');
}

/** The homepage's compact latest-report block. One newest dated permalink per
 *  office plus one link to the newest quality-gated date page, outside the
 *  hydrating dashboard so both stay in the initial HTML for readers and
 *  crawlers. */
export function injectHomeLatestReports(options = {}) {
  const assetsRoot = path.resolve(options.assetsRootDir || assetsRootDir);
  const dist = path.resolve(options.distDir || distDir);
  const pagePath = path.resolve(dist, 'index.html');
  if (!fs.existsSync(pagePath)) return;

  const manifestPath = path.resolve(assetsRoot, 'data', 'data_manifest.json');
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch {
    console.warn('Warning: data_manifest.json is not valid JSON; keeping homepage latest-report fallbacks');
    return;
  }
  if (!Array.isArray(manifest.offices) || !manifest.offices.length) return;

  const reports = loadReportArchive(assetsRoot);
  const decisionDates = reports && reports.offices
    ? [...new Set(Object.values(reports.offices).flatMap((entries) =>
        (Array.isArray(entries) ? entries : [])
          .map((entry) => String(entry && entry.report_date || '').slice(0, 10))
          .filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date)),
      ))].sort((a, b) => b.localeCompare(a))
    : [];
  // A report date does not always have a date page: weekends and days below
  // the quality threshold are deliberately absent. Link only what this build
  // emitted, just as the office report rows do.
  const latestDecisionDate = decisionDates.find((date) =>
    fs.existsSync(path.resolve(dist, 'decisions', `${date}.html`)),
  );
  const rows = manifest.offices.map((office) => {
    const slug = String(office.slug || '');
    const name = String(office.name || slug);
    if (!slug || !name) return '';
    const entries = reports && reports.offices && Array.isArray(reports.offices[slug])
      ? reports.offices[slug]
      : [];
    const dates = entries
      .map((entry) => String(entry && entry.report_date || '').slice(0, 10))
      .filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date))
      .sort((a, b) => b.localeCompare(a));
    // Only link a permalink this build actually emitted; otherwise the office
    // page is still useful and the row must not become a 404.
    const latest = dates.find((date) =>
      fs.existsSync(path.resolve(dist, 'reports', slug, `${date}.html`)));
    const reportLink = latest
      ? `<a class="latest-official-report" href="/reports/${escapeHtml(slug)}/${latest}"><strong>${escapeHtml(name)}</strong> <time datetime="${latest}">${escapeHtml(longDate(latest))}</time></a>`
      : `<span class="latest-official-report"><strong>${escapeHtml(name)}</strong> <span class="latest-official-missing">No dated report page yet</span></span>`;
    return `<li data-latest-office="${escapeHtml(slug)}">${reportLink}</li>`;
  }).filter(Boolean);

  if (!rows.length) return;
  const html = fs.readFileSync(pagePath, 'utf8');
  let updated = html.replace(
    /(<ul[^>]*data-latest-official-list[^>]*>)[\s\S]*?(<\/ul>)/i,
    `$1\n        ${rows.join('\n        ')}\n      $2`,
  );
  if (latestDecisionDate) {
    const decisionLink = `<a data-latest-decision-link href="/decisions/${latestDecisionDate}">Newest decision page — ${escapeHtml(longDate(latestDecisionDate))}</a>`;
    updated = updated.replace(
      /<a[^>]*data-latest-decision-link[^>]*>[\s\S]*?<\/a>/i,
      decisionLink,
    );
  }
  if (updated === html) return;
  fs.writeFileSync(pagePath, updated);
  console.log(`Homepage latest reports: ${rows.length} office links; newest decision: ${latestDecisionDate || 'none'}.`);
}

/** Homepage office cards: the six descriptive anchors already exist, and this
 *  adds the one fact a reader deciding where to click needs - the size and date
 *  of that office's latest published file. Built from freshness.json so the
 *  card cannot disagree with the office page's own header. */
export function injectHomeOfficeCards(options = {}) {
  const assetsRoot = path.resolve(options.assetsRootDir || assetsRootDir);
  const dist = path.resolve(options.distDir || distDir);
  const pagePath = path.resolve(dist, 'index.html');
  if (!fs.existsSync(pagePath)) return;
  const freshness = loadFreshness(assetsRoot);
  if (!freshness.offices.length) return;
  let html = fs.readFileSync(pagePath, 'utf8');
  let changed = 0;
  for (const office of freshness.offices) {
    if (!office || !office.slug) continue;
    const route = `/${office.slug}-visa-decisions`;
    if (!fs.existsSync(path.resolve(dist, `${office.slug}-visa-decisions.html`))) continue;
    const decisions = Number(office.decisions) || 0;
    const date = String(office.report_date || '').slice(0, 10);
    if (!decisions || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const label = office.snapshot ? 'snapshot' : 'file';
    const stat = `${decisions.toLocaleString('en-IE')} decisions in the ${longDate(date)} ${label}`;
    // The anchor already carries the stat span after the first build, so the
    // pattern has to accept an existing one. Requiring the anchor to end right
    // after the country span is what froze every card at its 24 November value:
    // the second build could no longer match, and the old numbers stayed.
    const pattern = new RegExp(
      `(<li><a href="${route.replace(/[/-]/g, (char) => `\\${char}`)}"><strong>([^<]+)</strong><span>([^<]*)</span>)` +
      `(?:<span class="office-directory-stat">[^<]*</span>)?(</a></li>)`,
    );
    if (!pattern.test(html)) continue;
    html = html.replace(pattern, (match, open, name, countries, close) =>
      `${open}<span class="office-directory-stat">${escapeHtml(stat)}</span>${close}`);
    changed += 1;
  }
  if (!changed) return;
  fs.writeFileSync(pagePath, html);
  console.log(`Homepage office cards: ${changed} latest-file counts.`);
}

function searchWindowText(office) {
  const from = String(office.search_from || '').slice(0, 10);
  const through = String(office.search_through || '').slice(0, 10);
  if (!from) return 'Latest file only';
  const range = through && through !== from
    ? `${longDate(from)} to ${longDate(through)}`
    : longDate(from);
  return office.search_scope ? `${range} (${office.search_scope})` : range;
}

/** The status page's static latest-report table. Kept separate from the
 *  JavaScript coverage table so a no-JS reader still gets the six offices and
 *  one internal link to each office page. */
// Social previews had a picture but no alt text on most static pages. Add one
// from the page title so every OG image has a description, and mirror it for
// Twitter where that image tag exists.
function injectSocialImageAlt(distDir) {
  let changed = 0;
  for (const entry of fs.readdirSync(distDir)) {
    if (!entry.endsWith('.html')) continue;
    const file = path.join(distDir, entry);
    const html = fs.readFileSync(file, 'utf8');
    if (!/property="og:image"/.test(html) || /property="og:image:alt"/.test(html)) continue;
    const title = ((html.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || 'Irish Visa Decision Tracker').trim();
    const alt = escapeHtml(title);
    let next = html.replace(/(<meta property="og:image"[^>]*>)/i, `$1\n<meta property="og:image:alt" content="${alt}">`);
    if (/name="twitter:image"/.test(next) && !/name="twitter:image:alt"/.test(next)) {
      next = next.replace(/(<meta name="twitter:image"[^>]*>)/i, `$1\n<meta name="twitter:image:alt" content="${alt}">`);
    }
    fs.writeFileSync(file, next);
    changed++;
  }
  return changed;
}

export function injectLatestReports(options = {}) {
  const assetsRoot = path.resolve(options.assetsRootDir || assetsRootDir);
  const dist = path.resolve(options.distDir || distDir);
  const pagePath = path.resolve(dist, 'status.html');
  if (!fs.existsSync(pagePath)) return;
  const freshness = loadFreshness(assetsRoot);
  if (!freshness.offices.length) return;
  const rows = freshness.offices.map((office) => {
    const decisions = Number(office.decisions) || 0;
    const approved = Number(office.approved) || 0;
    const rate = decisions ? `${((approved / decisions) * 100).toFixed(1)}%` : '—';
    const statusLabel = office.status === 'error' ? "Source unavailable" :
      office.overdue ? 'Report overdue' : (office.status_label || 'Published');
    const statusClass = office.status_tone ? ` is-${office.status_tone}` : '';
    const statusTitle = office.status === 'error'
      ? office.warning_at_build
      : office.snapshot ? 'This office publishes a live snapshot, not a dated report.'
        : office.warning_at_build;
    const reportDate = String(office.report_date || '').slice(0, 10);
    const officialThrough = String(office.official_data_through || office.report_date || '').slice(0, 10);
    const observedThrough = String(office.observed_data_through || '').slice(0, 10);
    const successAt = office.last_success_at || office.checked_at || '';
    const attemptAt = office.last_attempt_at || freshness.generated_at || successAt;
    const ageNote = [office.age_label_at_build, office.due_short_label].filter(Boolean).join(' · ');
    const observationNote = observedThrough && officialThrough && observedThrough > officialThrough
      ? `<br><span class="small-note" data-observation="tracker">Tracker observed through ${escapeHtml(longDate(observedThrough))} — not in this official file</span>`
      : '';
    const reportLabel = reportDate ? escapeHtml(longDate(reportDate)) : '';
    const missing = ' A decision published after that may not appear in a search yet.';
    let impact;
    if (office.status === 'error') {
      impact = `The ${office.name} source was unavailable at the last check.` +
        (reportLabel ? ` The latest official report is ${reportLabel}.` : '') + missing;
    } else if (office.overdue) {
      impact = `The ${office.name} report is overdue` +
        (office.due_at ? ` (expected since ${escapeHtml(longDate(office.due_at))})` : '') + '.' +
        (reportLabel ? ` The latest official report is ${reportLabel}.` : '') + missing;
    } else if (office.stale) {
      impact = `The latest ${office.name} report is ${escapeHtml(office.age_label || 'older than expected')}.` +
        (reportLabel ? ` It is dated ${reportLabel}.` : '') + missing;
    } else if (office.snapshot) {
      impact = 'Live snapshot. A search covers the latest published list.';
    } else {
      impact = 'Current. A search covers the latest official report.';
    }
    const lag = office.observation_lag;
    const lagText = lag && lag.sample_size
      ? `Median ${lag.median_days} day${lag.median_days === 1 ? '' : 's'} (range ${lag.min_days}–${lag.max_days}; ${lag.sample_size} report${lag.sample_size === 1 ? '' : 's'})`
      : 'Not enough observations yet';
    const timeCell = (value, label) => value
      ? `<td data-label="${label}">${timeHTML(value)}</td>`
      : `<td data-label="${label}">—</td>`;
    return `<tr data-freshness-slug="${office.slug}" data-freshness-view="status">` +
      `<td><a href="/${office.slug}-visa-decisions"><strong>${escapeHtml(office.name)}</strong></a> ` +
      `<button type="button" class="small-note" data-office-alerts="${office.slug}" ` +
      `aria-label="${escapeHtml(officeUpdateLabel(office.name))}" hidden>Get updates</button><br>` +
      `<span class="status-pill${statusClass}" data-freshness-status${statusTitle ? ` title="${escapeHtml(statusTitle)}"` : ''}>${escapeHtml(statusLabel)}</span></td>` +
      `<td data-label="What this means for your search"><span data-freshness-impact>${escapeHtml(impact)}</span>` +
      (ageNote ? `<br><span class="small-note" data-freshness-age>${escapeHtml(ageNote)}</span>` : '') + `</td>` +
      `<td data-label="Latest official report">${reportDate ? `<time datetime="${reportDate}">${escapeHtml(longDate(reportDate))}</time>` : '—'}${observationNote}</td>` +
      timeCell(successAt, 'Last office file check') +
      `<td data-label="Details"><details><summary>Provenance and counts</summary><dl class="status-details">` +
      `<dt>Official data through</dt><dd>${officialThrough ? escapeHtml(longDate(officialThrough)) : '—'}</dd>` +
      `<dt>Last office file check</dt><dd>${successAt ? timeHTML(successAt) : '—'}</dd>` +
      `<dt>Last attempt</dt><dd>${attemptAt ? timeHTML(attemptAt) : '—'}</dd>` +
      `<dt>Decisions in report</dt><dd>${decisions.toLocaleString('en-IE')}</dd>` +
      `<dt>Approved share</dt><dd>${rate}</dd>` +
      `<dt>Searchable in tracker</dt><dd>${escapeHtml(searchWindowText(office))}</dd>` +
      (office.capture_mode === 'saved-page'
        ? `<dt>Capture</dt><dd>Official page saved by a person; the tracker made no live request</dd>`
        : '') +
      `<dt>Observation lag</dt><dd>${escapeHtml(lagText)}</dd></dl></details></td></tr>`;
  }).join('\n            ');
  const page = fs.readFileSync(pagePath, 'utf8');
  const tablePattern = /(<tbody[^>]*data-latest-reports[^>]*>)([\s\S]*?)(<\/tbody>)/i;
  const table = page.match(tablePattern);
  // Rebuilding identical rows does not generate a new table, so keep the stamp:
  // a no-op build must leave the page byte-identical instead of dirtying it.
  const previousStamp = (page.match(/<time[^>]*id="latest-reports-generated"[^>]*datetime="([^"]+)"/i) || [])[1] || '';
  const unchanged = Boolean(table) && table[2] === rows;
  let html = table ? page.replace(tablePattern, `$1${rows}$3`) : page;
  // The table is assembled now, not when the scraper last ran. Keep the build
  // time distinct from the manifest/pipeline timestamp.
  const generatedAt = unchanged && previousStamp ? previousStamp : new Date().toISOString();
  if (generatedAt) {
    html = html.replace(
      /<time[^>]*id="latest-reports-generated"[^>]*>[\s\S]*?<\/time>/i,
      `<time id="latest-reports-generated" datetime="${escapeHtml(generatedAt)}" data-iv-time="${escapeHtml(generatedAt)}" data-iv-time-format="full">${escapeHtml(checkedStamp(generatedAt))}</time>`,
    );
  }
  fs.writeFileSync(pagePath, html);
}

/** Write the one canonical official report-date / data-through / checked line
 *  into each office page. A tracker observation, when newer, is appended as a
 *  separate labelled sentence so it is never paired with the official count. */
/** The exact history/footer blocks the build injects into the status page. */
export function statusFreshnessBlocks(freshness = loadFreshness(assetsRootDir)) {
  return { history: freshnessHistoryHTML(freshness), footer: freshnessFooterHTML(freshness) };
}

export function injectOfficeFreshness(options = {}) {
  const assetsRoot = path.resolve(options.assetsRootDir || assetsRootDir);
  const dist = path.resolve(options.distDir || distDir);
  const freshness = loadFreshness(assetsRoot);
  for (const office of freshness.offices) {
    const pagePath = path.resolve(dist, `${office.slug}-visa-decisions.html`);
    if (!fs.existsSync(pagePath)) continue;
    const statusClass = office.status_tone ? ` is-${office.status_tone}` : '';
    const summary = escapeHtml(office.summary_at_build).replace(
      `checked ${escapeHtml(office.checked_label)}`,
      office.checked_at ? `checked ${timeHTML(office.checked_at)}` : `checked ${escapeHtml(office.checked_label)}`,
    );
    const block = `<p class="office-freshness" data-freshness="${office.slug}">` +
      `<span class="freshness-chip${statusClass}">${escapeHtml(office.status_label)}</span> ` +
      `${summary}` +
      (office.observation_note ? ` <span class="office-freshness-observation">${escapeHtml(office.observation_note)}</span>` : '') +
      (office.search_from ? ` <span class="office-freshness-search">A search matches ${escapeHtml(searchWindowText(office))}.</span>` : '') +
      (office.last_attempt_at ? ` <span class="office-freshness-attempt">Last attempt ${timeHTML(office.last_attempt_at)}</span>` : '') +
      (office.warning_at_build ? ` <span class="office-freshness-warning">${escapeHtml(office.warning_at_build)}</span>` : '') +
      `</p>`;
    let html = fs.readFileSync(pagePath, 'utf8').replace(
      new RegExp(`(<p[^>]*class="office-freshness"[^>]*data-freshness="${office.slug}"[^>]*>)[\\s\\S]*?(<\\/p>)`, 'i'),
      block,
    );
    // The office page is generated by tools/office-pages.mjs, which runs on the
    // data refresh rather than every deploy. Add the publication-subscription
    // link here so it appears even between those regenerations.
    const alertsLabel = escapeHtml(`Get ${office.name} publication updates on Telegram`);
    const alertsLink = `<button type="button" class="btn secondary" data-office-alerts="${office.slug}" aria-label="${alertsLabel}" hidden>` +
      `Get ${escapeHtml(office.name)} publication updates</button>`;
    const alertsButton = new RegExp(`(<button[^>]*data-office-alerts="${office.slug}"[^>]*)(>)`, 'i');
    html = html.replace(alertsButton, (match, open, close) =>
      `${open.replace(/\saria-label="[^"]*"/i, '')} aria-label="${alertsLabel}"${close}`);
    html = html.replace(/(<p class="office-actions">)([\s\S]*?)(<\/p>)/i, (match, open, inner, close) =>
      inner.includes('data-office-alerts') ? match : `${open}${inner}${alertsLink}${close}`);
    fs.writeFileSync(pagePath, html);
  }
  const statusPath = path.resolve(dist, 'status.html');
  if (fs.existsSync(statusPath)) {
    let html = fs.readFileSync(statusPath, 'utf8');
    const history = freshnessHistoryHTML(freshness);
    const footer = freshnessFooterHTML(freshness);
    html = html.replace(
      /(<!-- freshness-history:start -->)[\s\S]*?(<!-- freshness-history:end -->)/i,
      `$1${history}$2`,
    );
    html = html.replace(
      /(<!-- freshness-footer:start -->)[\s\S]*?(<!-- freshness-footer:end -->)/i,
      `$1${footer}$2`,
    );
    fs.writeFileSync(statusPath, html);
    // Keep the committed source page current as well. Tests read the source
    // tree locally; before this the root status.html kept an old build's
    // timestamps and the freshness test failed with a stale-page mismatch.
    const sourceStatus = path.resolve(assetsRoot, 'status.html');
    if (sourceStatus !== statusPath && fs.existsSync(sourceStatus)) {
      let source = fs.readFileSync(sourceStatus, 'utf8');
      source = source.replace(
        /(<!-- freshness-history:start -->)[\s\S]*?(<!-- freshness-history:end -->)/i,
        `$1${history}$2`,
      );
      source = source.replace(
        /(<!-- freshness-footer:start -->)[\s\S]*?(<!-- freshness-footer:end -->)/i,
        `$1${footer}$2`,
      );
      fs.writeFileSync(sourceStatus, source);
    }
    // Render from the data-anchored snapshot, not today's clock: status.html
    // is committed, so a build that ages a stream by itself would dirty it.
    // Both helpers read the data directory, not the repository root: pointed at
    // the root they find no rows, every stream loses its verified read, and the
    // page shows Stamp 1G as "No successful check" while the monitor passes on
    // the same data.
    const streamData = path.join(assetsRoot, 'data');
    injectStreamsSection(dist, loadStreamFreshness(streamData, reliabilityAsOf(streamData)));
  }
  console.log('Office pages: injected canonical freshness lines.');
}

function writeContentDatesModule() {
  const source = path.resolve(assetsRootDir, 'data', 'content-dates.json');
  const target = path.resolve(rootDir, 'functions', '_content-dates.js');
  if (!fs.existsSync(source)) return;
  let payload;
  try {
    payload = JSON.parse(fs.readFileSync(source, 'utf8'));
  } catch {
    console.warn('Warning: content-dates.json is not valid JSON; keeping the agent-doc dates');
    return;
  }
  const labels = {};
  for (const [route, date] of Object.entries(payload.pages || {})) {
    const label = longDate(date);
    if (label) labels[route] = label;
  }
  const body = '// Generated by tools/deploy-pages.mjs from data/content-dates.json.\n' +
    '// Do not edit by hand; edit the JSON and rebuild.\n' +
    `export const CONTENT_DATES = ${JSON.stringify(labels, null, 2)};\n`;
  writeFileIfChanged(target, body);
}

export function injectDailyToday(options = {}) {
  const assetsRoot = path.resolve(options.assetsRootDir || assetsRootDir);
  const dist = path.resolve(options.distDir || distDir);
  const decisionsPath = path.resolve(assetsRoot, 'data', 'visa_decisions.json');
  const pagePath = path.resolve(dist, 'daily-summaries.html');
  if (!fs.existsSync(decisionsPath) || !fs.existsSync(pagePath)) return;
  let rows;
  try {
    rows = JSON.parse(fs.readFileSync(decisionsPath, 'utf8'));
  } catch {
    return;
  }
  if (!Array.isArray(rows) || !rows.length) return;
  // Notice rows such as "NO_FILE_2026-11-21" are closures, not tracker
  // observations. Counting one as the latest observed day made the page claim
  // rows on a day the embassy was closed.
  const decisionRows = rows.filter((row) => Array.isArray(row) &&
    /^(approved|refused)$/i.test(String(row[2] || '').trim()));
  const byDate = summarizeDecisions(decisionRows);
  if (!byDate.size) return;
  // The latest published New Delhi day is the official report date, not the
  // newest tracker row: the 20 Nov rows are a partial day that is not in the
  // 19 Nov file, and calling them "latest published" contradicted every other
  // surface on the site.
  const freshness = loadFreshness(assetsRoot);
  const newDelhi = freshness.bySlug['new-delhi'];
  const cutoff = String(newDelhi?.report_date || '').slice(0, 10);
  const eligibleDates = [...byDate.keys()].filter((date) => !cutoff || date <= cutoff).sort();
  const latest = eligibleDates[eligibleDates.length - 1];
  if (!latest) return;
  const allDates = [...byDate.keys()].sort();
  const observed = allDates[allDates.length - 1] || latest;
  const official = cutoff || latest;
  const observedCopy = observed > official
    ? `${longDate(observed)} (partial observation; not in the official file)`
    : longDate(observed);
  const checkedAt = String(newDelhi?.last_success_at || freshness.generated_at || '');
  const checkedLabel = newDelhi?.last_success_label || checkedStamp(checkedAt) || longDate(checkedAt);
  let html = fs.readFileSync(pagePath, 'utf8');
  html = html.replace(
    /(<time[^>]*id="visa-as-of"[^>]*datetime=")[^"]*(">)[\s\S]*?(<\/time>)/i,
    `$1${official}$2${longDate(official)}$3`,
  );
  html = html.replace(
    /(<span[^>]*id="visa-observed"[^>]*>)[\s\S]*?(<\/span>)/i,
    `$1${observedCopy}$2`,
  );
  if (checkedAt) {
    html = html.replace(
      /(<time[^>]*id="visa-checked"[^>]*datetime=")[^"]*(">)[\s\S]*?(<\/time>)/i,
      `$1${checkedAt}$2${checkedLabel}$3`,
    );
  }
  html = html.replace(
    /(<span[^>]*id="visa-status"[^>]*>)[\s\S]*?(<\/span>)/i,
    `$1${escapeHtml(newDelhi?.status_label || 'OK')}$2`,
  );
  fs.writeFileSync(pagePath, html);
  console.log(`Daily summary: official file ${official}; latest observation ${observed}.`);
}

function latestDataDate(assetsRoot, fileName, key = 'run_date') {
  const file = path.resolve(assetsRoot, 'data', fileName);
  if (!fs.existsSync(file)) return '';
  try {
    const payload = JSON.parse(fs.readFileSync(file, 'utf8'));
    const rows = Array.isArray(payload) ? payload : payload.rows || payload.data || [];
    return rows
      .map((row) => String((row && row[key]) || '').slice(0, 10))
      .filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date))
      .sort()
      .pop() || '';
  } catch {
    return '';
  }
}

function setDatasetDateModified(html, id, date) {
  if (!date) return html;
  const pattern = new RegExp(`("@id":\\s*"[^"]*#${id}"[\\s\\S]*?"dateModified":\\s*")[^"]*(")`);
  return html.replace(pattern, `$1${date}$2`);
}

/** Keep the homepage's three Dataset dateModified values tied to their own
 *  data files instead of a hand-written date that drifts behind the build. */
export function injectHomepageDates(options = {}) {
  const assetsRoot = path.resolve(options.assetsRootDir || assetsRootDir);
  const dist = path.resolve(options.distDir || distDir);
  const pagePath = path.resolve(dist, 'index.html');
  if (!fs.existsSync(pagePath)) return;
  const freshness = loadFreshness(assetsRoot);
  const visaDate = String(
    freshness.bySlug['new-delhi']?.last_success_at || freshness.as_of || '',
  ).slice(0, 10);
  const stampDate = latestDataDate(assetsRoot, 'stamp_1g.json');
  const permitDate = latestDataDate(assetsRoot, 'work_permits.json');
  let html = fs.readFileSync(pagePath, 'utf8');
  html = setDatasetDateModified(html, 'dataset-visa-decisions', visaDate);
  html = setDatasetDateModified(html, 'dataset-stamp-1g', stampDate);
  html = setDatasetDateModified(html, 'dataset-work-permits', permitDate);
  fs.writeFileSync(pagePath, html);
}

function localDistPath(href) {
  if (!href || /^(?:[a-z]+:)?\/\//i.test(href) || href.startsWith('data:')) return null;
  const pathname = decodeURIComponent(href.split(/[?#]/)[0]).replace(/^\/+/, '');
  return path.resolve(distDir, pathname);
}

async function main() {
  console.log('Building for Cloudflare Pages...');

  // One canonical per-office freshness record, written before data/ is copied
  // so the SPA and the static pages read exactly the same dates and counts.
  writeFreshness(assetsRootDir);
  // The agent-facing Markdown is served from functions/, not copied into the
  // static tree, so keep its editorial dates generated from the same JSON the
  // HTML sitemap uses.
  writeContentDatesModule();
  const preview = buildSearchPreview({
    dataDir: path.resolve(assetsRootDir, 'data'),
    outFile: path.resolve(assetsRootDir, 'data', 'search_preview.json'),
  });
  console.log(`Search preview: ${preview.rows} rows (${(preview.bytes / 1024).toFixed(1)} KiB)`);
  // History and Saved download every published row. The compact build of the
  // same rows is what the tracker fetches; see tools/build-visa-compact.mjs.
  const compact = buildVisaCompact({
    dataDir: path.resolve(assetsRootDir, 'data'),
    outFile: path.resolve(assetsRootDir, 'data', 'visa_compact.json'),
  });
  console.log(`Compact history: ${compact.rows} rows (${(compact.bytes / 1024).toFixed(0)} KiB)` +
    (compact.unchanged ? ', unchanged' : ''));
  
  // Clean and create .pages-dist directory
  if (fs.existsSync(distDir)) {
    fs.rmSync(distDir, { recursive: true, force: true });
  }
  fs.mkdirSync(distDir, { recursive: true });
  
  // Copy individual files
  let copied = 0;
  for (const file of assetsToCopy) {
    const src = path.resolve(assetsRootDir, file);
    const dest = path.resolve(distDir, file);
    if (fs.existsSync(src)) {
      await copyFile(src, dest);
      copied++;
    } else {
      console.warn(`Warning: File not found: ${file}`);
    }
  }
  
  // Record exactly which commit this tree represents. The post-deploy
  // verifier waits for this marker before comparing the live assets.
  fs.writeFileSync(
    path.resolve(distDir, 'build-info.json'),
    JSON.stringify({ commit: buildCommit(), built_at: new Date().toISOString() }, null, 2) + '\n'
  );

  // Cloudflare reserves /404.html and redirects it to /404. Keep that file
  // for Pages' own fallback, and publish an internal copy the Worker can
  // fetch without triggering the reserved-path redirect.
  if (await copyFile(path.resolve(assetsRootDir, '404.html'), path.resolve(distDir, '404-internal.html'))) {
    copied++;
  }

  // Copy directories
  for (const dir of dirsToCopy) {
    const src = path.resolve(assetsRootDir, dir);
    const dest = path.resolve(distDir, dir);
    if (fs.existsSync(src)) {
      await copyDir(src, dest);
    } else {
      console.warn(`Warning: Directory not found: ${dir}`);
    }
  }

  // styles/coverage.css and data/search-coverage.json only belong to the
  // search-coverage ops artifact, which is uploaded to the monitoring run
  // rather than served to visitors.
  for (const file of ['styles/coverage.css', 'data/search-coverage.json']) {
    fs.rmSync(path.resolve(distDir, file), { force: true });
  }

  injectLiveSummary();
  injectOfficePages();
  injectOfficeFreshness();
  const statusQuality = injectStatusQuality({ assetsRootDir, distDir });
  console.log(`Status quality blocks: ${statusQuality.written ? 'injected' : `skipped (${statusQuality.reason})`}.`);
  injectLatestReports();
  // The committed source status page feeds local tests and diffs; keep its
  // injected report rows on the same data as the deployed copy.
  injectLatestReports({ distDir: assetsRootDir });
  injectDailyToday();
  const dailyRecent = injectDailyRecent({ assetsRootDir, distDir });
  console.log(`Daily recent table: ${dailyRecent.written ? `${dailyRecent.days} day(s)` : dailyRecent.reason}.`);
  injectNewestPublicationLine();
  injectHomepageSeo();
  const staticFreshness = injectStaticFreshness();
  console.log(`Static freshness banner: ${staticFreshness.written
    ? (staticFreshness.offices.length ? `${staticFreshness.offices.join(', ')} in the first paint` : 'no office behind schedule')
    : `skipped (${staticFreshness.reason})`}.`);
  bundleIndexAssets();
  injectHomepageDates();
  
  const fallback = buildSearchFallback({
    dataDir: path.resolve(assetsRootDir, 'data'),
    manifestPath: path.resolve(assetsRootDir, 'data', 'data_manifest.json'),
    outFile: path.resolve(distDir, 'data', 'search_fallback.json')
  });
  console.log(`Search fallback: ${fallback.rows} rows (${(fallback.bytes / 1024 / 1024).toFixed(2)} MiB)`);

  const insights = buildInsightPages({ assetsRootDir, distDir });
  console.log(`Insight pages: ${insights.pages.length} pages, ${insights.reportPages} report permalinks, ${insights.badges} badges` +
    (insights.sitemapAdded ? `, ${insights.sitemapAdded} sitemap entries` : '') + '.');

  const growth = buildGrowthPages({ assetsRootDir, distDir });
  console.log(`Growth pages: ${growth.pages.length} pages, ${growth.datePages} date pages, ${growth.archives} eligible date(s)` +
    (growth.sitemapAdded ? `, ${growth.sitemapAdded} sitemap entries` : '') + '.');

  // Run after the report permalinks exist so a row never points at a page this
  // build did not emit.
  injectHomeLatestReports();
  injectHomeOfficeCards();

  const monthly = await buildMonthlyPages({ assetsRootDir, distDir });
  console.log(`Monthly report: ${monthly.pages} pages, latest ${monthly.latestMonth}, ${monthly.months.length} archived month(s).`);

  // Fold the retired duplicate pages into their surviving surface and remove
  // them from the deployed tree and sitemap.
  const consolidated = mergePages(distDir, {
    fragments: { ...insights.fragments, ...growth.fragments },
  });
  console.log(`Page consolidation: ${consolidated.merged} section(s) merged, ` +
    `${consolidated.removed} stale retired file(s) removed, ${consolidated.sitemapRemoved} sitemap URL(s) pruned.`);

  const citations = injectTableCitations({ distDir });
  console.log(`Table citations: ${citations.tables} table(s) in ${citations.files} file(s).`);

  const feedLinks = injectFeedLinks(distDir);
  console.log(`Feed links: ${feedLinks.changed} page(s) gained RSS/JSON discovery.`);

  // The shared cover used to be inserted by site-chrome.js after paint, so
  // every later element moved. Build the same wrapper into the HTML instead.
  const covers = wrapPageCoversInDir(distDir);
  console.log(`Page covers: ${covers.wrapped} of ${covers.pages} HTML page(s) wrapped at build time.`);

  const cards = await buildSocialCards({
    assetsRootDir,
    outDir: path.resolve(distDir, 'assets', 'social'),
  });
  console.log(`Social cards: ${cards.count} PNG(s)` +
    (cards.skipped ? `, ${cards.skipped} skipped (canvas not installed)` : '') + '.');

  const surfaceOg = injectSurfaceOg({ distDir });
  console.log(`Surface OG images: ${surfaceOg.changed}/${surfaceOg.surfaces} page(s) updated.`);

  // Fill the analysis page after the shell is in the tree and before the
  // sitemap is updated, so its URL survives the lastmod prune.
  const decisionsByOffice = buildDecisionsByOffice({ assetsRootDir, distDir });
  console.log(`Decisions by office: ${decisionsByOffice.offices} office(s), ${decisionsByOffice.groups} month group(s), ` +
    `${decisionsByOffice.hidden} hidden, ${decisionsByOffice.decided.toLocaleString('en-IE')} decided case(s).`);

  const lastmod = updateSitemap(
    path.resolve(distDir, 'sitemap.xml'),
    buildLastmodMap(assetsRootDir),
    distDir,
  );
  console.log(formatLastmodResult(lastmod));

  const htmlIndex = buildHtmlIndex({ distDir });
  console.log(`HTML index: ${htmlIndex.listed} page(s)${htmlIndex.reason ? ` (${htmlIndex.reason})` : ''}.`);

  const sitemapIndex = splitSitemap(distDir, { siteOrigin: SITE_ORIGIN });
  console.log(`Sitemap index: ${sitemapIndex.total} URL(s) — `
    + `${Object.entries(sitemapIndex.counts).map(([family, count]) => `${family} ${count}`).join(', ')}.`);

  // Technical SEO: self-referencing hreflang annotations
  injectHreflang({ distDir });
  console.log('Hreflang tags injected.');

  // Technical SEO: paginate daily summaries
  paginateDailySummaries({ distDir });
  console.log('Daily summaries paginated.');

  rewriteSiteOrigin();
/**
 * Inject hreflang annotations for the built pages.
 *
 * The site publishes one English document per route, so hreflang has nothing to
 * disambiguate: the only truthful annotation is the page referencing itself.
 * The previous map named a country code per office route (en-IN, en-PK, ...) and
 * pointed every other page's `x-default` at `/`. Both are invalid clusters - a
 * country code on a single-language page is not a variant, and an `x-default`
 * that names another URL tells a crawler this page is a duplicate of that URL.
 * Bing follows hreflang strictly and drops annotated URLs that have no return
 * link, so keep every annotation self-referencing.
 */
function injectHreflang({ distDir }) {
  const pages = [
    'index.html',
    'new-delhi-visa-decisions.html',
    'beijing-visa-decisions.html',
    'abu-dhabi-visa-decisions.html',
    'abuja-visa-decisions.html',
    'ankara-visa-decisions.html',
    'dublin-visa-decisions.html',
    'refusal-reasons.html',
    'refusal-reasons-new-delhi.html',
    'refusal-reasons-beijing.html',
    'refusal-reasons-abu-dhabi.html',
    'refusal-reasons-abuja.html',
    'refusal-reasons-ankara.html',
    'refusal-reasons-dublin.html',
    'wait-times.html',
    'seasonal.html',
  ];
  for (const page of pages) {
    const pagePath = path.resolve(distDir, page);
    if (!fs.existsSync(pagePath)) continue;
    let html = fs.readFileSync(pagePath, 'utf8');
    if (html.includes('hreflang')) continue;
    const route = '/' + page.replace(/\.html$/, '').replace('index', '');
    const href = `${SITE_ORIGIN}${route}`;
    const hreflangTags = [
      `<link rel="alternate" hreflang="en" href="${href}">`,
      `<link rel="alternate" hreflang="x-default" href="${href}">`,
    ];
    const hreflangBlock = hreflangTags.join('\n  ');
    // Insert after <meta name="viewport"> or before </head>
    if (html.includes('<meta name="viewport"')) {
      html = html.replace(/(<meta name="viewport"[^>]*>)/i, '$1\n  ' + hreflangBlock);
    } else {
      html = html.replace(/<\/head>/i, `  ${hreflangBlock}\n</head>`);
    }
    fs.writeFileSync(pagePath, html);
  }
}

/**
 * Put the shared content-derived stamp into every served page.
 *
 * The source tree still carries a stamp for local readers, but it is not the
 * authority: a data run rewrites generated pages and the state file, not the
 * hand-maintained source pages. Injecting the stamp into .pages-dist after all
 * page generators have run makes the served copies use the same state on every
 * deploy, and a run with unchanged report content keeps the exact old date.
 */
function injectSharedStamp(options = {}) {
  const dist = path.resolve(options.distDir || distDir);
  const assetsRoot = path.resolve(options.assetsRootDir || assetsRootDir);
  const stamp = stampInfo(assetsRoot);
  const date = sitebarDateMarkup(stamp);
  const card = stampMarkup(stamp);
  let pages = 0;
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile() && entry.name.endsWith('.html')) {
        const html = fs.readFileSync(full, 'utf8');
        const next = html
          .replace(/<p class="sitebar-date"[\s\S]*?<\/p>/i, date)
          .replace(/<p class="iv-stamp"[^>]*>[\s\S]*?<\/p>/i, card);
        if (next !== html) {
          fs.writeFileSync(full, next);
          pages += 1;
        }
      }
    }
  };
  walk(dist);
  return { pages, report: stamp.report, checked: stamp.checked };
}

/** Paginate daily summaries into monthly pages with rel=next/prev. */
function paginateDailySummaries({ distDir }) {
  const pagePath = path.resolve(distDir, 'daily-summaries.html');
  if (!fs.existsSync(pagePath)) return;
  const html = fs.readFileSync(pagePath, 'utf8');
  // Extract all date rows from the page
  const dateRowRegex = /<tr[^>]*data-date="([^"]+)"[^>]*>[\s\S]*?<\/tr>/g;
  const rows = [];
  let match;
  while ((match = dateRowRegex.exec(html)) !== null) {
    rows.push({ date: match[1], html: match[0] });
  }
  if (rows.length <= 50) return; // No pagination needed
  // Group by month
  const byMonth = {};
  for (const row of rows) {
    const month = row.date.slice(0, 7); // YYYY-MM
    if (!byMonth[month]) byMonth[month] = [];
    byMonth[month].push(row);
  }
  const months = Object.keys(byMonth).sort().reverse(); // Newest first
  // For now, just add rel=next/prev to the existing page pointing to month pages
  // The month pages would be generated by a separate process; here we just add the links
  let paginatedHtml = html;
  const firstMonth = months[0];
  const lastMonth = months[months.length - 1];
  const prevLink = `<link rel="prev" href="/daily-summaries/${lastMonth}">`;
  const nextLink = `<link rel="next" href="/daily-summaries/${firstMonth}">`;
  if (!paginatedHtml.includes('rel="prev"') && !paginatedHtml.includes('rel="next"')) {
    paginatedHtml = paginatedHtml.replace(/<\/head>/i, `  ${prevLink}\n  ${nextLink}\n</head>`);
    fs.writeFileSync(pagePath, paginatedHtml);
  }
}

  const sharedStamp = injectSharedStamp({ assetsRootDir, distDir });
  console.log(`Shared stamp: ${sharedStamp.pages} served page(s), ${sharedStamp.report || 'no report date'} / checked ${sharedStamp.checked || 'not yet checked'}.`);

  const safeAreaPages = enableSafeAreaViewport();
  console.log(`Safe-area viewport: ${safeAreaPages} HTML page(s) updated.`);
  const socialAlt = injectSocialImageAlt(distDir);
  console.log(`Social image alt: ${socialAlt} page(s) gained an og:image:alt.`);
  const asyncImages = addAsyncImageDecoding();
  console.log(`Async image decoding: ${asyncImages} page(s) updated.`);
  // Run after every page template has been emitted (insight, growth, monthly
  // and report pages are written later than the source tree) so they all get
  // the same single shared script instead of four.
  bundleContentPageScripts();
  minifySharedStylesheets();
  const assetVersion = versionAssets(distDir);
  console.log(`Asset version: ${assetVersion.version} (${assetVersion.htmlFiles} HTML, ${assetVersion.cssFiles} CSS files).`);

  const recentDecisions = writeOfficeRecentDecisions();
  console.log(`Office recent rows: ${recentDecisions.offices} office(s), ${(recentDecisions.bytes / 1024).toFixed(1)} KiB.`);
  const officeStyles = inlineOfficePageStyles();
  if (officeStyles) {
    console.log(`Office first-paint styles: ${officeStyles.pages} page(s), ${(officeStyles.criticalBytes / 1024).toFixed(1)} KiB inline; ${(officeStyles.deferredBytes / 1024).toFixed(1)} KiB deferred to /styles/${officeStyles.deferred}.`);
  }
  const contentStyles = inlineContentPageStyles();
  console.log(`Inlined styles + font preload: ${contentStyles.pages} content page(s).`);
  const indexStyles = inlineIndexStyles();
  if (indexStyles) {
    console.log(`Inlined homepage styles: ${(indexStyles.bytes / 1024).toFixed(1)} KiB of first-paint rules; ${(indexStyles.deferredBytes / 1024).toFixed(1)} KiB deferred to /styles/${indexStyles.deferred} after load.`);
  }
  const inlineHashes = writeInlineStyleHashes([
    contentStyles.hash,
    ...(officeStyles ? [officeStyles.hash] : []),
    ...(indexStyles ? indexStyles.hashes : []),
  ]);
  const headersPolicy = allowInlineStylesInHeaders(inlineHashes);
  console.log(`CSP inline style hashes: ${inlineHashes.length}${headersPolicy ? ' (also in _headers)' : ''}.`);
  // The hashes above come from the text this run inlined. Anything already
  // carrying a <style> from an earlier build would keep that older text and be
  // refused by the browser, so fail here rather than ship an unstyled page.
  const blockedInline = findBlockedInlineStyles(distDir, styleHashesInHeaders(fs.readFileSync(path.resolve(distDir, '_headers'), 'utf8')));
  if (blockedInline.length) {
    throw new Error(
      'Inline styles the CSP does not allow (the page would render unstyled):\n' +
      blockedInline.map((page) => `  ${page.file} -> ${page.missing.join(', ')}`).join('\n') +
      '\nRemove the stale <style> block or rebuild from a clean tree.'
    );
  }

  const discovery = auditDiscovery({ assetsRootDir, distDir });
  console.log(`Discovery audit: ${discovery.checked} sitemap URLs, ${discovery.reportPermalinks} report permalinks, ${discovery.datePages} date pages` +
    (discovery.failures.length ? `, ${discovery.failures.length} failure(s)` : '') + '.');
  if (discovery.failures.length) {
    throw new Error(`Discovery audit failed:\n${discovery.failures.join('\n')}`);
  }

  console.log(`Build complete! Copied ${copied} files to ${outDir}`);
  console.log(`Output directory: ${distDir}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(err => {
    console.error('Build failed:', err);
    process.exit(1);
  });
}