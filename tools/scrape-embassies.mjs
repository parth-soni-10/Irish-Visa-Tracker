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
 * challenge. When that happens the Dublin table and the IRP queue fall back to
 * the newest Internet Archive capture, and only when that capture is newer
 * than the snapshot already stored.
 *
 * It also records provenance (report date, source file, checksum, change log)
 * in data/data_manifest.json + data/reports/index.json, and scrapes the Dublin
 * visa queue and the IRP renewal queue.
 *
 * Usage:
 *   node tools/scrape-embassies.mjs
 *   node tools/scrape-embassies.mjs --office dublin
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import * as cheerio from 'cheerio';
import XLSX from 'xlsx';
import { PDFParse } from 'pdf-parse';
import { ocrPdfBuffer, parseOcrDecisionText } from './ankara-ocr.mjs';
import { decisionChecksum } from './embassy-checksum.mjs';
import { mergeDecisionHistory } from './decision-history.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'data');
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

const DUBLIN_QUEUE_URL =
  'https://www.irishimmigration.ie/visa-decisions/';
const IRP_QUEUE_URL =
  'https://www.irishimmigration.ie/registering-your-immigration-permission/how-to-renew-your-current-permission/renewing-your-registration-permission-if-you-live-in-the-republic-of-ireland/';

const WAYBACK_CDX_URL = 'https://web.archive.org/cdx/search/cdx';
const WAYBACK_SNAPSHOT_URL = 'https://web.archive.org/web/';

const args = process.argv.slice(2);
const only = args.includes('--office') ? args[args.indexOf('--office') + 1] : null;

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
  fs.writeFileSync(file, JSON.stringify(value, null, 2).replace(/\n/g, newline) + newline);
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
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res;
}

