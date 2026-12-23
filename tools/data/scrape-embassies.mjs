/**
 * Real Irish visa decision ingestion.
 *
 * Replaces the old 500-row synthetic `data/embassy-*.json` fixtures with the
 * latest official publication for each office. Weekly PDF offices keep prior
 * report dates in their cumulative archives:
 *
 *   new-delhi  ireland.ie ODS        (cumulative year-to-date)
 *   beijing    ireland.ie PDF        (cumulative year-to-date; was ODS until
 *                                    November 2026, and `cumulative` accepts
 *                                    either format)
 *   abu-dhabi  ireland.ie PDF        (weekly)
 *   abuja      ireland.ie PDF        (weekly)
 *   ankara     ireland.ie PDF        (weekly, scanned - OCR needed)
 *   dublin     irishimmigration.ie   (HTML table, updated weekly)
 *
 * irishimmigration.ie answers plain HTTP clients with Cloudflare's bot
 * challenge. The Dublin table is read by a plain HTTP fetch first, then in
 * headless Chromium (Playwright), then through ZenRows when `ZENROWS_API_KEY`
 * is set. The ZenRows read takes the rendered page and then calls the page's
 * own TablePress server-side endpoint for every row, so the full table is
 * ingested (not the first ten rows) and the same parser and data contract are
 * used. If all live reads fail, the Dublin table and the IRP queue fall back
 * to the newest Internet Archive capture, and only when that capture is newer
 * than the snapshot already stored.
 *
 * It also records provenance (report date, source file, checksum, change log)
 * in data/data_manifest.json + data/reports/index.json, and scrapes the Dublin
 * visa queue and the IRP renewal queue.
 *
 * Usage:
 *   node tools/data/scrape-embassies.mjs
 *   node tools/data/scrape-embassies.mjs --office dublin
 *   node tools/data/scrape-embassies.mjs --office dublin --saved-page ./page.html --captured-at 2026-12-02T10:30:00Z
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import * as cheerio from 'cheerio';
import { readSheetRows } from './xlsx-isolate.mjs';
import { PDFParse } from 'pdf-parse';
import { ocrPdfBuffer, parseOcrDecisionText } from '../lib/ankara-ocr.mjs';
import { decisionChecksum } from './embassy-checksum.mjs';
import { mergeDecisionHistory } from './decision-history.mjs';
import { writeFileAtomic } from '../build/write-json.mjs';
import { annotateSourceArtifact, archiveSourceArtifact } from '../qa/source-artifacts.mjs';
import { distinctReports, reportSignature } from '../build/report-entries.mjs';

import { isBlockedSourceNote } from '../qa/blocked-source.mjs';
import { parseOfficeStatus } from '../../shared/office-status.js';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
// Drills and tests point the tool at a scratch copy; production runs use data/.
const DATA = process.env.SCRAPE_DATA_DIR
  ? path.resolve(process.env.SCRAPE_DATA_DIR)
  : path.join(ROOT, 'data');
const REPORTS = path.join(DATA, 'reports');
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const OFFICES = {
  'new-delhi': {
    name: 'New Delhi',
    page: 'https://www.ireland.ie/en/india/newdelhi/services/visas/processing-times-and-decisions/',
    kind: 'ods',
    official: 'Embassy of Ireland, New Delhi',
  },
  beijing: {
    name: 'Beijing',
    page: 'https://www.ireland.ie/en/china/beijing/services/visas/visa-decisions/',
    // Spreadsheet until November 2026, a cumulative PDF since.
    kind: 'cumulative',
    // A new cumulative file replaces the previous list. Keep the earlier rows
    // so a decision does not disappear from search when the office republishes.
    preserveHistory: true,
    official: 'Embassy of Ireland, Beijing',
  },
  'abu-dhabi': {
    name: 'Abu Dhabi',
    page: 'https://www.ireland.ie/en/uae/abudhabi/services/visas/weekly-decision-reports/',
    kind: 'pdf',
    // The weekly PDF is merged into the checked-in archive.
    preserveHistory: true,
    official: 'Embassy of Ireland, Abu Dhabi',
  },
  abuja: {
    name: 'Abuja',
    page: 'https://www.ireland.ie/en/nigeria/abuja/services/visas/weekly-decision-reports/',
    kind: 'pdf',
    // The weekly PDF is merged into the checked-in archive.
    preserveHistory: true,
    // Abuja has re-uploaded a week under the previous week's filename and
    // labelled it with the later dates, so the first link is not necessarily
    // the newest report. Read the period out of each candidate file instead.
    probeCandidates: true,
    official: 'Embassy of Ireland, Abuja',
  },
  ankara: {
    name: 'Ankara',
    page: 'https://www.ireland.ie/en/turkiye/ankara/services/visas/weekly-decision-report/',
    kind: 'pdf',
    ocr: true,
    // The weekly PDF is merged into the checked-in archive.
    preserveHistory: true,
    official: 'Embassy of Ireland, Ankara',
  },
  dublin: {
    name: 'Dublin',
    page: 'https://www.irishimmigration.ie/visa-decisions/',
    kind: 'html',
    // The published table is a live snapshot with no report date. Keep rows
    // that later drop off it; their `date` is the day they were first seen,
    // which the page already labels as a fetched snapshot.
    preserveHistory: true,
    official: 'Immigration Service Delivery, Dublin Visa Office',
  },
};

// Keep the public embassy config (used by the Pages Functions and the office
// pages) as the single source for validation thresholds and source markers.
// The parser still owns its runtime options; this only merges the integrity
// fields so a threshold cannot drift between the site and the ingester.
const publicOfficeConfig = readJSON(path.join(ROOT, 'embassy-config.json'), { embassies: [] });
for (const office of publicOfficeConfig.embassies || []) {
  if (!office || !OFFICES[office.slug]) continue;
  if (office.minRows != null) OFFICES[office.slug].minRows = office.minRows;
  if (Array.isArray(office.requiredMarkers)) {
    OFFICES[office.slug].requiredMarkers = office.requiredMarkers;
  }
}

const DUBLIN_QUEUE_URL =
  'https://www.irishimmigration.ie/visa-decisions/';
const IRP_QUEUE_URL =
  'https://www.irishimmigration.ie/registering-your-immigration-permission/how-to-renew-your-current-permission/renewing-your-registration-permission-if-you-live-in-the-republic-of-ireland/';

const WAYBACK_CDX_URL = 'https://web.archive.org/cdx/search/cdx';
const WAYBACK_SNAPSHOT_URL = 'https://web.archive.org/web/';
const SAVE_PAGE_NOW_URL = 'https://web.archive.org/save/';
const SAVE_PAGE_NOW_TIMEOUT_MS = 120000;

const args = process.argv.slice(2);
function argValue(name) {
  const index = args.indexOf(name);
  return index === -1 ? null : args[index + 1] || null;
}
const only = argValue('--office');
const savedPagePath = argValue('--saved-page');
const capturedAtArg = argValue('--captured-at');
const allowSmallerCapture = args.includes('--allow-smaller-capture');

function todayISO() {
  return new Date().toISOString().slice(0, 10);
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function readJSON(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJSON(file, value) {
  ensureDir(path.dirname(file));
  const existing = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const newline = existing.includes('\r\n') ? '\r\n' : '\n';
  const next = JSON.stringify(value, null, 2).replace(/\n/g, newline) + newline;
  // A no-op ingest must not touch a byte, including CRLF files on Windows.
  if (existing === next) return false;
  writeFileAtomic(file, next);
  return true;
}

/**
 * Validate a human-saved copy of an HTML office page.
 *
 * The live hosts challenge automated clients, so the tracker never pretends to
 * read them. A maintainer can save the official page from a normal browser
 * session and hand the file over; the rows still go through the normal parser,
 * markers, minimum row count and monotonic checks.
 */
export function resolveSavedPage({ slug, file, capturedAt, offices = OFFICES, now = Date.now() } = {}) {
  if (!slug) throw new Error('--saved-page needs --office <slug>: a saved page belongs to one office.');
  const config = offices[slug];
  if (!config) throw new Error(`Unknown office: ${slug}`);
  if (config.kind !== 'html') {
    throw new Error(`--saved-page only applies to HTML-table offices; ${slug} publishes a document.`);
  }
  if (!file) throw new Error('--saved-page needs the path to the saved HTML file.');
  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    throw new Error(`Saved page not found: ${file}`);
  }
  if (!stat.isFile() || stat.size === 0) throw new Error(`Saved page is empty: ${file}`);
  if (!capturedAt) {
    throw new Error('--saved-page needs --captured-at <ISO timestamp>: when the page was saved.');
  }
  const at = Date.parse(capturedAt);
  if (!Number.isFinite(at)) throw new Error(`--captured-at is not a valid timestamp: ${capturedAt}`);
  if (at > now + 5 * 60 * 1000) throw new Error(`--captured-at is in the future: ${capturedAt}`);
  return { slug, config, capturedAt: new Date(at).toISOString() };
}

async function fetchText(url, referer = 'https://www.ireland.ie/') {
  const res = await fetch(url, {
    headers: {
      'User-Agent': UA,
      Accept: 'text/html,application/xhtml+xml,application/octet-stream,*/*',
      'Accept-Language': 'en-US,en;q=0.9',
      Referer: referer,
    },
    redirect: 'follow',
  });
  if (!res.ok) {
    const error = new Error(`HTTP ${res.status} for ${url}`);
    error.status = res.status;
    const cf = res.headers && res.headers.get ? res.headers.get('cf-mitigated') : null;
    if (cf) error.cfMitigated = cf;
    throw error;
  }
  return res;
}

async function fetchBuffer(url, referer) {
  const res = await fetchText(url, referer);
  return Buffer.from(await res.arrayBuffer());
}

const CHALLENGE_PAGE = /just a moment|attention required|performing security verification|checking your browser|verify you are human|cf-chl-/i;

/** True when a response title or HTML is still a bot-challenge page. */
export function isChallengePage(title, html) {
  return CHALLENGE_PAGE.test(`${title || ''}\n${html || ''}`);
}

function htmlTitle(html) {
  const match = String(html || '').match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return match ? match[1] : '';
}

/** True when a live-read error names Cloudflare's challenge or block. */
export function isChallengeFailure(error) {
  const message = String((error && error.message) || error || '');
  return /HTTP 403\b|cf-mitigated: challenge|just a moment|attention required|performing security verification|checking your browser/i.test(message);
}

/**
 * Render an office page in headless Chromium and return the settled HTML.
 *
 * This is the fallback for the Dublin page: a plain HTTP fetch answered with a
 * Cloudflare challenge (HTTP 403 or challenge markers) sends the read here.
 * The browser waits for the challenge to clear and for the real Dublin
 * decisions table to render, then reads the page HTML; the existing parser,
 * markers, minimum row count and monotonic checks still decide what is stored.
 * A page that stays challenged throws an error that carries the HTTP status and
 * `cf-mitigated` header, so the caller can record the real upstream block.
 */
