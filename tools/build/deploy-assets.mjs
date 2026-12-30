import fs from 'fs';
import path from 'path';
import { createHash } from 'node:crypto';
import { execSync } from 'child_process';
import { decisionRowsFromFile } from '../../shared/office-decisions.js';
import { writeFileIfChanged } from './write-json.mjs';
import { splitCssForFirstPaint, splitHomeCssForFirstPaint } from './css-split.mjs';
import { withInlineStyleHashes } from './csp-headers.mjs';
import { cspModuleSource } from './csp-inline-styles.mjs';
import { transformSync } from 'esbuild';
import { SITE_ORIGIN, DEFAULT_SITE_ORIGIN } from './site-config.mjs';
import { OFFICE_SLUGS } from '../../shared/offices.js';
import { rootDir, assetsRootDir, distDir } from './deploy-config.mjs';

export async function copyFile(src, dest) {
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

export async function copyDir(src, dest) {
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


/** Rewrite every generated public URL when a custom origin is configured. */
export function rewriteSiteOrigin() {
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

export function enableSafeAreaViewport() {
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
export function addAsyncImageDecoding() {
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

export function buildCommit() {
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
export function minifyAsset(source, loader) {
  return transformSync(source, {
    loader,
    minify: true,
    legalComments: 'none',
    target: loader === 'css' ? ['chrome100'] : ['es2019'],
  }).code;
}

export function bundleIndexAssets() {
  // The landing page and the static /visa entry share one stylesheet and one
  // script bundle. /visa ships the tracker shell so its LCP is the served
  // document; the bundle work is identical, so process both here.
  const pages = ['index.html', 'visa.html'];
  let wroteCss = false;
  let wroteJs = false;
  let cssCount = 0;
  let scriptCount = 0;
  const lazyGroups = new Map();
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
      const lazyMatch = tag.match(/\bdata-lazy="([a-z0-9-]+)"/i);
      if (lazyMatch) {
        const group = lazyMatch[1];
        const entry = lazyGroups.get(group) || { files: [], pages: new Set() };
        entry.files.push(file);
        entry.pages.add(name);
        lazyGroups.set(group, entry);
        return '';
      }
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
    const lazyTags = [...lazyGroups.entries()]
      .filter(([, entry]) => entry.pages.has(name))
      .map(([group]) => `<script src="/scripts/index-lazy-${group}.js" type="text/plain" data-bundle-lazy="${group}"></script>`);
    if (lazyTags.length) {
      html = html.replace(/<\/body>/i, `${lazyTags.join('\n')}\n</body>`);
    }
    fs.writeFileSync(pagePath, html);
  }
  for (const [group, entry] of lazyGroups) {
    fs.writeFileSync(
      path.resolve(distDir, 'scripts', `index-lazy-${group}.js`),
      minifyAsset(entry.files.map((file) => fs.readFileSync(file, 'utf8')).join('\n;\n'), 'js')
    );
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
// inlines and writes functions/_lib/http/_csp-inline-style.js; the router adds that one
// source to style-src-elem. Each page's inline text gets its own hash: the
// homepage inlines only its first screen, while visa.html inlines its whole
// shell, so the two blocks are no longer identical.
export const INLINE_STYLE_PAGES = [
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
  /^(check|data|status|reports)\.html$/,
  /^(about|contact|privacy|terms)\.html$/,
];

export const INLINE_STYLE_MODULE = path.resolve(rootDir, 'functions', '_lib/http/_csp-inline-style.js');

// Scripts that every content page repeats verbatim. They are independent
// IIFEs, so one shared, immutably cached bundle can replace four requests on
// each page without changing execution order or per-page behaviour.
export const CONTENT_BUNDLE_SCRIPTS = [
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
export function bundleContentPageScripts() {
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

export const DESIGN_TOKENS_FILE = 'styles/design-tokens.css';

// Every page imports the reusable token sheet before its own styles. Index/visa
// bundle it with their other stylesheets; content pages inline it with the
// shared sheets; office pages keep this one external link before their inline
// first-paint CSS so their 70 KiB inline budget is unchanged.
export function injectDesignTokenStylesheet() {
  const tag = `<link rel="stylesheet" href="/${DESIGN_TOKENS_FILE}">`;
  let pages = 0;
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      if (!entry.name.endsWith('.html')) continue;
      const html = fs.readFileSync(full, 'utf8');
      if (!/<\/head>/i.test(html)) continue;
      if (html.includes(`href="/${DESIGN_TOKENS_FILE}"`) || html.includes('href="/styles/index-bundle.css')) continue;
      const linkRe = /<link\b[^>]*\brel="stylesheet"[^>]*>/i;
      const next = linkRe.test(html)
        ? html.replace(linkRe, (match) => `${tag}\n    ${match}`)
        : html.replace(/<\/head>/i, `  ${tag}\n</head>`);
      if (next !== html) {
        fs.writeFileSync(full, next);
        pages += 1;
      }
    }
  };
  walk(distDir);
  return pages;
}

// The shared sheets are served raw and also inlined into content pages. Minify
// the built copies once, before versioning and inlining, so both the external
// file and the inline text lose the comments and whitespace. Source files stay
// readable for review; the CSS checker and token registry still read those.
export function minifySharedStylesheets() {
  for (const rel of [DESIGN_TOKENS_FILE, 'pages.css', 'site-chrome.css', 'styles/blueprint.css']) {
    const file = path.resolve(distDir, rel);
    if (!fs.existsSync(file)) continue;
    const css = fs.readFileSync(file, 'utf8');
    const minified = minifyAsset(css, 'css');
    if (minified.length < css.length) fs.writeFileSync(file, minified);
  }
}

// Inlined CSS must not carry the global ?v=<asset hash> query added by
// versionAssets(): that hash covers every static asset, including social card
// PNGs, so one card byte would otherwise change the inline text and require a
// new CSP hash. The CSP hash covers only the CSS.
export function stripAssetVersion(css) {
  return String(css).replace(/\?v=[a-f0-9]{6,}/g, '');
}

export function inlineStyleHash(css) {
  return 'sha256-' + createHash('sha256').update(css, 'utf8').digest('base64');
}

/** The homepage and the content pages inline different stylesheet text, so the
 *  CSP has to allow both hashes; the router adds each one as a quoted source. */
export function writeInlineStyleHashes(hashes) {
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
export function allowInlineStylesInHeaders(list) {
  const file = path.resolve(distDir, '_headers');
  if (!fs.existsSync(file)) return false;
  const current = fs.readFileSync(file, 'utf8');
  const next = withInlineStyleHashes(current, list);
  if (next === current) return false;
  fs.writeFileSync(file, next);
  return true;
}

export const OFFICE_PAGE_PATTERN = /^[a-z0-9-]+-visa-decisions\.html$/;
export const OFFICE_RECENT_SLUGS = OFFICE_SLUGS;

/** The newest 100 rows per office, for the Dublin stored list to show after
 *  first paint. The full office data file stays the source for "Load all". */
export function readRecentDecisionRows(assetsRoot, slug) {
  const file = path.resolve(assetsRoot, 'data', slug === 'new-delhi' ? 'visa_decisions.json' : `embassy-${slug}.json`);
  if (!fs.existsSync(file)) return { total: 0, rows: [] };
  const rows = [];
  for (const row of decisionRowsFromFile(file)) {
    const date = row[0].slice(0, 10);
    const number = row[1];
    const decision = row[2];
    if (!number || !decision) continue;
    rows.push([date, number, decision]);
  }
  rows.sort((a, b) => b[0].localeCompare(a[0]) || b[1].localeCompare(a[1]));
  return { total: rows.length, rows: rows.slice(0, 100) };
}

export function writeOfficeRecentDecisions() {
  const offices = {};
  for (const slug of OFFICE_RECENT_SLUGS) offices[slug] = readRecentDecisionRows(assetsRootDir, slug);
  const text = `${JSON.stringify({ offices }, null, 2)}\n`;
  writeFileIfChanged(path.resolve(assetsRootDir, 'data', 'office-recent-decisions.json'), text);
  const distData = path.resolve(distDir, 'data');
  fs.mkdirSync(distData, { recursive: true });
  writeFileIfChanged(path.resolve(distData, 'office-recent-decisions.json'), text);
  return { bytes: Buffer.byteLength(text), offices: OFFICE_RECENT_SLUGS.length };
}

export function officeFirstPaintDoc(html) {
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
export function inlineOfficePageStyles() {
  // Design tokens are inlined with the office first-paint rules so the first
  // screen does not wait for one more render-blocking stylesheet request.
  const officeSheets = [DESIGN_TOKENS_FILE, 'pages.css', 'site-chrome.css', 'styles/blueprint.css'];
  const sheets = new Map();
  for (const name of officeSheets) {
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

  const css = minifyAsset(officeSheets
    .map((name) => sheets.get(name))
    .filter(Boolean)
    .join('\n')
    .replace(/\r\n?/g, '\n')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\n[ \t]+/g, '\n'), 'css');
  if (/<\/style/i.test(css)) {
    throw new Error('office stylesheet contains a closing </style> sequence and cannot be inlined');
  }
  const split = splitCssForFirstPaint(stripAssetVersion(css), docs);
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
  const replacement = [
    displayUrl ? `<link rel="preload" href="${displayUrl}" as="font" type="font/woff2" crossorigin>` : '',
    monoUrl ? `<link rel="preload" href="${monoUrl}" as="font" type="font/woff2" crossorigin>` : '',
    bodyUrl ? `<link rel="preload" href="${bodyUrl}" as="font" type="font/woff2" crossorigin>` : '',
    `<style>${split.critical}</style>`,
    `<noscript><link rel="stylesheet" href="/styles/${deferredName}"></noscript>`,
  ].filter(Boolean).join('\n');

  let inlined = 0;
  for (const page of pages) {
    const links = [...page.html.matchAll(/<link\b[^>]*>/gi)]
      .map((match) => match[0])
      .filter((tag) => /\brel="stylesheet"/i.test(tag) && /\bhref="\/(?:styles\/design-tokens\.css|pages\.css|site-chrome\.css|styles\/blueprint\.css)/i.test(tag));
    if (!links.length) continue;
    let inserted = false;
    const next = page.html.replace(/<link\b[^>]*>/gi, (tag) => {
      if (!/\brel="stylesheet"/i.test(tag) || !/\bhref="\/(?:styles\/design-tokens\.css|pages\.css|site-chrome\.css|styles\/blueprint\.css)/i.test(tag)) return tag;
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

export function inlineContentPageStyles() {
  // Keep one canonical inline bundle for every content page. The small
  // /check form sheet travels in that bundle too, so /check no longer waits
  // for a render-blocking stylesheet after the shared rules have parsed.
  const contentSheets = [DESIGN_TOKENS_FILE, 'pages.css', 'site-chrome.css', 'styles/blueprint.css', 'styles/bulk.css'];
  const sheets = new Map();
  for (const name of contentSheets) {
    const file = path.resolve(distDir, name);
    if (fs.existsSync(file)) sheets.set(name, fs.readFileSync(file, 'utf8'));
  }
  if (!sheets.size) return 0;

  const sheetFor = (tag) => {
    const href = (tag.match(/\bhref="([^"]+)"/i) || [])[1] || '';
    return sheets.get(href.split('?')[0].replace(/^\//, '')) || null;
  };
  const canonicalCss = stripAssetVersion(minifyAsset(contentSheets
    .map((name) => sheets.get(name))
    .filter(Boolean)
    .join('\n')
    .replace(/\r\n?/g, '\n')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\n[ \t]+/g, '\n'), 'css'));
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
  const reportsDir = path.resolve(distDir, 'reports');
  if (fs.existsSync(reportsDir)) {
    for (const entry of fs.readdirSync(reportsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const officeDir = path.resolve(reportsDir, entry.name);
      for (const name of fs.readdirSync(officeDir)) {
        if (/^[0-9-]+\.html$/.test(name)) targets.push(path.resolve(officeDir, name));
      }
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
    const css = canonicalCss;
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
      return replacement;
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
export function inlineIndexStyles() {
  const bundlePath = path.resolve(distDir, 'styles', 'index-bundle.css');
  if (!fs.existsSync(bundlePath)) return null;
  const linkPattern = /<link\b[^>]*\brel="stylesheet"[^>]*\bhref="\/styles\/index-bundle\.css(?:\?[^"]*)?"[^>]*>/i;
  const targets = ['index.html', 'visa.html']
    .map((name) => path.resolve(distDir, name))
    .filter((pagePath) => fs.existsSync(pagePath) && linkPattern.test(fs.readFileSync(pagePath, 'utf8')));
  if (!targets.length) return null;
  const raw = fs.readFileSync(bundlePath, 'utf8');
  const css = stripAssetVersion(raw
    .replace(/\r\n?/g, '\n')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/font-display:\s*swap/g, 'font-display: optional'));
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
  // The homepage keeps only the static first-screen shell inline. Hover/focus
  // state rules, closed panels and surfaces the scripts render later move to
  // the same late, hashed sheet. visa.html still keeps its whole shell inline.
  const homeSplit = splitHomeCssForFirstPaint(css, [paintDoc(home.html)]);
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
  let inlined = 0;
  const hashes = [];
  for (const page of pages) {
    if (!linkPattern.test(page.html)) continue;
    const split = page.name === 'index.html' ? homeSplit : visaSplit;
    // With JavaScript off the homepage cannot run index-loader.js, so link the
    // late sheet through <noscript> and keep the below-fold/static fallback
    // content styled. Browsers with JavaScript never request this copy.
    const noscript = page.name === 'index.html'
      ? `<noscript><link rel="stylesheet" href="/styles/${extrasName}"></noscript>`
      : '';
    const withStyle = page.html
      .replace(linkPattern, `<style>${split.critical}</style>${noscript}`)
      .replace(/<html\b([^>]*)>/i, `<html$1 data-late-css="/styles/${extrasName}">`);
    fs.writeFileSync(path.resolve(distDir, page.name), withStyle);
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

export function matchingClose(html, tag, from) {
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

export function replaceFields(html, attribute, values) {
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

export function localDistPath(href) {
  if (!href || /^(?:[a-z]+:)?\/\//i.test(href) || href.startsWith('data:')) return null;
  const pathname = decodeURIComponent(href.split(/[?#]/)[0]).replace(/^\/+/, '');
  return path.resolve(distDir, pathname);
}
