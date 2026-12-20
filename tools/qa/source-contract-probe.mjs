#!/usr/bin/env node
/**
 * Read-only daily source-contract probe.
 *
 * It fetches each office page and newest file, parses the shape (not the
 * published data), and compares it with data/source-contracts.json. A missing
 * marker, a changed content type, a smaller-than-minimum file, or a report
 * date that moved backwards raises an alert and a GitHub issue. It never
 * writes office data. `--accept` updates the baseline after a human review.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as cheerio from 'cheerio';
import { readSheetRows } from '../data/xlsx-isolate.mjs';

import {
  fetchArchivedPage,
  parseDublin,
  parseOds,
  parsePdfReport,
} from '../data/scrape-embassies.mjs';
import { writeJSONIfChanged } from '../build/write-json.mjs';

export const ROOT = path.resolve(
  process.env.SOURCE_CONTRACT_ROOT || path.join(path.dirname(fileURLToPath(import.meta.url)), '../..')
);
const DATA = path.join(ROOT, 'data');
const CONTRACT_FILE = path.join(DATA, 'source-contracts.json');
const STATUS_FILE = path.join(DATA, 'source-contract-status.json');

function isUnavailableMessage(message) {
  return /\bHTTP (?:403|404|429|503)\b/.test(message) ||
    /\b(?:fetch failed|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNRESET|socket hang up)\b/i.test(message);
}
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const MONTHS = ['january','february','march','april','may','june','july','august','september','october','november','december'];

function readJSON(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function absolute(href, pageUrl) {
  try {
    return new URL(href, pageUrl).toString();
  } catch {
    return null;
  }
}

function findFileLink(html, pageUrl, parser) {
  const $ = cheerio.load(html);
  const patterns = parser === 'pdf-weekly'
    ? [/\.pdf(\?|$)/i]
    : parser === 'ods-cumulative'
      ? [/\.(?:ods|xlsx)(\?|$)/i, /\.pdf(\?|$)/i]
      : [];
  for (const pattern of patterns) {
    const anchor = $('a').toArray().find((el) => pattern.test($(el).attr('href') || ''));
    if (anchor) {
      const url = absolute($(anchor).attr('href'), pageUrl);
      const label = $(anchor).text().replace(/\s+/g, ' ').trim();
      if (url) return { url, label };
    }
  }
  return null;
}

function lastLongDate(text) {
  const value = String(text || '');
  const numeric = [...value.matchAll(/\b(\d{1,2})[\/.\-](\d{1,2})[\/.\-](20\d{2})\b/g)];
  if (numeric.length) {
    const [, day, month, year] = numeric[numeric.length - 1];
    if (Number(month) >= 1 && Number(month) <= 12) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }
  const matches = [...value.matchAll(/(\d{1,2})\s+([A-Za-z]{3,9})\s+(20\d{2})/g)];
  if (!matches.length) return null;
  const [, day, monthName, year] = matches[matches.length - 1];
  const month = MONTHS.indexOf(monthName.toLowerCase()) + 1;
  if (!month) return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

async function fetchPage(url) {
  const response = await fetch(url, {
    headers: { 'User-Agent': UA, 'Cache-Control': 'no-cache' },
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return { html: await response.text(), status: response.status, contentType: response.headers.get('content-type') };
}

async function fetchFile(url) {
  const response = await fetch(url, { headers: { 'User-Agent': UA, 'Cache-Control': 'no-cache' } });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return {
    buffer: Buffer.from(await response.arrayBuffer()),
    status: response.status,
    contentType: response.headers.get('content-type'),
  };
}

async function shapeFor({ office, config, pageResult, fileResult, fileUrl, pageUrl }) {
  const parser = config.parser;
  let rows = [];
  let text = '';
  let reportDate = null;
  let fileExtension = null;
  let ocrRequired = false;
  if (parser === 'html-paginated') {
    rows = parseDublin(pageResult.html).decisions;
    // Markers are written against the rendered table text; raw HTML puts
    // tags between "Application" and "Decision" in separate cells.
    text = cheerio.load(pageResult.html)('body').text().replace(/\s+/g, ' ');
    reportDate = null;
  } else {
    fileExtension = path.extname(new URL(fileUrl).pathname).toLowerCase();
    if (fileExtension === '.pdf') {
      // Do not let a probe turn into an OCR job unless the office is known to
      // publish a scanned file; in that case the OCR result is the contract.
      const parsed = await parsePdfReport(fileResult.buffer, {
        ocr: Boolean(config.ocr),
        slug: office,
        warn: (message) => console.error(message),
      });
      rows = parsed.decisions;
      text = parsed.text || '';
      ocrRequired = Boolean(parsed.ocrError);
      reportDate = lastLongDate(text);
    } else {
      rows = parseOds(fileResult.buffer);
      const sheetRows = readSheetRows(fileResult.buffer);
      text = sheetRows.map((row) => row.join(' ')).join('\n');
      reportDate = lastLongDate(text);
    }
  }
  return {
    page_url: pageUrl,
    file_url: fileUrl,
    page_status: pageResult.status,
    page_note: pageResult.note || null,
    content_type: fileResult.contentType || null,
    file_extension: fileExtension,
    bytes: fileResult.buffer.length,
    sha256: crypto.createHash('sha256').update(fileResult.buffer).digest('hex'),
    rows: ocrRequired ? null : rows.length,
    ocr_required: ocrRequired,
    report_date: reportDate,
    text,
  };
}

/**
 * The media type without its parameters.
 *
 * `text/html` and `text/html; charset=UTF-8` are the same type, and a server
 * that starts sending the charset is not a contract change. The office PDF and
 * ODS files are compared the same way: `application/pdf` with or without a
 * `charset` parameter is one type.
 */