export async function renderPageWithBrowser(pageUrl, options = {}) {
  const waitMs = Number.isFinite(options.waitMs) ? options.waitMs : 90_000;
  const pollMs = Number.isFinite(options.pollMs) ? options.pollMs : 1_000;
  const settleMs = Number.isFinite(options.settleMs) ? options.settleMs : 1_500;
  const networkIdleMs = Number.isFinite(options.networkIdleMs) ? options.networkIdleMs : 15_000;
  const log = options.log === false ? () => {} : options.log || console.log;
  let chromiumImpl = options.chromium;
  if (!chromiumImpl && !options.launch) {
    try {
      ({ chromium: chromiumImpl } = await import('playwright'));
    } catch (error) {
      throw new Error(`headless Chromium unavailable: ${error.message}`);
    }
  }
  let browser = null;
  try {
    browser = options.launch
      ? await options.launch()
      : await chromiumImpl.launch({
          headless: true,
          // The full Chromium build in new headless mode behaves more like a
          // normal browser than the stripped headless shell.
          channel: 'chromium',
          args: ['--disable-blink-features=AutomationControlled'],
        });
    const version = browser && typeof browser.version === 'function' ? String(browser.version() || '') : '';
    const browserUA = version
      ? `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version} Safari/537.36`
      : UA;
    const context = await browser.newContext({
      userAgent: browserUA,
      viewport: { width: 1366, height: 900 },
      locale: 'en-IE',
      timezoneId: 'Europe/Dublin',
    });
    const page = await context.newPage();
    const response = await page.goto(pageUrl, {
      waitUntil: 'domcontentloaded',
      timeout: Number.isFinite(options.navigationTimeoutMs) ? options.navigationTimeoutMs : 60_000,
    });
    const status = Number(response && typeof response.status === 'function' ? response.status() : 0) || 0;
    const header = (name) => {
      try {
        if (!response || !response.headers) return null;
        // Playwright exposes response.headers() as a method; some wrappers use
        // a plain object or the Web Headers interface.
        if (typeof response.headers === 'function') {
          const values = response.headers();
          return values && typeof values[name] === 'string' ? values[name] : null;
        }
        if (typeof response.headers.get === 'function') {
          return response.headers.get(name);
        }
        return typeof response.headers[name] === 'string' ? response.headers[name] : null;
      } catch {
        // a response without readable headers is treated as having none
      }
      return null;
    };
    const cfMitigated = header('cf-mitigated');
    log(
      `dublin browser: ${pageUrl} -> HTTP ${status || 'no response'}` +
        `${cfMitigated ? ` (cf-mitigated: ${cfMitigated})` : ''}`
    );

    const deadline = Date.now() + waitMs;
    let cleared = false;
    while (Date.now() <= deadline) {
      const snapshot = await page
        .evaluate(() => {
          const tables = [...document.querySelectorAll('table')];
          let decisionRows = 0;
          for (const table of tables) {
            const rows = [...table.querySelectorAll('tr')];
            if (!rows.length) continue;
            const head = String(rows[0].textContent || '').replace(/\s+/g, ' ').trim();
            if (!/Application\s*Decision/i.test(head)) continue;
            for (const tr of rows.slice(1)) {
              const cells = tr.querySelectorAll('td');
              if (cells.length < 2) continue;
              const number = String(cells[0].textContent || '').replace(/\s+/g, '').trim();
              const decision = String(cells[1].textContent || '').replace(/\s+/g, ' ').trim();
              if (/^\d{6,}$/.test(number) && /^(?:approved|granted|refused|rejected)$/i.test(decision)) {
                decisionRows += 1;
              }
            }
          }
          return {
            title: document.title || '',
            body: document.body ? String(document.body.innerText || '').slice(0, 4000) : '',
            tables: tables.length,
            decisionRows,
            ready: document.readyState || 'complete',
          };
        })
        .catch(() => null);
      if (
        snapshot &&
        snapshot.ready !== 'loading' &&
        !isChallengePage(snapshot.title, snapshot.body) &&
        Number(snapshot.decisionRows) > 0
      ) {
        cleared = true;
        break;
      }
      if (Date.now() + pollMs > deadline) break;
      await page.waitForTimeout(pollMs);
    }
    try {
      await page.waitForLoadState('networkidle', { timeout: networkIdleMs });
    } catch {
      // A page that keeps a connection open still has usable HTML.
    }
    if (settleMs > 0) await page.waitForTimeout(settleMs);
    const title = await page.title();
    const html = await page.content();
    if (isChallengePage(title, html)) {
      throw new Error(
        `HTTP ${status || 403} Cloudflare challenge for ${pageUrl}` +
          `${cfMitigated ? ` (cf-mitigated: ${cfMitigated})` : ''}; ` +
          `the challenge did not clear in ${Math.round(waitMs / 1000)}s.`
      );
    }
    if (!parseDublin(html).decisions.length) {
      throw new Error(
        `browser render of ${pageUrl} returned no Dublin decisions table after ${Math.round(waitMs / 1000)}s`
      );
    }
    const headers = new Headers();
    headers.set('content-type', header('content-type') || 'text/html');
    return { text: async () => html, status, headers, browser: true };
  } finally {
    if (browser && typeof browser.close === 'function') {
      await browser.close().catch(() => {});
    }
  }
}

function archiveTimestampISO(timestamp) {
  return (
    `${timestamp.slice(0, 4)}-${timestamp.slice(4, 6)}-${timestamp.slice(6, 8)}` +
    `T${timestamp.slice(8, 10)}:${timestamp.slice(10, 12)}:${timestamp.slice(12, 14)}.000Z`
  );
}

/**
 * Newest HTTP 200 Internet Archive capture of a page, as the original HTML.
 *
 * The `id_` modifier returns the archived document itself rather than the
 * Wayback banner wrapper. Returns null when the index has no successful
 * capture; throws when the index or the capture cannot be read.
 */
export async function fetchArchivedPage(pageUrl, fetchImpl = fetch) {
  const cdx = new URL(WAYBACK_CDX_URL);
  cdx.searchParams.set('url', pageUrl);
  cdx.searchParams.set('output', 'json');
  cdx.searchParams.set('fl', 'timestamp,statuscode');
  // Ask for a few and filter here rather than trusting the index's filter
  // syntax; ten captures covers several weeks of this page's crawl history.
  cdx.searchParams.set('limit', '-10');

  const index = await fetchImpl(cdx.href, { headers: { 'User-Agent': UA } });
  if (!index.ok) throw new Error(`archive index HTTP ${index.status} for ${pageUrl}`);
  const rows = await index.json();
  const captures = (Array.isArray(rows) ? rows : []).filter(
    (row) => Array.isArray(row) && String(row[1]) === '200' && /^\d{14}$/.test(String(row[0]))
  );
  if (!captures.length) return null;

  const timestamp = String(captures[captures.length - 1][0]);
  const snapshot = await fetchImpl(`${WAYBACK_SNAPSHOT_URL}${timestamp}id_/${pageUrl}`, {
    headers: { 'User-Agent': UA },
  });
  if (!snapshot.ok) throw new Error(`archive copy HTTP ${snapshot.status} for ${pageUrl}`);
  return { html: await snapshot.text(), capturedAt: archiveTimestampISO(timestamp) };
}

function savePageNowError(response, detail = '') {
  const status = Number(response && response.status) || 'unknown';
  const retryAfter = response && response.headers && response.headers.get
    ? String(response.headers.get('retry-after') || '').trim()
    : '';
  const runtime = response && response.headers && response.headers.get
    ? String(response.headers.get('x-archive-wayback-runtime-error') || '').trim()
    : '';
  const extra = [runtime, retryAfter ? `Retry-After: ${retryAfter}` : '', detail]
    .filter(Boolean)
    .join('; ');
  return `Save Page Now refused the capture with HTTP ${status}` +
    (extra ? ` (${extra})` : '') + '.';
}

function plainArchiveErrorBody(raw) {
  return String(raw || '')
    .replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 240);
}

const SAVE_PAGE_NOW_STATUS_URL = 'https://web.archive.org/save/status/';
const SPN_POLL_ATTEMPTS = 24;
const SPN_POLL_INTERVAL_MS = 5000;
const SPN_STATUS_TIMEOUT_MS = 30000;

/**
 * Archive.org S3 keys for an authenticated SPN2 capture, when configured.
 *
 * Anonymous Save Page Now is rate-limited and refused outright for these
 * sources (the archive's crawler meets the same Cloudflare challenge as this
 * scraper), so a challenged office can only be refreshed with these keys.
 */
function spnCredentials() {
  const access = String(process.env.IA_ACCESS_KEY || '').trim();
  const secret = String(process.env.IA_SECRET_KEY || '').trim();
  return access && secret ? { access, secret } : null;
}

function spnHeaders(credentials) {
  return {
    'User-Agent': UA,
    Accept: 'application/json',
    Authorization: `LOW ${credentials.access}:${credentials.secret}`,
  };
}

async function spnJson(response, context) {
  const raw = await response.text();
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error(
      `Save Page Now ${context} did not return JSON (HTTP ${response.status}).`
    );
  }
}

/**
 * Submit an authenticated SPN2 job and poll it to completion.
 *
 * Capture mode stays at its default (HTTP 200 only): a challenge response must
 * never be stored as if it were the office's page.
 */
async function authenticatedCapture(pageUrl, fetchImpl, credentials) {
  let response;
  try {
    response = await fetchImpl(SAVE_PAGE_NOW_URL, {
      method: 'POST',
      headers: {
        ...spnHeaders(credentials),
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ url: pageUrl }).toString(),
      signal: AbortSignal.timeout(SAVE_PAGE_NOW_TIMEOUT_MS),
    });
  } catch (error) {
    throw new Error(`Save Page Now request failed: ${error.message}`);
  }
  if (response.ok === false || Number(response.status) >= 400) {
    throw new Error(savePageNowError(response));
  }
  const job = await spnJson(response, 'capture request');
  const jobId = String(job.job_id || '').trim();
  if (!jobId) {
    throw new Error('Save Page Now refused the capture: it did not return a job id.');
  }

  for (let attempt = 0; attempt < SPN_POLL_ATTEMPTS; attempt += 1) {
    const status = await fetchImpl(
      `${SAVE_PAGE_NOW_STATUS_URL}${encodeURIComponent(jobId)}?timestamp=${Date.now()}`,
      { headers: spnHeaders(credentials), signal: AbortSignal.timeout(SPN_STATUS_TIMEOUT_MS) }
    );
    if (status.ok === false || Number(status.status) >= 400) {
      throw new Error(savePageNowError(status));
    }
    const state = await spnJson(status, `job ${jobId} status`);
    const phase = String(state.status || '').trim().toLowerCase();
    if (phase === 'success') {
      const httpStatus = state.http_status == null ? '200' : String(state.http_status).trim();
      if (httpStatus !== '200') {
        throw new Error(
          `Save Page Now job ${jobId} completed with HTTP ${httpStatus}; ` +
          'that captured page is not usable.'
        );
      }
      const stamp = String(state.timestamp || '').trim();
      const capturedAt = archiveTimestampISO(stamp);
      if (!/^\d{14}$/.test(stamp) || Number.isNaN(Date.parse(capturedAt))) {
        throw new Error(
          `Save Page Now job ${jobId} succeeded without a usable capture timestamp.`
        );
      }
      return capturedAt;
    }
    if (['error', 'failed', 'failure'].includes(phase)) {
      const detail = ['status_ext', 'message', 'error', 'exception']
        .map((key) => String(state[key] || '').trim())
        .filter(Boolean)
        .join('; ') || 'no error detail';
      throw new Error(`Save Page Now job ${jobId} failed (${detail}).`);
    }
    if (attempt + 1 < SPN_POLL_ATTEMPTS) {
      await new Promise((resolve) => setTimeout(resolve, SPN_POLL_INTERVAL_MS));
    }
  }
  throw new Error(
    `Save Page Now job ${jobId} did not finish within ` +
    `${Math.round((SPN_POLL_ATTEMPTS * SPN_POLL_INTERVAL_MS) / 1000)} seconds.`
  );
}

