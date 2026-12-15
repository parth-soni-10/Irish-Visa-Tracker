import fs from 'fs';
import path from 'path';
import { createHash } from 'node:crypto';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';
import { decisionRowsFromFile } from '../../shared/office-decisions.js';
import { writeFileIfChanged } from './write-json.mjs';
import { buildSearchFallback } from '../search/build-search-fallback.mjs';
import { buildSearchPreview } from '../search/build-search-preview.mjs';
import { buildVisaCompact } from './build-visa-compact.mjs';
import { splitCssForFirstPaint } from './css-split.mjs';
import { buildInsightPages } from './insight-pages.mjs';
import { buildGrowthPages } from './growth-pages.mjs';
import { buildMonthlyPages } from './monthly-pages.mjs';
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
import { officeAnalysis, officeAnalysisHtml } from './office-analysis.mjs';
import { distinctReports } from './report-entries.mjs';
import { injectDailyRecent } from '../lib/daily-recent.mjs';
import { loadFreshness, writeFreshness, longDate, checkedStamp, timeHTML, SNAPSHOT_OFFICES } from '../data/freshness.mjs';
import { deriveOfficeHistory, summarizeDecisions } from '../data/office-history.mjs';
import { freshnessFooterHTML, freshnessHistoryHTML } from './freshness-ui.mjs';
import { loadStreamFreshness, reliabilityAsOf } from '../data/reliability.mjs';
import { injectStreamsSection } from './reliability-ui.mjs';
import { versionAssets } from './version-assets.mjs';
import { withInlineStyleHashes } from './csp-headers.mjs';
import { cspModuleSource, findBlockedInlineStyles, styleHashesInHeaders } from './csp-inline-styles.mjs';
import { auditDiscovery } from '../qa/audit-discovery.mjs';
import { officeTitle, officeDescription, compactDate } from './office-seo.mjs';
import { refusalFigure } from './office-refusal.mjs';
import { reportSource } from './report-sources.mjs';
import { wrapPageCoversInDir } from './page-cover.mjs';
import { transformSync } from 'esbuild';
import { SITE_ORIGIN, DEFAULT_SITE_ORIGIN } from './site-config.mjs';
import { OFFICE_SLUGS } from '../../shared/offices.js';


export const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Parse command line arguments
export const args = process.argv.slice(2);
export let assetsDir = '.';
export let outDir = '.pages-dist';

for (let i = 0; i < args.length; i++) {
  if (args[i] === '--assets' && i + 1 < args.length) {
    assetsDir = args[i + 1];
    i++;
  } else if (args[i] === '--out' && i + 1 < args.length) {
    outDir = args[i + 1];
    i++;
  }
}

export const rootDir = path.resolve(__dirname, '../..');
export const assetsRootDir = path.resolve(rootDir, assetsDir);
export const distDir = path.resolve(rootDir, outDir);

// Files and directories to copy to .pages-dist
// Only includes files that actually exist
export const assetsToCopy = [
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
  'check.html',
  'accuracy.html',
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
export const dirsToCopy = [
  'assets',
  'data',
  'fonts',
  'scripts',
  'styles',
];