export function mediaType(value) {
  return String(value || '').split(';')[0].trim().toLowerCase();
}

export function violationsFor(office, config, current, previous, accept = false) {
  const violations = [];
  const changes = [];
  if (!current) return { violations, changes };
  if (current.page_status !== 200) violations.push(`${office}: page HTTP ${current.page_status}`);
  if (current.rows != null && current.rows < Number(config.minRows || 0)) {
    violations.push(`${office}: ${current.rows} rows < minimum ${config.minRows}`);
  }
  if (current.ocr_required) return { violations, changes };
  for (const marker of config.requiredMarkers || []) {
    let expression;
    try {
      expression = new RegExp(marker, 'i');
    } catch {
      violations.push(`${office}: invalid marker ${marker}`);
      continue;
    }
    if (!expression.test(current.text)) violations.push(`${office}: missing marker ${marker}`);
  }
  if (previous) {
    // A reviewed accept may clear a file-type or MIME-type transition; the
    // row, marker and report-date guards below still have to pass. An office
    // can also declare several accepted extensions when its official page
    // alternates between equivalent spreadsheet formats (New Delhi .ods and
    // .xlsx): that transition is content drift, not a structural change.
    const acceptedExtensions = new Set(
      (Array.isArray(config.acceptedExtensions) ? config.acceptedExtensions : [])
        .map((extension) => String(extension || '').toLowerCase())
        .filter(Boolean),
    );
    const extensionChanged = Boolean(
      previous.file_extension && current.file_extension && previous.file_extension !== current.file_extension,
    );
    const acceptedExtensionTransition = extensionChanged
      && acceptedExtensions.has(String(previous.file_extension).toLowerCase())
      && acceptedExtensions.has(String(current.file_extension).toLowerCase());
    if (!accept && extensionChanged && !acceptedExtensionTransition) {
      violations.push(`${office}: file type changed from ${previous.file_extension} to ${current.file_extension}`);
    } else if (extensionChanged) {
      changes.push(`${office}: file type ${previous.file_extension} -> ${current.file_extension}`);
    }
    if (previous.content_type && current.content_type && previous.content_type !== current.content_type) {
      const typeChanged = mediaType(previous.content_type) !== mediaType(current.content_type);
      if (typeChanged && !accept && !acceptedExtensionTransition) {
        violations.push(`${office}: content type changed from ${previous.content_type} to ${current.content_type}`);
      } else if (typeChanged) {
        changes.push(`${office}: content type ${previous.content_type} -> ${current.content_type}`);
      } else {
        // Same type, different parameters: record it, never fail on it.
        changes.push(`${office}: content type parameters ${previous.content_type} -> ${current.content_type}`);
      }
    }
    if (previous.report_date && current.report_date && current.report_date < previous.report_date) {
      violations.push(`${office}: report date moved backwards from ${previous.report_date} to ${current.report_date}`);
    }
    if (previous.sha256 && previous.sha256 !== current.sha256) changes.push(`${office}: sha256`);
    if (previous.bytes !== current.bytes) changes.push(`${office}: bytes ${previous.bytes} -> ${current.bytes}`);
    if (previous.rows !== current.rows) changes.push(`${office}: rows ${previous.rows} -> ${current.rows}`);
  }
  return { violations, changes };
}