/** Read back a named capture and return its HTML. */
async function readCapture(pageUrl, capturedAt, fetchImpl) {
  if (Date.parse(capturedAt) > Date.now() + 5 * 60 * 1000) {
    throw new Error(`Save Page Now returned a future capture timestamp (${capturedAt}).`);
  }

  const rawUrl = `${WAYBACK_SNAPSHOT_URL}${capturedAt.replace(/[-:TZ.]/g, '').slice(0, 14)}id_/${pageUrl}`;
  let snapshot;
  try {
    snapshot = await fetchImpl(rawUrl, { headers: { 'User-Agent': UA }, redirect: 'follow' });
  } catch (error) {
    throw new Error(
      `Save Page Now created ${capturedAt} but its capture could not be read: ${error.message}`
    );
  }
  if (!snapshot.ok) {
    throw new Error(
      `Save Page Now created ${capturedAt} but its capture answered HTTP ${snapshot.status}.`
    );
  }
  return { html: await snapshot.text(), capturedAt };
}

/**
 * Ask Internet Archive's Save Page Now for a fresh capture of a page.
 *
 * Authenticated SPN2 is used when `IA_ACCESS_KEY`/`IA_SECRET_KEY` are set.
 * Otherwise this is best-effort: anonymous Save Page Now is rate-limited, and
 * the archive's crawler can meet the same bot challenge as this scraper. A
 * refusal therefore carries the archive's HTTP status, Retry-After and error
 * detail so the caller can report a real gap rather than substituting an
 * older page.
 */
export async function savePageNow(pageUrl, fetchImpl = fetch) {
  const credentials = spnCredentials();
  if (credentials) {
    const capturedAt = await authenticatedCapture(pageUrl, fetchImpl, credentials);
    return readCapture(pageUrl, capturedAt, fetchImpl);
  }

  let response;
  try {
    response = await fetchImpl(SAVE_PAGE_NOW_URL + pageUrl, {
      headers: {
        'User-Agent': UA,
        Accept: 'text/html,application/xhtml+xml,*/*',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(SAVE_PAGE_NOW_TIMEOUT_MS),
    });
  } catch (error) {
    throw new Error(`Save Page Now request failed: ${error.message}`);
  }

  let body = '';
  if (typeof response.text === 'function') {
    try {
      body = plainArchiveErrorBody(await response.text());
    } catch {
      body = '';
    }
  }
  if (response.ok === false || Number(response.status) >= 400) {
    throw new Error(savePageNowError(response, body));
  }
  const runtime = response.headers && response.headers.get
    ? String(response.headers.get('x-archive-wayback-runtime-error') || '').trim()
    : '';
  if (runtime) throw new Error(savePageNowError(response, body));

  const candidates = [];
  for (const header of ['content-location', 'location']) {
    const value = response.headers && response.headers.get
      ? String(response.headers.get(header) || '').trim()
      : '';
    if (value) candidates.push(value);
  }
  const link = response.headers && response.headers.get
    ? String(response.headers.get('link') || '')
    : '';
  for (const match of link.matchAll(/<([^>]+)>\s*;\s*rel="?(?:memento|timegate)"?/gi)) {
    candidates.push(match[1]);
  }
  if (typeof response.url === 'string' && response.url) candidates.push(response.url);

  let capturedAt = null;
  for (const candidate of candidates) {
    let absolute;
    try {
      absolute = new URL(candidate, 'https://web.archive.org').href;
    } catch {
      continue;
    }
    const match = absolute.match(/\/web\/(\d{14})(?:id_)?(?:\/|$)/);
    if (!match) continue;
    const parsed = archiveTimestampISO(match[1]);
    if (Number.isNaN(Date.parse(parsed))) continue;
    capturedAt = parsed;
    break;
  }
  if (!capturedAt) {
    throw new Error(
      'Save Page Now refused the capture: the response did not name a capture timestamp.'
    );
  }
  return readCapture(pageUrl, capturedAt, fetchImpl);
}

/** Whether an archive capture can replace the stored snapshot without rewinding it. */
function captureIsNewer(capturedAt, previous) {
  const storedAt = String(previous.fetched_at || '');
  if (!storedAt) return true;
  const capturedDay = String(capturedAt).slice(0, 10);
  const storedDay = String(previous.report_date || storedAt).slice(0, 10);
  if (capturedDay !== storedDay) return capturedDay > storedDay;
  const captured = Date.parse(capturedAt);
  const stored = Date.parse(storedAt);
  if (Number.isNaN(captured) || Number.isNaN(stored)) return String(capturedAt) > storedAt;
  return captured > stored;
}

function absolute(url, base) {
  try {
    return new URL(url, base).href;
  } catch {
    return url;
  }
}

function parseDMY(text) {
  const m = String(text).match(/(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})/g);
  return m || [];
}

function toISOFromDMY(value) {
  const m = String(value).trim().match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})$/);
  if (!m) return null;
  let year = Number(m[3]);
  if (year < 100) year += 2000;
  const day = Number(m[1]);
  const month = Number(m[2]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function toISOFromLongDate(value) {
  const m = String(value).trim().match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/);
  if (!m) return null;
  const months = ['january','february','march','april','may','june','july','august','september','october','november','december'];
  const month = months.indexOf(m[2].toLowerCase()) + 1;
  if (!month) return null;
  return `${m[3]}-${String(month).padStart(2, '0')}-${String(m[1]).padStart(2, '0')}`;
}

function periodEnd(text) {
  const dates = parseDMY(text);
  if (dates.length) {
    const isos = dates.map(toISOFromDMY).filter(Boolean).sort();
    if (isos.length) return isos[isos.length - 1];
  }
  return null;
}

/**
 * Compare the incoming page with the rows stored for its report date.
 *
 * A saved page is a check as much as a report: ISD often republishes the same
 * list, and re-dating 4,848 rows every time a maintainer saves the page would
 * rewrite history without any new decision.
 */
function sameDecisionSet(previousRows, previousDate, incoming) {
  if (!previousDate || !Array.isArray(previousRows) || !incoming.length) return false;
  const before = new Map();
  for (const row of previousRows) {
    if (row && row.date === previousDate) before.set(String(row.number), validDecision(row.decision));
  }
  const after = new Map();
  for (const row of incoming) after.set(String(row.number), validDecision(row.decision));
  if (!before.size || before.size !== after.size) return false;
  for (const [number, decision] of after) {
    if (before.get(number) !== decision) return false;
  }
  return true;
}

function validDecision(value) {
  const v = String(value || '').trim().toLowerCase();
  if (v === 'approved' || v === 'granted') return 'Approved';
  if (v === 'refused' || v === 'rejected') return 'Refused';
  return null;
}

/**
 * Reject a 200 response that cannot be the office's official file.
 *
 * Called after the decisions are parsed and before any JSON is written. A
 * failure leaves the previous snapshot untouched and marks the office as an
 * error in the manifest.
 */
export function validateOfficeSource({ slug, config, text, rows, reportDate, previous }) {
  const minimum = Number(config.minRows) || (config.kind === 'html' ? 1 : 10);
  if (!Array.isArray(rows) || rows.length < minimum) {
    throw new Error(`source shape: ${slug} returned ${rows ? rows.length : 0} rows < ${minimum}`);
  }
  if (previous && previous.report_date && reportDate && reportDate < previous.report_date) {
    throw new Error(
      `source shape: report ${reportDate} precedes stored ${previous.report_date}`
    );
  }
  if (!reportDate || Number.isNaN(Date.parse(`${reportDate}T00:00:00Z`))) {
    throw new Error(`source shape: invalid report date ${reportDate}`);
  }
  const haystack = String(text || '');
  for (const marker of config.requiredMarkers || []) {
    const expression = marker instanceof RegExp ? marker : new RegExp(marker, 'i');
    if (!expression.test(haystack)) {
      throw new Error(`source shape: ${slug} is missing marker ${expression}`);
    }
  }
}

/** Lower-case extension of a URL path, '' when the file has none. */
function sourceExtension(value) {
  try {
    const match = /\.([a-z0-9]+)$/i.exec(new URL(String(value)).pathname);
    return match ? `.${match[1].toLowerCase()}` : '';
  } catch {
    return '';
  }
}

/**
 * Refuse to ingest a file type that no accepted source contract covers.
 *
 * The parser is chosen from the extension, so a file the office has just
 * switched to would be parsed by guesswork and published under a manifest that
 * data/source-contracts.json no longer describes. The suite rejects that state,
 * which leaves the day's data - every office's - in a PR that cannot pass the
 * required check. Keeping the last accepted snapshot instead blocks the review
 * gate on one office rather than the whole run, and the scrape after a reviewed
 * `--accept` picks the new type up.
 */
export function assertAcceptedSourceType({ slug, sourceFile, contracts }) {
  const contract = contracts && contracts.offices && contracts.offices[slug];
  const accepted = String((contract && contract.file_extension) || '').toLowerCase();
  if (!accepted) return; // a page office, or no accepted baseline yet
  const served = sourceExtension(sourceFile);
  if (served === accepted) return;
  throw new Error(
    `source contract: ${slug} now serves ${served || 'a file with no extension'} but the accepted ` +
    `contract is ${accepted}. This is a source-contract transition, not a data refresh: the parser ` +
    'is chosen from the file type, so the scraper keeps the last accepted snapshot instead of ' +
    'publishing rows no one has reviewed. Review the official file, then accept it with ' +
    'CONTRACT_REVIEWER="name" CONTRACT_REVIEW_REASON="official page reviewed" ' +
    `node tools/qa/source-contract-probe.mjs --accept --office ${slug} ` +
    '(docs/runbooks/source-contracts.md); the next scrape ingests the new type.'
  );
}

function decisionMap(rows) {
  const map = new Map();
  for (const row of rows) {
    const number = String(row.number || '').trim();
    const decision = validDecision(row.decision);
    if (number && decision) map.set(number, decision);
  }
  return map;
}

function diffDecisions(previous, next) {
  const before = decisionMap(previous);
  const after = decisionMap(next);
  const changed = [];
  let added = 0;
  let removed = 0;
  for (const [number, decision] of after) {
    if (!before.has(number)) added++;
    else if (before.get(number) !== decision) changed.push({ number, from: before.get(number), to: decision });
  }
  for (const number of before.keys()) if (!after.has(number)) removed++;
  return { added, removed, changed };
}

/* ------------------------------------------------------------------ */
/* Source parsing                                                      */
/* ------------------------------------------------------------------ */

const MONTH_NAMES = ['january','february','march','april','may','june','july','august','september','october','november','december'];

/**
 * The period a link claims to cover, from text like
 * "Abuja Visa Decisions 08 November to 14 November 2026". The last day/month
 * pair wins, and the year comes from the text because weekly labels only
 * carry it once.
 */
