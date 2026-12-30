#!/usr/bin/env node
/**
 * Publication forecast scoreboard and ledger.
 *
 *   node tools/build/forecast-scoreboard.mjs --write  # update ledger, backtest and source page
 *   node tools/build/forecast-scoreboard.mjs          # build the page into .pages-dist
 *
 * The ledger is written from the stored report archive only (no clock), so a
 * forecast committed now stays unchanged until a new real list resolves it.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  FORECAST_MODEL_VERSION,
  buildForecastBacktest,
  forecastOffice,
  updateForecastLedger
} from '../../shared/forecast.js';
import { OFFICE_SLUGS } from '../../shared/offices.js';
import { ROOT, SITE, CONTENT_PAGES, shell } from './insight-data.mjs';
import { officeForecastHTML, forecastScoreboardBody } from './forecast-render.mjs';
import { writeFileIfChanged } from './write-json.mjs';

const SCOREBOARD_ROUTE = '/forecast-scoreboard';
const SCOREBOARD_FILE = 'forecast-scoreboard.html';
const SCOREBOARD_PAGE = CONTENT_PAGES.find((page) => page.route === SCOREBOARD_ROUTE);

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

export function loadForecastHistories(assetsRoot = ROOT) {
  const reports = readJson(path.join(assetsRoot, 'data', 'reports', 'index.json'), { offices: {} });
  const offices = reports && typeof reports.offices === 'object' && reports.offices ? reports.offices : {};
  const histories = {};
  for (const slug of OFFICE_SLUGS) {
    histories[slug] = Array.isArray(offices[slug]) ? offices[slug] : [];
  }
  return histories;
}

export function loadCurrentForecastState(assetsRoot = ROOT) {
  const histories = loadForecastHistories(assetsRoot);
  const existing = readJson(path.join(assetsRoot, 'data', 'forecast-ledger.json'), null);
  const ledger = updateForecastLedger(existing, histories);
  const backtest = buildForecastBacktest(histories);
  return { histories, ledger, backtest };
}

export function forecastPageHTML({ ledger, backtest }) {
  const title = SCOREBOARD_PAGE.title;
  const description = SCOREBOARD_PAGE.description;
  const body = forecastScoreboardBody({ ledger, backtest });
  return shell({
    route: SCOREBOARD_ROUTE,
    title,
    description,
    body,
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      url: `${SITE}${SCOREBOARD_ROUTE}`,
      name: 'Irish visa publication forecast scoreboard',
      description,
      inLanguage: 'en',
      dateModified: ledger.as_of || undefined,
      isPartOf: { '@id': `${SITE}/#website` }
    }
  });
}

export function writeForecastFiles(assetsRoot = ROOT) {
  const { ledger, backtest } = loadCurrentForecastState(assetsRoot);
  const dataDir = path.join(assetsRoot, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  writeFileIfChanged(path.join(dataDir, 'forecast-ledger.json'), `${JSON.stringify(ledger, null, 2)}\n`);
  writeFileIfChanged(path.join(dataDir, 'forecast-backtest.json'), `${JSON.stringify(backtest, null, 2)}\n`);
  const html = forecastPageHTML({ ledger, backtest });
  writeFileIfChanged(path.join(assetsRoot, SCOREBOARD_FILE), html);
  return {
    ledger,
    backtest,
    page: html.length,
    open: ledger.open.length,
    resolved: ledger.resolved.length,
    cases: backtest.cases.length
  };
}

export function buildForecastScoreboard({ assetsRootDir = ROOT, distDir = path.join(ROOT, '.pages-dist') } = {}) {
  const { ledger, backtest } = loadCurrentForecastState(assetsRootDir);
  if (!fs.existsSync(distDir)) fs.mkdirSync(distDir, { recursive: true });
  const dataDir = path.join(distDir, 'data');
  if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'forecast-ledger.json'), `${JSON.stringify(ledger, null, 2)}\n`);
  fs.writeFileSync(path.join(dataDir, 'forecast-backtest.json'), `${JSON.stringify(backtest, null, 2)}\n`);
  fs.writeFileSync(path.join(distDir, SCOREBOARD_FILE), forecastPageHTML({ ledger, backtest }));
  return { open: ledger.open.length, resolved: ledger.resolved.length, cases: backtest.cases.length };
}

/** Current forecast record for one office, used when injecting office pages. */
export function officeForecastFor(assetsRoot, slug) {
  const { ledger } = loadCurrentForecastState(assetsRoot);
  const entry = ledger.open.find((item) => item.office === slug);
  if (entry) return entry;
  const histories = loadForecastHistories(assetsRoot);
  return forecastOffice(slug, histories[slug] || []);
}

export function officeForecastBlock(assetsRoot, slug) {
  return officeForecastHTML(officeForecastFor(assetsRoot, slug));
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  if (process.argv.includes('--write')) {
    const result = writeForecastFiles(ROOT);
    console.log(`Forecast scoreboard: ${result.open} open forecast(s), ${result.resolved} recorded result(s), ${result.cases} backtest case(s), model ${FORECAST_MODEL_VERSION}.`);
  } else {
    const result = buildForecastScoreboard();
    console.log(`Forecast scoreboard: ${result.open} open forecast(s), ${result.resolved} recorded result(s), ${result.cases} backtest case(s).`);
  }
}