async function ensureIssue(title, body) {
  const token = process.env.GITHUB_TOKEN;
  const repository = process.env.GITHUB_REPOSITORY;
  if (!token || !repository) return;
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'Irish-Visa-Tracker-Contract-Probe',
  };
  const base = `https://api.github.com/repos/${repository}`;
  const owner = String(process.env.CONTRACT_OWNER || '').trim();
  const issues = await fetch(`${base}/issues?state=open&per_page=100`, { headers });
  if (!issues.ok) return;
  const existing = (await issues.json()).find((issue) => issue && issue.title === title);
  if (existing) {
    await fetch(`${base}/issues/${existing.number}/comments`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ body }),
    });
    return;
  }
  await fetch(`${base}/issues`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title,
      body,
      labels: ['source-contract'],
      ...(owner ? { assignees: [owner] } : {}),
    }),
  });
}

async function main() {
  const config = readJSON(path.join(ROOT, 'embassy-config.json'), { embassies: [] });
  const baseline = readJSON(CONTRACT_FILE, { offices: {} });
  const accept = process.argv.includes('--accept');
  const officeArg = process.argv.find((arg) => arg === '--office' || arg.startsWith('--office='));
  const onlyOffice = officeArg
    ? (officeArg.includes('=') ? officeArg.slice(officeArg.indexOf('=') + 1) : String(process.argv[process.argv.indexOf(officeArg) + 1] || '')).trim()
    : '';
  if (officeArg && !onlyOffice) {
    console.error('--office requires a slug.');
    process.exitCode = 2;
    return;
  }
  if (onlyOffice && !accept) {
    console.error('--office requires --accept.');
    process.exitCode = 2;
    return;
  }
  if (onlyOffice && !(config.embassies || []).some((office) => office.enabled && office.slug === onlyOffice)) {
    console.error(`Unknown or disabled office: ${onlyOffice}`);
    process.exitCode = 2;
    return;
  }
  const reviewBy = String(process.env.CONTRACT_REVIEWER || '').trim();
  const reviewReason = String(process.env.CONTRACT_REVIEW_REASON || '').trim();
  const current = {};
  const violations = [];
  const changes = [];
  const baselineMissing = [];
  // An office whose live page and archive copy are both unreachable (a
  // Cloudflare block, a 429 from the archive) is an upstream condition, not a
  // contract change. Record one source record per office, then derive the
  // warning text and slug set from it so the two cannot drift. Keep the OCR
  // set too: accepting a contract while an office is blocked or needs OCR
  // must carry its previous entry forward, never silently erase it.
  const blockedSources = [];
  const ocrRequiredSlugs = new Set();

  for (const office of config.embassies || []) {
    if (!office.enabled) continue;
    const slug = office.slug;
    let pageResult;
    try {
      pageResult = await fetchPage(office.url);
    } catch (error) {
      try {
        const archived = await fetchArchivedPage(office.url);
        if (!archived) throw error;
        pageResult = {
          html: archived.html,
          status: 200,
          contentType: 'text/html',
          note: `archive ${archived.capturedAt}`,
        };
      } catch (fallbackError) {
        blockedSources.push({
          slug,
          message: `page unavailable (${error.message}; ${fallbackError.message})`,
        });
        continue;
      }
    }
    let fileResult;
    let fileUrl = office.url;
    try {
      if (office.parser === 'html-paginated') {
        fileResult = {
          buffer: Buffer.from(pageResult.html, 'utf8'),
          status: pageResult.status,
          contentType: pageResult.contentType || 'text/html',
        };
      } else {
        const link = findFileLink(pageResult.html, office.url, office.parser);
        if (!link) throw new Error('newest file link not found');
        fileUrl = link.url;
        fileResult = await fetchFile(fileUrl);
      }
      const shape = await shapeFor({ office: slug, config: office, pageResult, fileResult, fileUrl, pageUrl: office.url });
      current[slug] = shape;
      if (shape.ocr_required) ocrRequiredSlugs.add(slug);
      const result = violationsFor(
        slug,
        office,
        shape,
        baseline.offices && baseline.offices[slug],
        acceptsForOffice(accept, onlyOffice, slug),
      );
      violations.push(...result.violations);
      changes.push(...result.changes);
      const previous = baseline.offices && baseline.offices[slug];
      if (!previous || !previous.sha256) {
        baselineMissing.push(slug);
      }
      console.log(
        `${slug.padEnd(11)} ${shape.rows} rows, ${shape.bytes} bytes, ` +
          `${shape.content_type || 'unknown type'}, report ${shape.report_date || '(none)'}`
      );
    } catch (error) {
      const message = String(error && error.message ? error.message : error);
      if (isUnavailableMessage(message)) {
        blockedSources.push({ slug, message: `source unavailable (${message})` });
      } else {
        violations.push(`${slug}: source fetch/parse failed (${message})`);
      }
    }
  }

  const blocked = blockedSources.map(({ slug, message }) => `${slug}: ${message}`);
  const sourceFallbacks = Object.entries(current)
    .filter(([, shape]) => shape.page_note)
    .map(([slug, shape]) => `${slug}: ${shape.page_note}`);
  const blockedSlugs = new Set(blockedSources.map(({ slug }) => slug));
  if (blocked.length) {
    console.warn(`Blocked sources (not contract failures): ${blocked.join(', ')}`);
  }
  if (changes.length) {
    console.log(`Content changes (not failures): ${changes.join(', ')}`);
  }
  if (!accept && baselineMissing.length) {
    violations.push(`${baselineMissing.join(', ')}: no accepted contract baseline (review and run --accept)`);
  }
  if (violations.length) {
    const title = 'Source contract probe found a structural change';
    const body = [
      'The daily source-contract probe found a shape change that needs review:',
      '',
      ...violations.map((violation) => `- ${violation}`),
      '',
      'A content-only change is logged below, not treated as a failure:',
      ...(changes.length ? changes.map((change) => `- ${change}`) : ['- none']),
      '',
      'After confirming the official file is valid, set CONTRACT_REVIEWER and CONTRACT_REVIEW_REASON and run `node tools/qa/source-contract-probe.mjs --accept`.',
    ].join('\n');
    console.error(body);
    await ensureIssue(title, body).catch((error) => {
      console.error(`Could not create/append GitHub issue: ${error.message}`);
    });
    writeJSONIfChanged(STATUS_FILE, {
      generated_at: new Date().toISOString(),
      attempted_at: new Date().toISOString(),
      outcome: 'contract_violation',
      baseline_missing: baselineMissing,
      violations,
      blocked,
      source_fallbacks: sourceFallbacks,
      content_changes: changes,
      offices: Object.keys(current).length,
      baseline_accepted: Boolean(baseline.offices && Object.values(baseline.offices).every((office) => office.sha256)),
    });
    process.exitCode = 1;
    return;
  }

  if (accept) {
    if (!reviewBy || !reviewReason) {
      console.error('Refusing to accept a contract without CONTRACT_REVIEWER and CONTRACT_REVIEW_REASON.');
      process.exitCode = 2;
      return;
    }
    const acceptedOffices = Object.fromEntries(
      config.embassies
        .filter((office) => office.enabled && current[office.slug] && (!onlyOffice || office.slug === onlyOffice))
        .map((office) => {
          const shape = current[office.slug];
          return [office.slug, {
            page_url: shape.page_url,
            file_url: shape.file_url,
            page_status: shape.page_status,
            content_type: shape.content_type,
            file_extension: shape.file_extension,
            bytes: shape.bytes,
            sha256: shape.sha256,
            rows: shape.rows,
            report_date: shape.report_date,
            min_rows: office.minRows,
            required_markers: office.requiredMarkers || [],
            ...(Array.isArray(office.acceptedExtensions) && office.acceptedExtensions.length
              ? { accepted_extensions: office.acceptedExtensions }
              : {}),
            reviewed_by: reviewBy,
            reviewed_at: new Date().toISOString(),
            review_reason: reviewReason,
          }];
        })
    );
    const preserveSlugs = new Set([...blockedSlugs, ...ocrRequiredSlugs]);
    if (onlyOffice) {
      for (const slug of new Set([...Object.keys(acceptedOffices), ...Object.keys(baseline.offices || {})])) {
        if (slug !== onlyOffice) preserveSlugs.add(slug);
      }
    }
    preserveUnavailableOffices(acceptedOffices, baseline.offices || {}, preserveSlugs);
    const orderedOffices = {};
    for (const office of config.embassies || []) {
      if (acceptedOffices[office.slug]) orderedOffices[office.slug] = acceptedOffices[office.slug];
    }
    for (const slug of Object.keys(acceptedOffices)) {
      if (!orderedOffices[slug]) orderedOffices[slug] = acceptedOffices[slug];
    }
    const next = {
      generated_at: new Date().toISOString(),
      contract_version: 1,
      reviewed_by: reviewBy,
      reviewed_at: new Date().toISOString(),
      review_reason: reviewReason,
      offices: orderedOffices,
    };
    writeJSONIfChanged(CONTRACT_FILE, next);
    console.log(onlyOffice
      ? `Accepted source contract for ${onlyOffice}.`
      : `Accepted source contract for ${Object.keys(next.offices).length} offices.`);
  }
  writeJSONIfChanged(STATUS_FILE, {
    generated_at: new Date().toISOString(),
    attempted_at: new Date().toISOString(),
    outcome: 'success',
    baseline_missing: baselineMissing,
    violations: [],
    blocked,
    source_fallbacks: sourceFallbacks,
    content_changes: changes,
    offices: Object.keys(current).length,
    accepted_at: accept ? new Date().toISOString() : (baseline.generated_at || null),
    baseline_accepted: Boolean(accept || (baseline.offices && Object.values(baseline.offices).every((office) => office.sha256))),
  });
}

export function acceptsForOffice(accept, onlyOffice, slug) {
  return Boolean(accept && (!onlyOffice || onlyOffice === slug));
}

export function preserveUnavailableOffices(acceptedOffices, previousOffices, unavailableSlugs) {
  for (const slug of unavailableSlugs) {
    const previous = previousOffices[slug];
    if (previous) acceptedOffices[slug] = previous;
  }
  return acceptedOffices;
}

const isEntrypoint = process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isEntrypoint) {
  main().catch((error) => {
    console.error(`Source contract probe failed: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