function labelPeriodEnd(text) {
  const value = String(text || '');
  const pairs = [...value.matchAll(/(\d{1,2})\s+([A-Za-z]{3,9})/g)];
  if (!pairs.length) return null;
  const year = value.match(/(20\d{2})/);
  if (!year) return null;
  const [, day, monthName] = pairs[pairs.length - 1];
  const month = MONTH_NAMES.indexOf(monthName.toLowerCase()) + 1;
  if (!month) return null;
  return `${year[1]}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function fileLinks($, pageUrl, pattern) {
  const links = [];
  $('a').each((_, el) => {
    const href = $(el).attr('href') || '';
    if (!pattern.test(href)) return;
    const text = $(el).text().replace(/\s+/g, ' ').trim();
    links.push({ url: absolute(href, pageUrl), text, labelEnd: labelPeriodEnd(text) });
  });
  return links;
}

function findLatestFileLink($, pageUrl, kind) {
  // 'ods' covers every spreadsheet format the offices publish: .ods and,
  // since November 2026, .xlsx. 'cumulative' takes whatever an office
  // publishes for the year to date, including the PDF Beijing switched to in
  // November 2026, and still prefers a spreadsheet when both are offered.
  const patterns =
    kind === 'cumulative'
      ? [/\.(?:ods|xlsx)(\?|$)/i, /\.pdf(\?|$)/i]
      : [kind === 'ods' ? /\.(?:ods|xlsx)(\?|$)/i : /\.pdf(\?|$)/i];
  for (const pattern of patterns) {
    const [first] = fileLinks($, pageUrl, pattern);
    if (first) return first;
  }
  return null;
}

/**
 * Download up to three PDF candidates from a weekly office page and return the
 * one whose own text covers the newest period. Text extraction only: these are
 * text-layer PDFs, and OCR over several candidates would cost minutes.
 */
async function probeNewestPdf($, pageUrl, firstLink, firstBuffer, fetchFile, slug) {
  // Read every PDF candidate on the page. Abuja lists five weekly reports and
  // published the newest one last, so a fixed first-three window missed it.
  const candidates = fileLinks($, pageUrl, /\.pdf(\?|$)/i);
  if (candidates.length < 2) return null;
  let best = null;
  for (const candidate of candidates) {
    const buffer =
      candidate.url === firstLink.url ? firstBuffer : await fetchFile(candidate.url, pageUrl);
    const parsed = await parsePdfReport(buffer, {
      ocr: false,
      slug,
      log: () => {},
      warn: () => {},
    });
    const end = periodEnd(parsed.text);
    if (!best || (end && (!best.end || end > best.end))) {
      best = { link: candidate, buffer, parsed, end };
    }
  }
  return best;
}

export function parseOds(buffer) {
  const rows = readSheetRows(buffer);
  const headerIndex = rows.findIndex((row) =>
    row.some((cell) => /application\s*(number|no|id)/i.test(String(cell)))
  );
  if (headerIndex < 0) throw new Error('Spreadsheet header not found');
  const header = rows[headerIndex];
  const numberCol = header.findIndex((cell) => /application\s*(number|no|id)/i.test(String(cell)));
  const decisionCol = header.findIndex((cell) => /^decision$/i.test(String(cell).trim()));
  if (numberCol < 0 || decisionCol < 0) throw new Error('Spreadsheet columns not found');

  const decisions = [];
  for (let i = headerIndex + 1; i < rows.length; i++) {
    const number = String(rows[i][numberCol] || '').trim();
    const decision = validDecision(rows[i][decisionCol]);
    if (/^\d{6,}$/.test(number) && decision) decisions.push({ number, decision });
  }
  return decisions;
}

function parsePdfText(text) {
  const decisions = [];
  const re = /^\s*(\d{6,})\s+(Approved|Refused)\s*$/gim;
  let match;
  while ((match = re.exec(text))) {
    decisions.push({ number: match[1], decision: match[2] });
  }
  return decisions;
}

async function parsePdf(buffer) {
  const parser = new PDFParse({ data: buffer });
  try {
    const result = await parser.getText();
    return { text: result.text || '', decisions: parsePdfText(result.text || '') };
  } finally {
    await parser.destroy().catch(() => {});
  }
}

/**
 * Parse a weekly PDF, using OCR only when the text layer does not contain
 * enough decision rows and the office is configured for OCR. The OCR
 * implementation is injectable so the fallback can be tested without relying
 * on a system Tesseract binary.
 */
export async function parsePdfReport(buffer, options = {}) {
  const parsed = await parsePdf(buffer);
  const decisions = parsed.decisions;
  const text = parsed.text;

  if (decisions.length >= 10 || !options.ocr) {
    return { decisions, text, note: null, ocrUsed: false, ocrError: null, ocrMetrics: null };
  }

  let ocr = null;
  try {
    ocr = await (options.ocrImpl || ocrPdfBuffer)(buffer);
    const ocrDecisions = parseOcrDecisionText(ocr.text);
    if (ocrDecisions.length < 10) {
      throw new Error(`OCR found only ${ocrDecisions.length} decision rows`);
    }
    const meanConfidence = ocr.confidence == null ? null : Number(ocr.confidence);
    const lowConfidence = meanConfidence != null && (!Number.isFinite(meanConfidence) || meanConfidence < 85);
    if (lowConfidence && !options.allowLowConfidence) {
      throw new Error(`OCR mean confidence ${meanConfidence} is below 85`);
    }
    const decisionConfidence = ocr.decisionConfidence == null ? null : Number(ocr.decisionConfidence);
    const lowDecisionConfidence = decisionConfidence != null && (!Number.isFinite(decisionConfidence) || decisionConfidence < 60);
    if (lowDecisionConfidence && !options.allowLowConfidence) {
      throw new Error(`OCR decision-line confidence ${decisionConfidence} is below 60`);
    }
    const metrics = {
      engine: ocr.engine || 'unknown',
      dpi: ocr.dpi || null,
      pages: ocr.pages || null,
      mean_confidence: meanConfidence,
      decision_confidence: decisionConfidence,
      low_confidence_words: Array.isArray(ocr.lowConfidenceWords) ? ocr.lowConfidenceWords.slice(0, 40) : [],
      low_confidence: Boolean(lowConfidence || lowDecisionConfidence),
    };
    if (options.log) {
      options.log(`[${options.slug || 'pdf'}] OCR extracted ${ocrDecisions.length} decisions with ${ocr.engine}`);
    }
    return {
      decisions: ocrDecisions,
      text: ocr.text || '',
      note: `Scanned PDF extracted with ${ocr.engine} at ${ocr.dpi} DPI (${ocr.pages} pages` +
        `${Number.isFinite(meanConfidence) ? `, mean confidence ${meanConfidence.toFixed(1)}` : ''})` +
        `${metrics.low_confidence ? '; below the automatic-accept threshold and requires review' : ''}.`,
      ocrUsed: true,
      ocrError: null,
      ocrMetrics: metrics
    };
  } catch (error) {
    if (options.warn) options.warn(`[${options.slug || 'pdf'}] OCR failed: ${error.message}`);
    return {
      decisions,
      text,
      note: `The published PDF is scanned; OCR failed: ${error.message}`,
      ocrUsed: false,
      ocrError: error,
      ocrMetrics: ocr ? {
        engine: ocr.engine || 'unknown',
        dpi: ocr.dpi || null,
        pages: ocr.pages || null,
        mean_confidence: ocr.confidence == null ? null : Number(ocr.confidence),
        decision_confidence: ocr.decisionConfidence == null ? null : Number(ocr.decisionConfidence),
        low_confidence_words: Array.isArray(ocr.lowConfidenceWords) ? ocr.lowConfidenceWords.slice(0, 40) : [],
        low_confidence: true,
      } : null
    };
  }
}

export function parseDublin(html) {
  const $ = cheerio.load(html);
  const tables = $('table');
  let decisions = [];
  let queue = [];

  tables.each((index, table) => {
    const firstRow = $(table).find('tr').first().text().replace(/\s+/g, ' ').trim();
    if (/Application\s*Decision/i.test(firstRow)) {
      $(table).find('tr').each((_, tr) => {
        const cells = $(tr).find('td');
        if (cells.length < 2) return;
        const number = $(cells[0]).text().replace(/\s+/g, '').trim();
        const decision = validDecision($(cells[1]).text());
        if (/^\d{6,}$/.test(number) && decision) decisions.push({ number, decision });
      });
    } else if (/Visa type.*applications received/i.test(firstRow)) {
      $(table).find('tr').each((_, tr) => {
        const cells = $(tr).find('td');
        if (cells.length < 2) return;
        const category = $(cells[0]).text().replace(/\s+/g, ' ').trim();
        const received = toISOFromLongDate($(cells[1]).text().replace(/\s+/g, ' ').trim());
        const appeals = cells[2]
          ? toISOFromLongDate($(cells[2]).text().replace(/\s+/g, ' ').trim())
          : null;
        if (category && received) queue.push({ category, applications_received: received, appeals_received: appeals });
      });
    }
  });

  return { decisions, queue };
}

const ZENROWS_API_URL = 'https://api.zenrows.com/v1/';
const ZENROWS_PAGE_SIZE = 10_000;
const ZENROWS_MAX_PAGES = 5;
const ZENROWS_PAGE_ATTEMPTS = 2;
const ZENROWS_TIMEOUT_MS = 240_000;

/**
 * Find the TablePress server-side endpoint in a rendered decisions page.
 *
 * The page has used single-quoted inline JavaScript, double-quoted or
 * JSON-escaped script, HTML-escaped ampersands and relative URLs. Any of them
 * points at the same endpoint; extract the URL without assuming the quote or
 * escaping style, then resolve it against the page URL.
 */
export function findDublinAjaxUrl(html) {
  const text = String(html || '')
    .replace(/\\\//g, '/')
    .replace(/&amp;|&#0?38;/g, '&')
    .replace(/\\u0026/gi, '&');
  const quoted = text.match(/ajax\s*:\s*['"]([^'"]*\/wp-json\/tablepress\/v1\/ssp\/22\?[^'"]+)['"]/i);
  if (quoted) return quoted[1].trim();
  const absolute = text.match(/(?:https?:)?\/\/[^'"\s<>]*\/wp-json\/tablepress\/v1\/ssp\/22\?[^'"\s<>]+/i);
  if (absolute) return absolute[0].trim();
  const relative = text.match(/\/wp-json\/tablepress\/v1\/ssp\/22\?[^'"\s<>]+/i);
  return relative ? relative[0].trim() : '';
}
/** A full Dublin table carries thousands of rows; below this is a partial read. */
export const DUBLIN_FULL_TABLE_FLOOR = 1000;

/** The ZenRows API key from the environment (or a passed env object). */
export function zenrowsApiKey(env = process.env) {
  return String((env && env.ZENROWS_API_KEY) || '').trim();
}

function zenrowsErrorDetail(status, bodyText) {
  try {
    const payload = JSON.parse(bodyText);
    const detail = payload.detail || payload.title || payload.error || payload.message || '';
    const code = payload.code ? ` ${payload.code}` : '';
    return `ZenRows HTTP ${status}${code}${detail ? `: ${detail}` : ''}`;
  } catch {
    const snippet = String(bodyText || '').replace(/\s+/g, ' ').trim().slice(0, 160);
    return `ZenRows HTTP ${status}${snippet ? `: ${snippet}` : ''}`;
  }
}

/** DataTables server-side query for every row from the start offset. */
function dataTablesAllRowsQuery(start, length) {
  const params = new URLSearchParams();
  params.set('draw', '1');
  params.set('start', String(start));
  params.set('length', String(length));
  for (let index = 0; index < 2; index += 1) {
    params.set(`columns[${index}][data]`, String(index));
    params.set(`columns[${index}][name]`, '');
    params.set(`columns[${index}][searchable]`, 'true');
    params.set(`columns[${index}][orderable]`, 'true');
    params.set(`columns[${index}][search][value]`, '');
    params.set(`columns[${index}][search][regex]`, 'false');
  }
  params.set('order[0][column]', '0');
  params.set('order[0][dir]', 'asc');
  params.set('search[value]', '');
  params.set('search[regex]', 'false');
  return params.toString();
}

/**
 * Refuse a ZenRows Dublin table that is not the complete official list.
 *
 * The ZenRows path reads the TablePress endpoint directly, so a partial list
 * would quietly replace thousands of stored rows with a page of ten. The
 * returned row count must equal the endpoint's own recordsTotal, cover the
 * full-table floor, and not suddenly collapse against the stored current
 * report. `--allow-smaller-capture` is the documented override for a real
 * collapse that a person confirmed in a browser.
 */
export function validateZenrowsDublinRows({
  recordsTotal,
  rows,
  previousRows = null,
  allowSmallerCapture = false,
}) {
  const total = Number(recordsTotal);
  if (!Number.isFinite(total) || total <= 0) {
    throw new Error(`ZenRows Dublin table reported no row total (${recordsTotal}).`);
  }
  const returned = Array.isArray(rows) ? rows.length : 0;
  if (returned !== total) {
    throw new Error(
      `ZenRows Dublin table returned ${returned} of ${total} rows; refusing a partial list.`
    );
  }
  if (total < DUBLIN_FULL_TABLE_FLOOR && !allowSmallerCapture) {
    throw new Error(
      `ZenRows Dublin table returned only ${total} rows, fewer than the ` +
        `${DUBLIN_FULL_TABLE_FLOOR} rows a full table carries; refusing a partial list.`
    );
  }
  if (
    Number.isFinite(Number(previousRows)) &&
    Number(previousRows) >= DUBLIN_FULL_TABLE_FLOOR &&
    total < Number(previousRows) * 0.5 &&
    !allowSmallerCapture
  ) {
    throw new Error(
      `ZenRows Dublin table returned ${total} rows against ${previousRows} stored current rows; ` +
        'refusing a partial list.'
    );
  }
  return total;
}

/**
 * Read the full Dublin decisions table through ZenRows.
 *
 * Two API requests are needed on the Free plan (5 credits each):
 *   1. the rendered decisions page, which carries the TablePress endpoint URL
 *      with its fresh request tokens, and
 *   2. that endpoint with a DataTables server-side query for 10,000 rows,
 *      repeated only when the table is larger than one page.
 * The returned JSON rows are written into the page's own decisions table so
 * the existing parser, markers, archive and provenance work unchanged. A page
 * without the endpoint is retried once, and a page that carries the complete
 * table inline is accepted without the second request.
 */
export async function fetchDublinViaZenrows(pageUrl, options = {}) {
  const apiKey = String(options.apiKey || zenrowsApiKey() || '').trim();
  if (!apiKey) throw new Error('ZENROWS_API_KEY is not set');
  const fetchImpl = options.fetchImpl || fetch;
  const apiUrl = options.apiUrl || ZENROWS_API_URL;
  const pageSize = Number(options.pageSize) > 0 ? Number(options.pageSize) : ZENROWS_PAGE_SIZE;
  const maxPages = Number(options.maxPages) > 0 ? Number(options.maxPages) : ZENROWS_MAX_PAGES;
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : ZENROWS_TIMEOUT_MS;
  const capturedAt = new Date(options.now || Date.now()).toISOString();
  const log = options.log === false ? () => {} : options.log || (() => {});

  const requestZenrows = async (targetUrl) => {
    const query = new URLSearchParams({ apikey: apiKey, url: targetUrl, mode: 'auto' });
    let response;
    try {
      response = await fetchImpl(`${apiUrl}?${query.toString()}`, {
        headers: { 'User-Agent': UA, Accept: 'text/html,application/json,*/*' },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new Error(`ZenRows request failed: ${error.message}`);
    }
    const text = await response.text();
    const status = Number(response.status) || 0;
    if (!response.ok) throw new Error(zenrowsErrorDetail(status, text));
    const headerCredits = response.headers && response.headers.get
      ? Number(response.headers.get('x-request-credits'))
      : NaN;
    return { text, credits: Number.isFinite(headerCredits) ? headerCredits : null };
  };

  const pageAttempts = Number(options.pageAttempts) > 0
    ? Number(options.pageAttempts)
    : ZENROWS_PAGE_ATTEMPTS;
  let html = '';
  let ajaxUrl = '';
  let inlineRows = null;
  let pageError = null;
  let credits = 0;
  let requests = 0;
  for (let attempt = 0; attempt < pageAttempts; attempt += 1) {
    const page = await requestZenrows(pageUrl);
    requests += 1;
    if (page.credits != null) credits += page.credits;
    html = page.text;
    if (isChallengePage(htmlTitle(html), html)) {
      pageError = new Error(`ZenRows returned a Cloudflare challenge page for ${pageUrl}`);
      continue;
    }
    const ajaxHref = findDublinAjaxUrl(html);
    if (ajaxHref) {
      ajaxUrl = new URL(ajaxHref, pageUrl).href;
      pageError = null;
      break;
    }
    // A render can return the decisions table inline without the init script
    // that carries the endpoint. Use it only when the inline rows pass the
    // same full-table checks; a page of ten is not the table.
    const inline = parseDublin(html).decisions.map(({ number, decision }) => [number, decision]);
    if (inline.length) {
      try {
        validateZenrowsDublinRows({
          recordsTotal: inline.length,
          rows: inline,
          previousRows: options.previousRows,
          allowSmallerCapture: options.allowSmallerCapture,
        });
        inlineRows = inline;
        pageError = null;
        break;
      } catch (error) {
        pageError = new Error(
          'the ZenRows page HTML has no TablePress AJAX URL and its ' +
            `${inline.length} inline rows are not a full table: ${error.message}`
        );
        continue;
      }
    }
    pageError = new Error('the ZenRows page HTML has no TablePress AJAX URL for the Dublin decisions table');
  }
  if (pageError) throw pageError;
  if (inlineRows) {
    const parsedFromHtml = parseDublin(html).decisions.length;
    if (parsedFromHtml !== inlineRows.length) {
      throw new Error(
        `ZenRows Dublin table HTML parsed ${parsedFromHtml} rows from ${inlineRows.length} ` +
          'inline rows; refusing a partial list.'
      );
    }
    log(
      `dublin zenrows: ${pageUrl} -> ${inlineRows.length} inline rows via ${requests} request(s), ` +
        `${credits || 'unknown'} credits`
    );
    return {
      html,
      recordsTotal: inlineRows.length,
      rows: inlineRows.length,
      credits,
      requests,
      capturedAt,
      mode: 'zenrows',
    };
  }

  const rows = [];
  let recordsTotal = null;
  for (let pageIndex = 0; pageIndex < maxPages; pageIndex += 1) {
    const separator = ajaxUrl.includes('?') ? '&' : '?';
    const part = await requestZenrows(
      `${ajaxUrl}${separator}${dataTablesAllRowsQuery(rows.length, pageSize)}`
    );
    requests += 1;
    if (part.credits != null) credits = (credits ?? 0) + part.credits;
    let payload;
    try {
      payload = JSON.parse(part.text);
    } catch {
      throw new Error(
        `ZenRows TablePress AJAX returned non-JSON: ${String(part.text || '').slice(0, 120)}`
      );
    }
    if (!payload || !Array.isArray(payload.data)) {
      const detail = payload && (payload.error || payload.message)
        ? payload.error || payload.message
        : 'no data array';
      throw new Error(`ZenRows TablePress AJAX refused the request: ${String(detail).slice(0, 160)}`);
    }
    const total = Number(payload.recordsTotal);
    if (!Number.isFinite(total) || total <= 0) {
      throw new Error(`ZenRows Dublin table reported no row total (${payload.recordsTotal}).`);
    }
    if (payload.recordsFiltered != null && Number(payload.recordsFiltered) !== total) {
      throw new Error(
        `ZenRows Dublin table returned ${payload.recordsFiltered} filtered rows of ${total}; ` +
          'refusing a partial list.'
      );
    }
    if (recordsTotal == null) recordsTotal = total;
    else if (total !== recordsTotal) {
      throw new Error(
        `ZenRows Dublin table total changed during paging (${recordsTotal} to ${total}); ` +
          'refusing a partial list.'
      );
    }
    rows.push(...payload.data);
    if (rows.length >= recordsTotal || payload.data.length === 0) break;
  }

  validateZenrowsDublinRows({
    recordsTotal,
    rows,
    previousRows: options.previousRows,
    allowSmallerCapture: options.allowSmallerCapture,
  });

  const parsedRows = [];
  for (const row of rows) {
    const cells = Array.isArray(row) ? row : [row && row[0], row && row[1]];
    const number = String(cells[0] ?? '').replace(/\s+/g, '').trim();
    const decision = validDecision(cells[1]);
    if (/^\d{6,}$/.test(number) && decision) parsedRows.push([number, decision]);
  }
  if (parsedRows.length !== recordsTotal) {
    throw new Error(
      `ZenRows Dublin table parsed ${parsedRows.length} valid decision rows from ` +
        `${recordsTotal} returned rows; refusing a partial list.`
    );
  }

  const $ = cheerio.load(html);
  let table = $('#tablepress-22').first();
  if (!table.length) {
    table = $('table')
      .filter((_, el) => /Application\s*Decision/i.test($(el).find('tr').first().text().replace(/\s+/g, ' ')))
      .first();
  }
  if (!table.length) throw new Error('the ZenRows page HTML has no decisions table to fill');
  const tbody = table.find('tbody').length ? table.find('tbody').first() : table;
  tbody.find('tr').remove();
  for (const [number, decision] of parsedRows) {
    const tr = $('<tr></tr>');
    tr.append($('<td></td>').text(number));
    tr.append($('<td></td>').text(decision));
    tbody.append(tr);
  }
  const info = $('#tablepress-22_info');
  if (info.length) {
    const formatted = parsedRows.length.toLocaleString('en-US');
    info.text(`Showing 1 to ${formatted} of ${formatted} entries`);
  }
  const fullHtml = $.html();
  const parsedFromHtml = parseDublin(fullHtml).decisions.length;
  if (parsedFromHtml !== recordsTotal) {
    throw new Error(
      `ZenRows Dublin table HTML parsed ${parsedFromHtml} rows from ${recordsTotal} ` +
        'returned rows; refusing a partial list.'
    );
  }
  log(
    `dublin zenrows: ${pageUrl} -> ${recordsTotal} rows via ${requests} request(s), ` +
      `${credits ?? 'unknown'} credits`
  );
  return {
    html: fullHtml,
    recordsTotal,
    rows: parsedRows.length,
    credits,
    requests,
    capturedAt,
    mode: 'zenrows',
  };
}

function parseIrpQueue(html) {
  const $ = cheerio.load(html);
  const categories = [];
  $('table').each((_, table) => {
    const header = $(table).find('tr').first().text().replace(/\s+/g, ' ').trim();
    if (!/stamp category.*submission date/i.test(header)) return;
    $(table).find('tr').each((_, tr) => {
      const cells = $(tr).find('td');
      if (cells.length < 2) return;
      const stamp = $(cells[0]).text().replace(/\s+/g, ' ').trim();
      const received = toISOFromDMY($(cells[1]).text().replace(/\s+/g, ' ').trim());
      if (stamp && received) categories.push({ stamp, received_date: received });
    });
  });
  return categories;
}

/* ------------------------------------------------------------------ */
/* Ingestion                                                           */
/* ------------------------------------------------------------------ */

const manifest = readJSON(path.join(DATA, 'data_manifest.json'), { generated_at: null, offices: [] });
const reportIndex = readJSON(path.join(REPORTS, 'index.json'), { offices: {} });
// Normalize older indexes too: repeated checks of one unchanged snapshot
// belong to the same report, not to a new dated page.
for (const [slug, entries] of Object.entries(reportIndex.offices || {})) {
  reportIndex.offices[slug] = distinctReports(entries).slice(0, 100);
}
const manifestBySlug = new Map((manifest.offices || []).map((o) => [o.slug, o]));

// The office pages sit behind a CDN that can serve a copy hours old. A unique
// query string forces an origin fetch so a lagging edge cannot hand this run an
// older file than the one already recorded.
function noCacheUrl(url) {
  const parsed = new URL(url);
  parsed.searchParams.set('_cb', Date.now().toString());
  return parsed.href;
}

/**
 * Recover a page whose live request failed from the Internet Archive.
 *
 * Try the newest crawler capture first because it is cheap; ask Save Page Now
 * only when that capture is missing or cannot replace the stored snapshot.
 * Both paths pass through captureIsNewer, so a blocked run can never rewind
 * the stored data to an older copy.
 */
async function recoverBlockedPage({
  url,
  liveError,
  previous,
  fetchArchived,
  savePageNow: requestSavePageNow,
}) {
  const storedDay = String(previous.report_date || previous.fetched_at || '').slice(0, 10);
  let archived = null;
  let archiveError = null;
  try {
    archived = await fetchArchived(url);
  } catch (archiveFailure) {
    archiveError = archiveFailure;
  }
  const usableArchive = archived && captureIsNewer(archived.capturedAt, previous);
  let saved = null;
  let saveError = null;
  // A crawler capture can be older than the stored snapshot. In that case
  // (or when the index has no capture) ask Save Page Now for a fresh one;
  // never accept an older copy just to make the run succeed.
  if (!usableArchive) {
    try {
      saved = await requestSavePageNow(url);
      if (!captureIsNewer(saved.capturedAt, previous)) {
        saveError = new Error(
          `Save Page Now returned ${saved.capturedAt}, which is not newer than ` +
            `the stored snapshot (${storedDay})`
        );
        saved = null;
      }
    } catch (saveFailure) {
      saveError = saveFailure;
    }
  }
  const chosen = usableArchive ? archived : saved;
  if (!chosen) {
    const archiveReason = archived
      ? `the newest Internet Archive capture ` +
        `(${archived.capturedAt.slice(0, 10)}) is not newer than the stored ` +
        `snapshot (${storedDay})`
      : archiveError
        ? `the Internet Archive lookup failed (${archiveError.message})`
        : 'the Internet Archive has no capture of the page';
    const saveReason = saveError
      ? `; Save Page Now also failed: ${saveError.message}`
      : '';
    throw new Error(`${liveError.message}; ${archiveReason}${saveReason}`);
  }
  const source = usableArchive ? 'Internet Archive' : 'Save Page Now';
  return {
    html: chosen.html,
    capturedAt: chosen.capturedAt,
    note: `The live page returned ${liveError.message}, so this snapshot is the ${source} ` +
      `capture from ${chosen.capturedAt.slice(0, 10)}.`,
  };
}

export async function ingestOffice(slug, config, context = {}) {
  const dataDir = context.dataDir || DATA;
  const manifestState = context.manifest || manifest;
  const reportIndexState = context.reportIndex || reportIndex;
  const manifestBySlugState = context.manifestBySlug || manifestBySlug;
  const fetchPage = context.fetchPage || fetchText;
  const browserPage = context.browserPage || null;
  const fetchFile = context.fetchFile || fetchBuffer;
  const previous = readJSON(path.join(dataDir, `embassy-${slug}.json`), { decisions: [] });
  const fetchArchived = context.fetchArchivedPage || fetchArchivedPage;
  const requestSavePageNow = context.savePageNow || savePageNow;
  const savedPage = context.savedPage || null;
  const savedCapture = savedPage ? { ...savedPage, mode: 'saved-page' } : null;
  const contracts = readJSON(path.join(dataDir, 'source-contracts.json'), null);
  let fetchedAt = savedCapture ? savedCapture.capturedAt : new Date().toISOString();
  let pageResponse;
  let archiveNote = null;
  let browserCapture = null;
  let zenrowsCapture = null;
  let liveError = null;
  let browserError = null;
  if (savedCapture) {
    // A saved copy makes no request at all, but it still must not rewind the
    // snapshot. Re-running the same command, or feeding an older download, is
    // an expected no-op: returning normally keeps the office healthy instead
    // of turning a stale input into a "source unavailable" outage.
    const storedDay = String(previous.report_date || '').slice(0, 10);
    const storedAt = String(previous.fetched_at || '');
    const day = fetchedAt.slice(0, 10);
    const notNewer = Boolean(storedDay) && (
      day < storedDay || (day === storedDay && storedAt && fetchedAt <= storedAt)
    );
    if (notNewer) {
      console.warn(
        `${slug}: saved page capture ${fetchedAt} is not newer than the stored check ` +
          `${storedAt || previous.report_date}; keeping the snapshot.`
      );
      const summary = manifestBySlugState.get(slug) || {
        slug,
        name: config.name,
        source_url: config.page,
        report_date: previous.report_date || null,
        fetched_at: previous.fetched_at || null,
        status: parseOfficeStatus(previous.data_status, 'official'),
        note: previous.note || null,
        capture_mode: previous.capture_mode,
        decisions: Array.isArray(previous.decisions)
          ? previous.decisions.filter((row) => row && row.date === previous.report_date).length
          : 0,
      };
      // main assembles the manifest from this map; a no-op must not drop the
      // office out of it.
      manifestBySlugState.set(slug, summary);
      return summary;
    }
    pageResponse = { text: async () => savedCapture.html };
  } else if (config.kind === 'html') {
    // Existing live read first. A plain HTTP fetch still reads the page when
    // the host answers it; only a Cloudflare challenge (HTTP 403 or challenge
    // markers) sends Dublin to the headless Chromium fallback.
    try {
      const response = await fetchPage(noCacheUrl(config.page));
      const text = await response.text();
      if (isChallengePage(htmlTitle(text), text)) {
        const status = Number(response.status) || 200;
        const cf = response.headers && response.headers.get
          ? response.headers.get('cf-mitigated')
          : '';
        liveError = new Error(
          `HTTP ${status} Cloudflare challenge for ${config.page}` +
            `${cf ? ` (cf-mitigated: ${cf})` : ''}: the response is a challenge page`
        );
      } else {
        pageResponse = {
          status: response.status || 200,
          headers: response.headers,
          text: async () => text,
        };
      }
    } catch (error) {
      liveError = error;
    }
    if (!pageResponse && browserPage && (isChallengeFailure(liveError) || liveError?.status === 403)) {
      try {
        pageResponse = await browserPage(config.page);
      } catch (error) {
        browserError = error;
        console.warn(`${slug}: headless browser read failed: ${error.message}`);
      }
    }
    if (pageResponse && liveError) {
      const renderedHtml = await pageResponse.text();
      if (isChallengePage(htmlTitle(renderedHtml), renderedHtml)) {
        browserError = new Error(
          `HTTP ${pageResponse.status || 403} Cloudflare challenge for ${config.page}: ` +
            'the browser returned a challenge page'
        );
        pageResponse = null;
      } else {
        browserCapture = {
          html: renderedHtml,
          capturedAt: new Date().toISOString(),
          mode: 'browser',
        };
        fetchedAt = browserCapture.capturedAt;
        pageResponse = {
          status: pageResponse.status,
          headers: pageResponse.headers,
          browser: true,
          text: async () => renderedHtml,
        };
        console.warn(`${slug}: headless Chromium render succeeded after the plain fetch was challenged.`);
      }
    }
    let zenrowsError = null;
    const zenrowsKey = String(context.zenrowsKey ?? zenrowsApiKey() ?? '').trim();
    if (!pageResponse && zenrowsKey) {
      // Last live fallback for Dublin: ZenRows reads the rendered page and its
      // TablePress endpoint for the complete table. Only used when the key is
      // set and both the plain fetch and the headless browser failed.
      try {
        const previousCurrentRows = previous.report_date
          ? (Array.isArray(previous.decisions) ? previous.decisions : [])
              .filter((row) => row && row.date === previous.report_date).length
          : 0;
        const fetchZenrows = context.zenrowsPage || ((url) => fetchDublinViaZenrows(url, {
          apiKey: zenrowsKey,
          previousRows: previousCurrentRows,
          allowSmallerCapture: context.allowSmallerCapture,
          fetchImpl: context.fetchImpl,
        }));
        zenrowsCapture = await fetchZenrows(config.page);
        pageResponse = {
          status: 200,
          headers: new Headers({ 'content-type': 'text/html; charset=utf-8' }),
          text: async () => zenrowsCapture.html,
        };
        fetchedAt = zenrowsCapture.capturedAt || fetchedAt;
        console.warn(
          `${slug}: ZenRows fetched the full table (${zenrowsCapture.recordsTotal} rows, ` +
            `${zenrowsCapture.credits ?? 'unknown'} credits) after the plain fetch and headless browser failed.`
        );
      } catch (error) {
        zenrowsError = error;
        console.warn(`${slug}: ZenRows read failed: ${error.message}`);
      }
    }
    if (!pageResponse) {
      // Cloudflare challenges plain requests to irishimmigration.ie. Both the
      // Dublin table and the IRP queue also exist in the Internet Archive, so
      // use the newest usable capture instead - but never one older than the
      // snapshot already stored, or the site would move backwards while the
      // live page stays blocked.
      const failureParts = [liveError ? liveError.message : 'live fetch failed'];
      if (browserError) failureParts.push(`headless browser: ${browserError.message}`);
      if (zenrowsError) failureParts.push(`ZenRows: ${zenrowsError.message}`);
      const failure = new Error(failureParts.join('; '));
      const recovered = await recoverBlockedPage({
        url: config.page,
        liveError: failure,
        previous,
        fetchArchived,
        savePageNow: requestSavePageNow,
      });
      fetchedAt = recovered.capturedAt;
      archiveNote = recovered.note;
      pageResponse = { text: async () => recovered.html };
      console.warn(`${slug}: ${archiveNote}`);
    }
  } else {
    pageResponse = await fetchPage(noCacheUrl(config.page));
  }
  const html = await pageResponse.text();
  const $ = cheerio.load(html);

  let decisions = [];
  let sourceFile = null;
  let reportDate = null;
  let status = 'official';
  let note = null;
  let shortTableNote = null;
  let ocrMetrics = null;
  // Match markers against rendered text: raw HTML puts tags between
  // "Application" and "Decision" in adjacent table cells.
  let sourceText = $('body').text().replace(/\s+/g, ' ');
  let artifactEntry = null;

  if (config.kind === 'html') {
    sourceFile = config.page;
    const parsed = parseDublin(html);
    decisions = parsed.decisions;
    // The official Dublin page is a rolling list of its newest decisions, not a
    // paged full history: its served HTML carries about ten rows and the
    // rendered page a few more. A short read is therefore normal and must not
    // be recorded as a failed source. A read with almost no rows is still a
    // failure, and so is a failed request or a missing table earlier in this
    // function; those keep the office in the error state. The stored archive
    // keeps every earlier row, so the visitor's list does not shrink.
    const storedRows = Array.isArray(previous.decisions) ? previous.decisions.length : 0;
    const capturedRows = new Set(decisions.map((row) => String(row.number))).size;
    // The override is for the documented case where the published table really
    // did collapse and a person confirmed that in a browser.
    if (capturedRows < 5 && !context.allowSmallerCapture) {
      throw new Error(
        `the official Dublin table returned ${capturedRows} decision rows; ` +
        'the page may not have rendered. Check the source in a browser before ingesting.'
      );
    }
    if (capturedRows < storedRows && !zenrowsCapture) {
      shortTableNote =
        `The official table lists its newest ${capturedRows} rows; the tracker keeps ` +
        `${storedRows} stored decisions from earlier reads.`;
    }
    artifactEntry = archiveSourceArtifact({
      dataDir,
      office: slug,
      url: sourceFile,
      buffer: Buffer.from(html, 'utf8'),
      fetchedAt,
      contentType: pageResponse.headers && pageResponse.headers.get
        ? pageResponse.headers.get('content-type') || 'text/html'
        : 'text/html',
    });
    // The Dublin table is a live snapshot; ISD updates it weekly but the page
    // does not expose a report date, so record when we fetched it (or, for an
    // archive capture, when the archive saw it).
    reportDate = fetchedAt.slice(0, 10);
    if (sameDecisionSet(previous.decisions, previous.report_date, decisions)) {
      // The list is unchanged, so this capture is a check, not a new report:
      // keep the stored report date and row dates. This applies to a live or
      // archive read as well as a human-saved page.
      reportDate = previous.report_date;
    }
    sourceFile = config.page;
    if (archiveNote) note = archiveNote;
    if (savedCapture) {
      note = `Human-saved copy of ${config.page}, captured ${fetchedAt}; no live request was made.`;
    }
    if (browserCapture) {
      note = `Headless Chromium render of ${config.page}, captured ${fetchedAt}; ` +
        `the plain HTTP fetch was challenged (${liveError.message}).`;
    }
    if (zenrowsCapture) {
      const reasons = [];
      if (liveError) reasons.push(`the plain HTTP fetch was challenged (${liveError.message})`);
      if (browserError) reasons.push(`headless Chromium failed (${browserError.message})`);
      note = `ZenRows full-table read of ${config.page} (${zenrowsCapture.recordsTotal} rows, ` +
        `${zenrowsCapture.credits ?? 'unknown'} credits), captured ${fetchedAt}` +
        (reasons.length ? `; ${reasons.join('; ')}.` : '.');
    }
    // Keep the archive or saved-page provenance; the short-table sentence adds
    // to it instead of replacing where the rows came from.
    if (shortTableNote) note = note ? `${note} ${shortTableNote}` : shortTableNote;
    if (!decisions.length) throw new Error('Dublin decision table empty');
    const storedQueue = readJSON(path.join(dataDir, 'dublin_queues.json'), {});
    const sameQueue = JSON.stringify(storedQueue.categories) === JSON.stringify(parsed.queue)
      && storedQueue.as_of;
    const queue = {
      as_of: sameQueue ? storedQueue.as_of : fetchedAt.slice(0, 10),
      source_url: DUBLIN_QUEUE_URL,
      categories: parsed.queue,
    };
    writeJSON(path.join(dataDir, 'dublin_queues.json'), queue);
    manifestState.dublin_queue = {
      as_of: queue.as_of,
      source_url: queue.source_url,
      categories: queue.categories.length,
    };
  } else {
    let link = findLatestFileLink($, config.page, config.kind);
    if (!link) throw new Error('No decision file link found');
    assertAcceptedSourceType({ slug, sourceFile: link.url, contracts });
    let buffer = await fetchFile(link.url, config.page);
    let preparedPdf = null;

    // A weekly office may leave a newer week under an older filename or in a
    // second upload, so read the period out of each candidate file and keep
    // the newest rather than trusting the first link on the page.
    if (config.probeCandidates && /\.pdf(\?|$)/i.test(link.url)) {
      const best = await probeNewestPdf($, config.page, link, buffer, fetchFile, slug);
      if (best) {
        link = best.link;
        buffer = best.buffer;
        preparedPdf = best.parsed;
      }
    }

    sourceFile = link.url;
    artifactEntry = archiveSourceArtifact({
      dataDir,
      office: slug,
      url: sourceFile,
      buffer,
      fetchedAt,
      contentType: /\.pdf(\?|$)/i.test(sourceFile) ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const spreadsheet = /\.(?:ods|xlsx)(\?|$)/i.test(sourceFile);

    if (spreadsheet) {
      decisions = parseOds(buffer);
      // Re-read the first rows for the period sentence (cheap, already in memory).
      const rows = readSheetRows(buffer);
      const periodRow = rows.find((row) => row.some((cell) => /decisions?\s+for\s+period/i.test(String(cell))));
      const periodText2 = periodRow ? periodRow.join(' ') : '';
      reportDate = periodEnd(periodText2) || periodEnd(link.text) || fetchedAt.slice(0, 10);
      // Include the decision column so spreadsheet offices can enforce the
      // same approved/refused markers as their PDF counterparts.
      sourceText = rows.map((row) => row.join(' ')).join('\n');
    } else {
      const parsed = preparedPdf || await parsePdfReport(buffer, {
        ocr: Boolean(config.ocr),
        ocrImpl: context.ocrImpl,
        slug,
        log: console.log,
        warn: console.error
      });
      decisions = parsed.decisions;
      ocrMetrics = parsed.ocrMetrics || null;
      const text = parsed.text;
      sourceText = text || html;
      if (parsed.ocrError) {
        status = 'ocr_required';
        note = parsed.note;
      } else if (parsed.ocrUsed) {
        note = parsed.note;
      }

      const contentEnd = periodEnd(text);
      const claimedEnd = link.labelEnd || periodEnd(link.text);
      reportDate = contentEnd || claimedEnd || fetchedAt.slice(0, 10);
      // The office can label an upload with later dates while the file inside
      // still covers the older week (Abuja did this in November 2026). Record
      // the gap instead of presenting the older week as the labelled one.
      if (!note && claimedEnd && contentEnd && claimedEnd > contentEnd) {
        note =
          `The newest upload is labelled up to ${claimedEnd}, but the file itself covers up to ` +
          `${contentEnd}. The office has not published that later week yet.`;
      }
      if (decisions.length < 10) {
        status = 'ocr_required';
        note = note || 'The published PDF is scanned; text extraction found no decision rows. OCR is required.';
      }
    }
  }


  // A human-reviewed OCR capture is an explicit override for the exact bytes.
  // It cannot be inferred from a filename or report date: the SHA-256 ties the
  // reviewed rows to the artifact that produced them.
  const ocrOverrides = readJSON(path.join(dataDir, 'ocr-overrides.json'), { overrides: [] });
  const override = (ocrOverrides.overrides || []).find(
    (candidate) => candidate.office === slug
      && candidate.sha256
      && artifactEntry
      && candidate.sha256 === artifactEntry.sha256
      && candidate.status === 'accepted'
  );
  if (status === 'ocr_required' && override) {
    decisions = Array.isArray(override.decisions) ? override.decisions : decisions;
    status = 'official';
    note = `OCR was reviewed and accepted by ${override.reviewer || 'an operator'} for artifact ${override.sha256.slice(0, 12)}` +
      (override.note ? `: ${override.note}` : '.') +
      ' The automatic confidence gate was overridden for these exact bytes.';
    ocrMetrics = { ...(override.ocr_metrics || {}), reviewed_override: true };
  }

  // Normalize + dedupe (a number may appear twice; last wins).
  const byNumber = new Map();
  for (const row of decisions) {
    const number = String(row.number).replace(/\D/g, '');
    const decision = validDecision(row.decision);
    if (number.length >= 6 && decision) byNumber.set(number, decision);
  }
  const rows = [...byNumber.entries()].map(([number, decision]) => ({
    date: reportDate,
    number,
    decision,
    embassy: slug,
    date_basis: config.kind === 'html' ? 'fetched' : 'report_period_end',
  }));

  if (artifactEntry) {
    annotateSourceArtifact({
      dataDir,
      office: slug,
      sha256: artifactEntry.sha256,
      reportDate,
      sourceChecksum: rows.length ? decisionChecksum(rows) : null,
    });
  }

  // A scanned PDF we could not read must not replace the last good snapshot:
  // writing a zero-decision report would fail checksum verification and block
  // every other office from committing. Keep the previous report instead and
  // surface the OCR status in the manifest.
  if (status === 'ocr_required') {
    const archived = Array.isArray(previous.decisions) ? previous.decisions : [];
    const counts = new Map();
    for (const row of archived) {
      if (!row || !row.date) continue;
      counts.set(row.date, (counts.get(row.date) || 0) + 1);
    }
    const archiveReports = [...counts.entries()]
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([report_date, decisions]) => ({ report_date, decisions }));
    const keptReportDate = previous.report_date || null;
    const keptRows = archived.filter((row) => row.date === keptReportDate);
    const approved = keptRows.filter((row) => row.decision === 'Approved').length;
    const summary = {
      slug,
      name: config.name,
      source_url: config.page,
      source_file: sourceFile,
      source_name: config.official,
      report_date: keptReportDate,
      as_of: fetchedAt.slice(0, 10),
      fetched_at: fetchedAt,
      status,
      note: `${note || 'The published PDF is scanned; OCR is required.'} Kept the previous snapshot.`,
      source_sha256: artifactEntry ? artifactEntry.sha256 : null,
      ocr_metrics: ocrMetrics,
      decisions: keptRows.length,
      archive_decisions: archived.length,
      historical_decisions: Math.max(0, archived.length - keptRows.length),
      archive_reports: archiveReports,
      approved,
      refused: keptRows.length - approved,
      corrections: 0,
      added: 0,
      preserved_from: keptReportDate,
    };
    manifestBySlugState.set(slug, summary);
    console.warn(
      `${slug.padEnd(11)} OCR unavailable - kept report ${keptReportDate || '(none)'} ` +
        `(${archived.length} archived decisions)`
    );
    return summary;
  }

  validateOfficeSource({
    slug,
    config,
    text: sourceText,
    rows,
    reportDate,
    previous,
  });

  const previousDecisions = Array.isArray(previous.decisions) ? previous.decisions : [];
  const previousSameDate = previousDecisions.filter((row) => row && row.date === reportDate).length;
  if (previousSameDate && rows.length < previousSameDate) {
    throw new Error(
      `cumulative regression: ` +
        `${slug} report ${reportDate} has ${rows.length} rows < ${previousSameDate} stored rows; ` +
        `refusing the write`
    );
  }

  const fileRows = config.preserveHistory
    ? mergeDecisionHistory(previous.decisions || [], rows)
    : rows;
  if (fileRows.length < previousDecisions.length) {
    throw new Error(
      `cumulative regression: ${slug} archive would shrink from ` +
        `${previousDecisions.length} to ${fileRows.length} rows; refusing the write`
    );
  }
  const archiveCounts = new Map();
  for (const row of fileRows) {
    if (!row || !row.date) continue;
    archiveCounts.set(row.date, (archiveCounts.get(row.date) || 0) + 1);
  }
  const archiveReports = [...archiveCounts.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([report_date, decisions]) => ({ report_date, decisions }));
  const approved = rows.filter((r) => r.decision === 'Approved').length;
  const diff = diffDecisions(previous.decisions || [], fileRows);
  const officeChecksum = decisionChecksum(fileRows);
  const reportChecksum = decisionChecksum(rows);
  const sameRows = Boolean(previous.checksum === officeChecksum
    && Array.isArray(previous.decisions)
    && previous.decisions.length === fileRows.length
    && JSON.stringify(previous.decisions) === JSON.stringify(fileRows));
  // A saved or browser-rendered copy records when it was captured, even when
  // the rows did not move: otherwise the note would name a time the capture
  // does not carry.
  const activeCaptureMode = zenrowsCapture
    ? 'zenrows'
    : browserCapture
      ? 'browser'
      : savedCapture
        ? 'saved-page'
        : null;
  const recordedCapture = Boolean(savedCapture || browserCapture || zenrowsCapture);
  const stableFetchedAt = sameRows && previous.fetched_at && !recordedCapture
    ? previous.fetched_at
    : fetchedAt;
  const stableAsOf = sameRows && previous.as_of && !recordedCapture
    ? previous.as_of
    : fetchedAt.slice(0, 10);
  const stableNote = sameRows && previous.data_status === status && !recordedCapture ? previous.note : note;

  const officeFile = {
    office: slug,
    name: config.name,
    source_url: config.page,
    source_file: sourceFile,
    source_name: config.official,
    report_date: reportDate,
    as_of: stableAsOf,
    fetched_at: stableFetchedAt,
    data_status: parseOfficeStatus(status),
    date_basis: config.kind === 'html' ? 'fetched' : 'report_period_end',
    note: stableNote,
    ...(activeCaptureMode ? { capture_mode: activeCaptureMode } : {}),
    source_sha256: artifactEntry ? artifactEntry.sha256 : null,
    ocr_metrics: ocrMetrics,
    checksum: officeChecksum,
    decisions: fileRows,
  };
  writeJSON(path.join(dataDir, `embassy-${slug}.json`), officeFile);

  // Provenance / corrections log. A retry of the same report must not churn
  // fetched_at or rewrite an identical entry.
  const entries = reportIndexState.offices[slug] || [];
  const entry = {
    report_date: reportDate,
    fetched_at: stableFetchedAt,
    decisions: rows.length,
    approved,
    refused: rows.length - approved,
    source_file: sourceFile,
    checksum: reportChecksum,
    added: diff.added,
    removed: diff.removed,
    changed: diff.changed.slice(0, 200),
    ...(activeCaptureMode ? { capture_mode: activeCaptureMode } : {}),
  };
  const existingEntry = entries.findIndex((candidate) => candidate.report_date === reportDate);
  if (existingEntry >= 0) {
    const previousEntry = entries[existingEntry];
    const provenanceMoved =
      (previousEntry.capture_mode || null) !== activeCaptureMode ||
      previousEntry.fetched_at !== stableFetchedAt;
    if (previousEntry.checksum !== reportChecksum || previousEntry.decisions !== rows.length || provenanceMoved) {
      entries[existingEntry] = entry;
    }
  } else if (!entries.some((candidate) => reportSignature(candidate) === reportSignature(entry))) {
    // A new date for the same unchanged snapshot is a check, not a report.
    entries.unshift(entry);
  }
  reportIndexState.offices[slug] = distinctReports(entries).slice(0, 100);

  const summary = {
    slug,
    name: config.name,
    source_url: config.page,
    source_file: sourceFile,
    source_name: config.official,
    report_date: reportDate,
    as_of: stableAsOf,
    fetched_at: stableFetchedAt,
    status,
    note: stableNote,
    ...(activeCaptureMode ? { capture_mode: activeCaptureMode } : {}),
    decisions: rows.length,
    archive_decisions: fileRows.length,
    historical_decisions: Math.max(0, fileRows.length - rows.length),
    archive_reports: archiveReports,
    approved,
    refused: rows.length - approved,
    corrections: diff.changed.length,
    added: diff.added,
  };
  manifestBySlugState.set(slug, summary);
  console.log(
    `${slug.padEnd(11)} ${String(rows.length).padStart(6)} current decisions  ` +
      `report ${reportDate}  ${status}` +
      (fileRows.length !== rows.length ? `  ${fileRows.length} archived` : '') +
      (diff.changed.length ? `  ${diff.changed.length} correction(s)` : '')
  );
  return summary;
}

export async function ingestIrpQueue(context = {}) {
  const dataDir = context.dataDir || DATA;
  const manifestState = context.manifest || manifest;
  const fetchPage = context.fetchPage || fetchText;
  const fetchArchived = context.fetchArchivedPage || fetchArchivedPage;
  const requestSavePageNow = context.savePageNow || savePageNow;
  const queuePath = path.join(dataDir, 'irp_queues.json');
  const storedQueue = readJSON(queuePath, {});
  const previous = {
    report_date: storedQueue.as_of || null,
    // Older queue files only recorded the day. Treat midnight as the stored
    // check so a same-day capture can still refresh the snapshot while an
    // earlier day cannot rewind it.
    fetched_at: storedQueue.fetched_at ||
      (storedQueue.as_of ? `${storedQueue.as_of}T00:00:00.000Z` : ''),
  };
  let html;
  let capturedAt = null;
  try {
    html = await (await fetchPage(IRP_QUEUE_URL)).text();
  } catch (error) {
    const recovered = await recoverBlockedPage({
      url: IRP_QUEUE_URL,
      liveError: error,
      previous,
      fetchArchived,
      savePageNow: requestSavePageNow,
    });
    html = recovered.html;
    capturedAt = recovered.capturedAt;
    console.warn(`irp-queue: ${recovered.note}`);
  }
  const categories = parseIrpQueue(html);
  if (!categories.length) throw new Error('IRP queue table empty');
  const sameQueue = JSON.stringify(storedQueue.categories) === JSON.stringify(categories)
    && storedQueue.as_of;
  // Keep the report date stable when the rows did not move, but persist a
  // newer capture time so a later read cannot accept an older same-day copy.
  const asOf = sameQueue
    ? storedQueue.as_of
    : capturedAt ? capturedAt.slice(0, 10) : todayISO();
  const fetchedAt = sameQueue
    ? capturedAt || storedQueue.fetched_at || null
    : capturedAt || new Date().toISOString();
  const file = {
    as_of: asOf,
    source_url: IRP_QUEUE_URL,
    categories,
  };
  if (fetchedAt) file.fetched_at = fetchedAt;
  writeJSON(queuePath, file);
  manifestState.irp_queue = {
    as_of: file.as_of,
    source_url: file.source_url,
    categories: categories.length,
  };
  console.log(`irp-queue   ${String(categories.length).padStart(6)} categories  as of ${file.as_of}`);
}

/**
 * Record a failed refresh for one office.
 *
 * The record describes the data still published, so the previous `as_of`,
 * `fetched_at` and `report_date` stay untouched: stamping today's date here
 * made Dublin claim data as of the failed attempt while its snapshot was a
 * week old, the only office in the manifest where the two disagreed.
 */
export function markOfficeFailed({ manifestBySlug, slug, config, error }) {
  const note = String((error && error.message) || error);
  const previous = manifestBySlug.get(slug) || { slug, name: config.name, source_url: config.page };
  manifestBySlug.set(slug, { ...previous, status: 'error', note });
  return { blocked: isBlockedSourceNote(note), note };
}

async function main() {
  ensureDir(DATA);
  ensureDir(REPORTS);

  if (capturedAtArg && !savedPagePath) {
    throw new Error('--captured-at only applies with --saved-page.');
  }
  // --allow-smaller-capture is not tied to --saved-page: the shrink guard covers
  // a live read and an archive capture too, so a real collapse needs the same
  // explicit override on those paths.
  const capture = savedPagePath
    ? resolveSavedPage({ slug: only, file: savedPagePath, capturedAt: capturedAtArg })
    : null;
  const savedHtml = capture ? fs.readFileSync(savedPagePath, 'utf8') : null;

  const targets = only ? [[only, OFFICES[only]]] : Object.entries(OFFICES);
  let hadError = false;
  for (const [slug, config] of targets) {
    if (!config) throw new Error(`Unknown office: ${slug}`);
    try {
      const browserPage = !capture && config.kind === 'html'
        ? (url) => renderPageWithBrowser(url)
        : null;
      await ingestOffice(slug, config, capture
        ? { savedPage: { html: savedHtml, capturedAt: capture.capturedAt }, allowSmallerCapture }
        : { allowSmallerCapture, ...(browserPage ? { browserPage } : {}) });
    } catch (error) {
      if (capture) {
        // A bad saved file is an operator error, not a source outage: fail the
        // command without rewriting the office's published health.
        throw error;
      }
      const { blocked, note } = markOfficeFailed({ manifestBySlug, slug, config, error });
      console.error(`${slug}: ${note}`);
      // Keep writing the other offices. A source that blocked us is a gap the
      // manifest and the status page already show; only a real ingest failure
      // makes the run exit non-zero. The gate re-checks the data either way.
      console.log(`::warning::${slug} could not be refreshed: ${note}`);
      if (!blocked) hadError = true;
      if (!only) continue;
    }
  }

  if (!only) {
    try {
      await ingestIrpQueue();
    } catch (error) {
      console.error(`irp-queue: ${error.message}`);
    }
  }

  const beforeState = JSON.stringify({ offices: manifest.offices, irp_queue: manifest.irp_queue });
  manifest.offices = Object.keys(OFFICES)
    .map((slug) => manifestBySlug.get(slug))
    .filter(Boolean);
  const afterState = JSON.stringify({ offices: manifest.offices, irp_queue: manifest.irp_queue });
  // A no-op run keeps the previous generation timestamp, so the manifest is
  // byte-identical and a scheduled rerun creates no commit.
  if (beforeState !== afterState || !manifest.generated_at) {
    manifest.generated_at = new Date().toISOString();
  }
  writeJSON(path.join(DATA, 'data_manifest.json'), manifest);
  writeJSON(path.join(REPORTS, 'index.json'), reportIndex);

  console.log(`\nWrote data/data_manifest.json and data/reports/index.json`);
  if (hadError) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
