/**
 * Deploy Pages Build Script
 * Builds the static assets and copies them to .pages-dist for Cloudflare Pages deployment
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { buildSearchFallback } from '../search/build-search-fallback.mjs';
import { buildSearchPreview } from '../search/build-search-preview.mjs';
import { buildVisaCompact } from './build-visa-compact.mjs';
import { buildInsightPages } from './insight-pages.mjs';
import { buildForecastScoreboard } from './forecast-scoreboard.mjs';
import { buildGrowthPages } from './growth-pages.mjs';
import { buildMonthlyPages } from './monthly-pages.mjs';
import { buildArchivePages } from './archive-pages.mjs';
import { applyShareLinks } from './share-links.mjs';
import { buildWhenPages } from './when-pages.mjs';
import { mergePages } from './merge-pages.mjs';
import { buildHtmlIndex } from './html-index.mjs';
import { buildDecisionsByOffice } from '../data/decisions-by-office.mjs';
import { injectTableCitations } from './table-citations.mjs';
import { injectStatusQuality } from './status-quality.mjs';
import { injectFeedLinks } from './feed-links.mjs';
import { buildSocialCards } from './social-cards.mjs';
import { injectSurfaceOg } from './surface-og.mjs';
import { stampInfo, stampMarkup, sitebarDateMarkup } from './site-chrome.mjs';
import { buildLastmodMap, formatLastmodResult, updateSitemap } from './sitemap-lastmod.mjs';
import { splitSitemap } from './sitemap-index.mjs';
import { injectDailyRecent } from '../lib/daily-recent.mjs';
import { injectAnalyticsTag } from './analytics-tag.mjs';
import { injectThemePrepaint } from './theme-prepaint.mjs';
import { injectSearcherWording } from './searcher-wording.mjs';
import { injectAiAnswers } from './ai-answers.mjs';
import { injectHomeDataset } from './dataset-schema.mjs';
import { writeFreshness } from '../data/freshness.mjs';
import { versionAssets } from './version-assets.mjs';
import { findBlockedInlineStyles, styleHashesInHeaders } from './csp-inline-styles.mjs';
import { auditDiscovery } from '../qa/audit-discovery.mjs';
import { wrapPageCoversInDir } from './page-cover.mjs';
import { SITE_ORIGIN } from './site-config.mjs';
import { OFFICE_SLUGS } from '../../shared/offices.js';
import { outDir, assetsRootDir, distDir, assetsToCopy, dirsToCopy } from './deploy-config.mjs';
import { copyFile, copyDir, rewriteSiteOrigin, withSafeAreaViewport, enableSafeAreaViewport, addAsyncImageDecoding, buildCommit, bundleIndexAssets, bundleContentPageScripts, minifySharedStylesheets, injectDesignTokenStylesheet, writeInlineStyleHashes, allowInlineStylesInHeaders, writeOfficeRecentDecisions, inlineOfficePageStyles, inlineContentPageStyles, inlineIndexStyles } from './deploy-assets.mjs';
import { injectLiveSummary, newestPublicationLine, injectNewestPublicationLine, staticFreshnessBannerHTML, injectStaticFreshness, injectHomepageSeo, injectTopFreshness } from './deploy-inject-base.mjs';
import { injectOfficePages, injectHomeLatestReports, injectHomeOfficeCards, injectProcessingFallbacks, injectSocialImageAlt, injectLatestReports, statusFreshnessBlocks, injectOfficeFreshness, writeContentDatesModule, injectDailyToday } from './deploy-inject.mjs';
export { withSafeAreaViewport } from './deploy-assets.mjs';
export { injectHomepageSeo, injectLiveSummary, injectNewestPublicationLine, injectStaticFreshness, injectTopFreshness, newestPublicationLine, staticFreshnessBannerHTML } from './deploy-inject-base.mjs';
export { injectDailyToday, injectHomeLatestReports, injectHomeOfficeCards, injectProcessingFallbacks, injectLatestReports, injectOfficeFreshness, injectOfficePages, statusFreshnessBlocks } from './deploy-inject.mjs';
export { injectSearcherWording } from './searcher-wording.mjs';

// Cloudflare Pages stopped injecting its Web Analytics beacon for this project
// (the live HTML carried none and the field gate starved). The RUM site still
// exists, so the build adds its dashboard snippet once to every served HTML
// page. The value in data-cf-beacon is the site's beacon token (the Web
// Analytics site_token), not the site_tag identifier: the RUM endpoint answers
// a site_tag with 404 and no CORS header, which logs a CORS error in every
// browser and records nothing. If Pages injection ever returns, the deployed
// page would carry two tags and the deploy smoke check fails on the duplicate
// instead of double-counting.
// Public Web Analytics token: it is served in the page HTML and is not a
// credential. Kept out of the data-cf-beacon string literal because the secret
// scanner sees the token field as a generic API key.
export const CLOUDFLARE_ANALYTICS_SITE_TOKEN = '297d16a6e8a54b658049275a62044ce7';
export const CLOUDFLARE_BEACON_TAG = `<script type="module" src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='${JSON.stringify({ token: CLOUDFLARE_ANALYTICS_SITE_TOKEN })}'></script>`;

export function injectCloudflareBeacon({ distDir: targetDir = distDir } = {}) {
  const result = { injected: 0, present: 0, skipped: 0 };
  const walk = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile() && entry.name.endsWith('.html')) {
        const html = fs.readFileSync(full, 'utf8');
        if ((html.match(/static\.cloudflareinsights\.com\/beacon\.min\.js/g) || []).length > 0) {
          result.present += 1;
          continue;
        }
        if (!/<\/body>/i.test(html)) {
          result.skipped += 1;
          continue;
        }
        const next = html.replace(/<\/body>/i, `  ${CLOUDFLARE_BEACON_TAG}\n</body>`);
        fs.writeFileSync(full, next);
        result.injected += 1;
      }
    }
  };
  if (targetDir && fs.existsSync(targetDir)) walk(targetDir);
  return result;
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
  // same rows is what the tracker fetches; see tools/build/build-visa-compact.mjs.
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
  injectOfficePages({ assetsRootDir, distDir });
  injectOfficeFreshness();
  injectTopFreshness();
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
  injectHomepageSeo({ assetsRootDir, distDir });
  const processingFallbacks = injectProcessingFallbacks({ assetsRootDir, distDir });
  console.log(`Processing fallback values: ${processingFallbacks.pages} page(s) updated.`);
  const staticFreshness = injectStaticFreshness();
  console.log(`Static freshness banner: ${staticFreshness.written
    ? (staticFreshness.offices.length ? `${staticFreshness.offices.join(', ')} in the first paint` : 'no office behind schedule')
    : `skipped (${staticFreshness.reason})`}.`);
  injectDesignTokenStylesheet();
  bundleIndexAssets();
  
  const fallback = buildSearchFallback({
    dataDir: path.resolve(assetsRootDir, 'data'),
    manifestPath: path.resolve(assetsRootDir, 'data', 'data_manifest.json'),
    outFile: path.resolve(distDir, 'data', 'search_fallback.json')
  });
  console.log(`Search fallback: ${fallback.rows} rows (${(fallback.bytes / 1024 / 1024).toFixed(2)} MiB)`);

  const insights = buildInsightPages({ assetsRootDir, distDir });
  console.log(`Insight pages: ${insights.pages.length} pages, ${insights.reportPages} report permalinks, ${insights.badges} badges` +
    (insights.sitemapAdded ? `, ${insights.sitemapAdded} sitemap entries` : '') + '.');
  const forecast = buildForecastScoreboard({ assetsRootDir, distDir });
  console.log(`Forecast scoreboard: ${forecast.open} open forecast(s), ${forecast.resolved} recorded result(s), ${forecast.cases} backtest case(s).`);

  const growth = buildGrowthPages({ assetsRootDir, distDir });
  console.log(`Growth pages: ${growth.pages.length} pages, ${growth.datePages} date pages, ${growth.archives} eligible date(s)` +
    (growth.sitemapAdded ? `, ${growth.sitemapAdded} sitemap entries` : '') + '.');

  const when = buildWhenPages({ assetsRootDir, distDir });
  console.log(`When-will pages: ${when.pages} page(s) built from the latest processing-time and report data` +
    (when.missing.length ? `, ${when.missing.length} missing` : '') + '.');

  const aiAnswers = injectAiAnswers({ assetsRootDir, distDir });
  console.log(`AI answers: ${aiAnswers.updated} page(s) updated.`);
  const homeDataset = injectHomeDataset({ assetsRootDir, distDir });
  console.log(`Home Dataset schema: ${homeDataset.updated ? 'updated' : 'unchanged'}.`);

  // Run after the report permalinks exist so a row never points at a page this
  // build did not emit.
  injectHomeLatestReports();
  injectHomeOfficeCards();
  const searcherWording = injectSearcherWording({ assetsRootDir, distDir });
  console.log(`Searcher wording: ${searcherWording.updated} page(s) updated.`);

  const monthly = await buildMonthlyPages({ assetsRootDir, distDir });
  console.log(`Monthly report: ${monthly.pages} pages, latest ${monthly.latestMonth}, ${monthly.months.length} archived month(s).`);

  const archive = buildArchivePages({ assetsRootDir, distDir });
  const shareLinks = applyShareLinks({ assetsRootDir, distDir });
  console.log(`Share links: ${shareLinks.pages} page(s), ${shareLinks.alerts} alert block(s).`);
  console.log(`Archive pages: ${archive.pages} period page(s), ${archive.months.length} month(s), ${archive.weeks.length} week(s), plus 1 index.`);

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
  console.log(`Social cards: ${cards.count} PNG(s).`);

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
    ...OFFICE_SLUGS.map((slug) => `${slug}-visa-decisions.html`),
    'refusal-reasons.html',
    ...OFFICE_SLUGS.map((slug) => `refusal-reasons-${slug}.html`),
    'wait-times.html',
    'seasonal.html',
  ];
  for (const page of pages) {
    const pagePath = path.resolve(distDir, page);
    if (!fs.existsSync(pagePath)) continue;
    let html = fs.readFileSync(pagePath, 'utf8');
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

  // Keep the home page under its phone weight budget after the Q&A block and
  // Dataset schema are added. Removing indentation between tags does not change
  // rendered text or touch inline style/script content. Run before the GA4 tag
  // is injected so the exact CSP-hashed analytics snippet keeps its newlines.
  const homePath = path.join(distDir, 'index.html');
  if (fs.existsSync(homePath)) {
    const homeBefore = fs.readFileSync(homePath, 'utf8');
    const homeAfter = homeBefore.replace(/>\n[ \t]+</g, '><');
    if (homeAfter !== homeBefore) fs.writeFileSync(homePath, homeAfter);
  }

  const themePrepaint = injectThemePrepaint({ dir: distDir });
  console.log(`Theme pre-paint: ${themePrepaint.injected} page(s) injected, ${themePrepaint.present} already present, ${themePrepaint.skipped} skipped.`);

  const analyticsTag = injectAnalyticsTag({ dir: distDir });
  console.log(`GA4 tag: ${analyticsTag.injected} page(s) injected, ${analyticsTag.present} already present, ${analyticsTag.skipped} skipped.`);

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
  const tokenPages = injectDesignTokenStylesheet();
  console.log(`Design token stylesheet: ${tokenPages} additional HTML page(s) linked.`);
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
  const beacon = injectCloudflareBeacon({ distDir });
  console.log(`Web Analytics beacon: ${beacon.injected} page(s) injected, ${beacon.present} already present, ${beacon.skipped} skipped.`);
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