async function fetchBuffer(url, referer) {
  const res = await fetchText(url, referer);
  return Buffer.from(await res.arrayBuffer());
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

function validDecision(value) {
  const v = String(value || '').trim().toLowerCase();
  if (v === 'approved' || v === 'granted') return 'Approved';
  if (v === 'refused' || v === 'rejected') return 'Refused';
  return null;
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
  const candidates = fileLinks($, pageUrl, /\.pdf(\?|$)/i).slice(0, 3);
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

function parseOds(buffer) {
  const wb = XLSX.read(buffer, { type: 'buffer' });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' });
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
    return { decisions, text, note: null, ocrUsed: false, ocrError: null };
  }

  try {
    const ocr = await (options.ocrImpl || ocrPdfBuffer)(buffer);
    const ocrDecisions = parseOcrDecisionText(ocr.text);
    if (ocrDecisions.length < 10) {
      throw new Error(`OCR found only ${ocrDecisions.length} decision rows`);
    }
    if (options.log) {
      options.log(`[${options.slug || 'pdf'}] OCR extracted ${ocrDecisions.length} decisions with ${ocr.engine}`);
    }
    return {
      decisions: ocrDecisions,
      text: ocr.text || '',
      note: `Scanned PDF extracted with ${ocr.engine} at ${ocr.dpi} DPI (${ocr.pages} pages).`,
      ocrUsed: true,
      ocrError: null
    };
  } catch (error) {
    if (options.warn) options.warn(`[${options.slug || 'pdf'}] OCR failed: ${error.message}`);
    return {
      decisions,
      text,
      note: `The published PDF is scanned; OCR failed: ${error.message}`,
      ocrUsed: false,
      ocrError: error
    };
  }
}

function parseDublin(html) {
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
const manifestBySlug = new Map((manifest.offices || []).map((o) => [o.slug, o]));

// The office pages sit behind a CDN that can serve a copy hours old. A unique
// query string forces an origin fetch so a lagging edge cannot hand this run an
// older file than the one already recorded.
function noCacheUrl(url) {
  const parsed = new URL(url);
  parsed.searchParams.set('_cb', Date.now().toString());
  return parsed.href;
}

export async function ingestOffice(slug, config, context = {}) {
  const dataDir = context.dataDir || DATA;
  const manifestState = context.manifest || manifest;
  const reportIndexState = context.reportIndex || reportIndex;
  const manifestBySlugState = context.manifestBySlug || manifestBySlug;
  const fetchPage = context.fetchPage || fetchText;
  const fetchFile = context.fetchFile || fetchBuffer;
  const previous = readJSON(path.join(dataDir, `embassy-${slug}.json`), { decisions: [] });
  const fetchArchived = context.fetchArchivedPage || fetchArchivedPage;
  let fetchedAt = new Date().toISOString();
  let pageResponse;
  let archiveNote = null;
  try {
    pageResponse = await fetchPage(noCacheUrl(config.page));
  } catch (error) {
    // Cloudflare now challenges every plain request to irishimmigration.ie. The
    // Dublin table is also in the Internet Archive, so use the newest capture
    // instead - but never one older than the snapshot already stored, or the
    // site would move backwards while the live page stays blocked.
    if (config.kind !== 'html') throw error;
    const archived = await fetchArchived(config.page);
    if (!archived) throw error;
    if (previous.fetched_at && archived.capturedAt <= previous.fetched_at) {
      throw new Error(
        `${error.message}; the newest Internet Archive capture ` +
          `(${archived.capturedAt.slice(0, 10)}) is not newer than the stored ` +
          `snapshot (${String(previous.fetched_at).slice(0, 10)})`
      );
    }
    fetchedAt = archived.capturedAt;
    archiveNote =
      `The live page returned ${error.message}, so this snapshot is the ` +
      `Internet Archive capture from ${archived.capturedAt.slice(0, 10)}.`;
    pageResponse = { text: async () => archived.html };
    console.warn(`${slug}: ${archiveNote}`);
  }
  const html = await pageResponse.text();
  const $ = cheerio.load(html);

  let decisions = [];
  let sourceFile = null;
  let reportDate = null;
  let status = 'official';
  let note = null;

  if (config.kind === 'html') {
    const parsed = parseDublin(html);
    decisions = parsed.decisions;
    // The Dublin table is a live snapshot; ISD updates it weekly but the page
    // does not expose a report date, so record when we fetched it (or, for an
    // archive capture, when the archive saw it).
    reportDate = fetchedAt.slice(0, 10);
    sourceFile = config.page;
    if (archiveNote) note = archiveNote;
    if (!decisions.length) throw new Error('Dublin decision table empty');
    const queue = {
      as_of: fetchedAt.slice(0, 10),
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
    const spreadsheet = /\.(?:ods|xlsx)(\?|$)/i.test(sourceFile);

    if (spreadsheet) {
      decisions = parseOds(buffer);
      // Re-read the first rows for the period sentence (cheap, already in memory).
      const wb = XLSX.read(buffer, { type: 'buffer' });
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false, defval: '' });
      const periodRow = rows.find((row) => row.some((cell) => /decisions?\s+for\s+period/i.test(String(cell))));
      const periodText2 = periodRow ? periodRow.join(' ') : '';
      reportDate = periodEnd(periodText2) || periodEnd(link.text) || fetchedAt.slice(0, 10);
    } else {
      const parsed = preparedPdf || await parsePdfReport(buffer, {
        ocr: Boolean(config.ocr),
        ocrImpl: context.ocrImpl,
        slug,
        log: console.log,
        warn: console.error
      });
      decisions = parsed.decisions;
      const text = parsed.text;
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

  // A scanned PDF we could not read must not replace the last good snapshot:
  // writing a zero-decision report would fail checksum verification and block
  // every other office from committing. Keep the previous report instead and
  // surface the OCR status in the manifest.
  if (!rows.length && status === 'ocr_required') {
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

  const fileRows = config.preserveHistory
    ? mergeDecisionHistory(previous.decisions || [], rows)
    : rows;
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

  const officeFile = {
    office: slug,
    name: config.name,
    source_url: config.page,
    source_file: sourceFile,
    source_name: config.official,
    report_date: reportDate,
    as_of: fetchedAt.slice(0, 10),
    fetched_at: fetchedAt,
    data_status: status,
    date_basis: config.kind === 'html' ? 'fetched' : 'report_period_end',
    note,
    checksum: officeChecksum,
    decisions: fileRows,
  };
  writeJSON(path.join(dataDir, `embassy-${slug}.json`), officeFile);

  // Provenance / corrections log.
  const entries = reportIndexState.offices[slug] || [];
  const entry = {
    report_date: reportDate,
    fetched_at: fetchedAt,
    decisions: rows.length,
    approved,
    refused: rows.length - approved,
    source_file: sourceFile,
    checksum: reportChecksum,
    added: diff.added,
    removed: diff.removed,
    changed: diff.changed.slice(0, 200),
  };
  const existingEntry = entries.findIndex((candidate) => candidate.report_date === reportDate);
  if (existingEntry >= 0) entries[existingEntry] = entry;
  else entries.unshift(entry);
  reportIndexState.offices[slug] = entries.slice(0, 100);

  const summary = {
    slug,
    name: config.name,
    source_url: config.page,
    source_file: sourceFile,
    source_name: config.official,
    report_date: reportDate,
    as_of: fetchedAt.slice(0, 10),
    fetched_at: fetchedAt,
    status,
    note,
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

async function ingestIrpQueue(fetchArchived = fetchArchivedPage) {
  let html;
  let asOf = todayISO();
  try {
    html = await (await fetchText(IRP_QUEUE_URL)).text();
  } catch (error) {
    const archived = await fetchArchived(IRP_QUEUE_URL);
    if (!archived) throw error;
    const stored = readJSON(path.join(DATA, 'irp_queues.json'), {});
    if (stored.as_of && archived.capturedAt.slice(0, 10) <= stored.as_of) throw error;
    html = archived.html;
    asOf = archived.capturedAt.slice(0, 10);
    console.warn(`irp-queue: ${error.message}; used the capture from ${asOf}.`);
  }
  const categories = parseIrpQueue(html);
  if (!categories.length) throw new Error('IRP queue table empty');
  const file = {
    as_of: asOf,
    source_url: IRP_QUEUE_URL,
    categories,
  };
  writeJSON(path.join(DATA, 'irp_queues.json'), file);
  manifest.irp_queue = {
    as_of: file.as_of,
    source_url: file.source_url,
    categories: categories.length,
  };
  console.log(`irp-queue   ${String(categories.length).padStart(6)} categories  as of ${file.as_of}`);
}

async function main() {
  ensureDir(DATA);
  ensureDir(REPORTS);

  const targets = only ? [[only, OFFICES[only]]] : Object.entries(OFFICES);
  for (const [slug, config] of targets) {
    if (!config) throw new Error(`Unknown office: ${slug}`);
    try {
      await ingestOffice(slug, config);
    } catch (error) {
      const previous = manifestBySlug.get(slug) || { slug, name: config.name, source_url: config.page };
      manifestBySlug.set(slug, {
        ...previous,
        status: 'error',
        note: String(error.message || error),
        as_of: todayISO(),
      });
      console.error(`${slug}: ${error.message}`);
      // Keep the run green so the other offices still commit, but make the
      // stale office an annotation instead of a line in a long log.
      console.log(`::warning::${slug} could not be refreshed: ${error.message}`);
      if (!only) continue;
      process.exitCode = 1;
    }
  }

  if (!only) {
    try {
      await ingestIrpQueue();
    } catch (error) {
      console.error(`irp-queue: ${error.message}`);
    }
  }

  manifest.generated_at = new Date().toISOString();
  manifest.offices = Object.keys(OFFICES)
    .map((slug) => manifestBySlug.get(slug))
    .filter(Boolean);
  writeJSON(path.join(DATA, 'data_manifest.json'), manifest);
  writeJSON(path.join(REPORTS, 'index.json'), reportIndex);

  console.log(`\nWrote data/data_manifest.json and data/reports/index.json`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
