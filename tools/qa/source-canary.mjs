#!/usr/bin/env node
/**
 * Controlled canary for the source fallback ladder.
 *
 * It never writes office data. It records whether the live page, the Internet
 * Archive copy and an optional browser render can still see the required
 * markers, so a fallback that only worked against mocks is exercised for real.
 *
 * Save Page Now is opt-in and rate-limited: pass --spn --office <slug>
 * --confirm-spn. The canary does not require credentials; if an authenticated
 * IA path is configured later, pass its headers through IA_CANARY_AUTH.
 *
 *   node tools/qa/source-canary.mjs
 *   node tools/qa/source-canary.mjs --browser --strict
 *   node tools/qa/source-canary.mjs --spn --office dublin --confirm-spn
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { fetchArchivedPage, savePageNow } from '../data/scrape-embassies.mjs';
import { writeJSONIfChanged } from '../build/write-json.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
const UA = 'Mozilla/5.0 (compatible; IrishVisaTrackerCanary/1.0; +https://irishvisaupdatetracker.com/)';
const CHALLENGE = /just a moment|attention required|cf-chl-|captcha|access denied/i;

function arg(name, fallback = '') {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

function markersPass(text, markers) {
  return (markers || []).every((marker) => {
    try {
      return new RegExp(marker, 'i').test(text);
    } catch {
      return text.toLowerCase().includes(String(marker).toLowerCase());
    }
  });
}

async function liveFetch(url, fetchImpl = fetch) {
  const started = Date.now();
  try {
    const response = await fetchImpl(url, {
      headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,*/*' },
      redirect: 'follow',
      signal: AbortSignal.timeout(25_000),
    });
    const text = await response.text();
    return {
      ok: Boolean(response.ok),
      status: Number(response.status),
      bytes: Buffer.byteLength(text),
      ms: Date.now() - started,
      challenge: CHALLENGE.test(text),
      markers: markersPass(text, []),
      sample: text.slice(0, 160).replace(/\s+/g, ' '),
      text,
    };
  } catch (error) {
    return { ok: false, status: 0, error: error.message, ms: Date.now() - started };
  }
}

async function browserFetch(url) {
  let chromium;
  try {
    ({ chromium } = await import('playwright'));
  } catch (error) {
    return { ok: false, error: `playwright unavailable: ${error.message}` };
  }
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ userAgent: UA });
    const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    const text = await page.content();
    return {
      ok: Boolean(response && response.ok()),
      status: response ? response.status() : 0,
      bytes: Buffer.byteLength(text),
      challenge: CHALLENGE.test(text),
      text,
    };
  } catch (error) {
    return { ok: false, error: error.message };
  } finally {
    await browser?.close().catch(() => {});
  }
}

/** Turn a browser result into a loud, named failure. HTTP bots get 403 from
 *  ireland.ie, so the browser render is the only signal that an official page
 *  still loads. */
export function browserFailures(report) {
  const failures = [];
  for (const result of report?.results || []) {
    if (!result.browser || result.browser.ok) continue;
    const got = result.browser.status
      ? `HTTP ${result.browser.status}`
      : result.browser.error || 'no response';
    failures.push(`${result.office}: ${result.url} -> ${got}`);
  }
  return failures;
}

function officeConfig() {
  for (const file of ['embassy-config.json', 'data/embassy-config.json']) {
    try {
      return JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));
    } catch {
      // try the next location
    }
  }
  return { embassies: [] };
}

export async function canarySources({
  dataDir = DATA,
  office = '',
  spn = false,
  browser = false,
  alternateUrl = '',
  fetchImpl = fetch,
  log = console.log,
} = {}) {
  const config = officeConfig();
  const results = [];
  for (const entry of (config.embassies || [])) {
    if (!entry.enabled || (office && entry.slug !== office)) continue;
    const url = entry.url;
    const markers = entry.requiredMarkers || [];
    const live = await liveFetch(url, fetchImpl);
    live.markers = markersPass(live.text || '', markers);
    delete live.text;
    const archive = await fetchArchivedPage(url, fetchImpl).then((capture) => ({
      ok: Boolean(capture),
      captured_at: capture ? capture.capturedAt : null,
      markers: capture ? markersPass(capture.html, markers) : false,
    })).catch((error) => ({ ok: false, error: error.message }));
    let browserResult = null;
    if (browser) {
      browserResult = await browserFetch(url);
      browserResult.markers = markersPass(browserResult.text || '', markers);
      delete browserResult.text;
    }
    let alternate = null;
    if (alternateUrl) {
      alternate = await liveFetch(alternateUrl, fetchImpl);
      alternate.url = alternateUrl;
      alternate.markers = markersPass(alternate.text || '', markers);
      delete alternate.text;
    }
    let saved = null;
    if (spn) {
      saved = await savePageNow(url, fetchImpl).then((capture) => ({
        ok: true,
        captured_at: capture.capturedAt,
        markers: markersPass(capture.html, markers),
      })).catch((error) => ({ ok: false, error: error.message }));
    }
    const healthy = live.ok && live.markers;
    const recoverable = archive.ok && archive.markers;
    const result = {
      office: entry.slug,
      url,
      live,
      archive,
      browser: browserResult,
      alternate,
      save_page_now: saved,
      healthy,
      recoverable,
      status: healthy ? 'live' : recoverable ? 'archive_only' : 'unavailable',
    };
    results.push(result);
    log(`${entry.slug}: ${result.status} (live ${live.status || live.error || '?'}; archive ${archive.captured_at || archive.error || 'none'})`);
  }
  const report = {
    generated_at: new Date().toISOString(),
    mode: spn ? 'live+archive+spn' : browser ? 'live+archive+browser' : 'live+archive',
    results,
    summary: {
      offices: results.length,
      live: results.filter((result) => result.status === 'live').length,
      archive_only: results.filter((result) => result.status === 'archive_only').length,
      unavailable: results.filter((result) => result.status === 'unavailable').length,
    },
  };
  writeJSONIfChanged(path.join(dataDir, 'source-canary.json'), report);
  return report;
}

async function main() {
  if (process.argv.includes('--spn') && !process.argv.includes('--confirm-spn')) {
    throw new Error('Save Page Now is opt-in: add --confirm-spn and optionally --office <slug>');
  }
  const report = await canarySources({
    office: arg('--office'),
    spn: process.argv.includes('--spn'),
    browser: process.argv.includes('--browser'),
    alternateUrl: arg('--alternate-url'),
  });
  console.log(`Canary: ${report.summary.live} live, ${report.summary.archive_only} archive-only, ${report.summary.unavailable} unavailable.`);
  if (process.argv.includes('--strict') && report.summary.unavailable) process.exitCode = 1;
  if (process.argv.includes('--strict-browser')) {
    if (!process.argv.includes('--browser')) throw new Error('--strict-browser needs --browser');
    const failures = browserFailures(report);
    for (const failure of failures) console.error(`Browser check failed: ${failure}`);
    if (failures.length) process.exitCode = 1;
  }
}

if (path.resolve(process.argv[1] || '') === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`Source canary failed: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
