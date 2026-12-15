#!/usr/bin/env node
/**
 * Office and month social cards.
 *
 * A generic og-image makes every office link look the same in WhatsApp,
 * Telegram and forums. These cards carry the office (or month), the latest
 * report date and the published counts, and are generated from the same
 * manifest/report helpers as the pages. PNG keeps the cards usable by social
 * crawlers that do not render SVG.
 *
 *   node tools/build/social-cards.mjs --write   # refresh checked-in cards
 *   node tools/build/social-cards.mjs           # build cards into .pages-dist
 *
 * Each office card records the figures it was drawn from in a PNG text chunk.
 * tools/qa/verify-social-cards.mjs reads that record back and compares it with
 * the figures the site serves, so a card left behind by a data change fails
 * the refresh job instead of shipping stale numbers.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let canvasFactory = null;

/** Load canvas or fail with the missing package named. */
export function loadCanvasFactory(load = () => require('canvas')) {
  try {
    const loaded = load();
    const createCanvas = loaded && loaded.createCanvas;
    if (typeof createCanvas !== 'function') {
      throw new Error('the canvas module has no createCanvas export');
    }
    return createCanvas;
  } catch (error) {
    const detail = String(error && error.message || error).split('\n')[0];
    throw new Error(
      `cannot draw social cards: the canvas package is missing or could not be loaded (${detail}). ` +
      'Run npm ci followed by npm rebuild canvas.',
    );
  }
}

function getCanvasFactory() {
  if (canvasFactory) return canvasFactory;
  canvasFactory = loadCanvasFactory();
  return canvasFactory;
}

import { buildMonthlyReport } from '../../functions/_lib/data/report-data.js';
import { loadMonthlyData } from './monthly-pages.mjs';
import { SITE_ORIGIN } from './site-config.mjs';
import { addTextChunk, readTextChunk } from '../lib/png-text.mjs';
import { longDate } from '../../shared/dates.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SITE = SITE_ORIGIN;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];
const WIDTH = 1200;
const HEIGHT = 630;

const num = (value) => Number(value || 0).toLocaleString('en-IE');
const pct = (value) => `${Number(value || 0).toFixed(1)}%`;

/** The PNG text keyword that carries an office card's figures. */
export const CARD_FIGURES_KEYWORD = 'IrishVisaTracker';

/** The figures an office card is drawn from, in the form it records them. */
export function officeCardFigures(office) {
  return {
    office: String(office?.slug || ''),
    name: String(office?.name || ''),
    report_date: String(office?.report_date || '').slice(0, 10),
    decisions: Number(office?.decisions || 0),
    approved: Number(office?.approved || 0),
    refused: Number(office?.refused || 0),
  };
}

/** Draw the figures into the card and record them in the same buffer. */
export function embedOfficeFigures(png, office) {
  return addTextChunk(png, CARD_FIGURES_KEYWORD, JSON.stringify(officeCardFigures(office)));
}

/** The figures a card was drawn from, or null when it records none. */
export function readCardFigures(png) {
  const text = readTextChunk(png, CARD_FIGURES_KEYWORD);
  if (!text) return null;
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function monthLabel(month) {
  const [year, number] = String(month || '').split('-');
  return MONTHS[Number(number) - 1] ? `${MONTHS[Number(number) - 1]} ${year}` : month;
}

function roundRect(ctx, x, y, width, height, radius) {
  const r = Math.min(radius, height / 2, width / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function background(ctx) {
  const gradient = ctx.createLinearGradient(0, 0, WIDTH, HEIGHT);
  gradient.addColorStop(0, '#082f24');
  gradient.addColorStop(0.6, '#0b3b2e');
  gradient.addColorStop(1, '#115441');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  ctx.fillStyle = '#34d399';
  ctx.fillRect(0, 0, WIDTH, 10);
  ctx.fillStyle = 'rgba(255,255,255,0.06)';
  ctx.beginPath();
  ctx.arc(1060, 90, 220, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(1120, 560, 160, 0, Math.PI * 2);
  ctx.fill();
}

function footer(ctx) {
  ctx.fillStyle = 'rgba(255,255,255,0.66)';
  ctx.font = '500 20px "Liberation Sans", "Segoe UI", Arial, sans-serif';
  ctx.fillText('Independent and unofficial  ·  not immigration advice', 72, 566);
  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.font = '600 20px "Liberation Sans", "Segoe UI", Arial, sans-serif';
  ctx.fillText(SITE.replace(/^https?:\/\//, ''), WIDTH - 72, 566);
  ctx.textAlign = 'left';
}

function brand(ctx, kicker) {
  ctx.fillStyle = '#a7f3d0';
  ctx.font = '700 20px "Liberation Sans", "Segoe UI", Arial, sans-serif';
  ctx.fillText(kicker.toUpperCase(), 72, 76);
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 26px "Liberation Sans", "Segoe UI", Arial, sans-serif';
  ctx.fillText('Irish Visa Decision Tracker', 72, 112);
}

function pill(ctx, text, x, y) {
  ctx.font = '700 24px "Liberation Sans", "Segoe UI", Arial, sans-serif';
  const width = ctx.measureText(text).width + 44;
  ctx.fillStyle = 'rgba(52, 211, 153, 0.18)';
  roundRect(ctx, x, y, width, 48, 24);
  ctx.fill();
  ctx.strokeStyle = 'rgba(110, 231, 183, 0.55)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = '#d1fae5';
  ctx.fillText(text, x + 22, y + 32);
}

function fitFont(ctx, text, maxWidth, start, weight = '700', family = '"Liberation Sans", "Segoe UI", Arial, sans-serif') {
  let size = start;
  do {
    ctx.font = `${weight} ${size}px ${family}`;
    if (ctx.measureText(text).width <= maxWidth) return size;
    size -= 4;
  } while (size > 32);
  return size;
}

function drawOfficeCard(office, createCanvas = getCanvasFactory()) {
  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d');
  background(ctx);
  brand(ctx, 'Latest official file');

  ctx.fillStyle = '#ffffff';
  const nameSize = fitFont(ctx, office.name, 980, 76);
  ctx.font = `700 ${nameSize}px "Liberation Sans", "Segoe UI", Arial, sans-serif`;
  ctx.fillText(office.name, 72, 232);

  ctx.fillStyle = '#a7f3d0';
  ctx.font = '600 28px "Liberation Sans", "Segoe UI", Arial, sans-serif';
  ctx.fillText(longDate(office.report_date), 72, 286);

  ctx.fillStyle = '#ffffff';
  ctx.font = '800 108px "Liberation Sans", "Segoe UI", Arial, sans-serif';
  ctx.fillText(num(office.decisions), 72, 414);
  ctx.fillStyle = 'rgba(255,255,255,0.72)';
  ctx.font = '500 26px "Liberation Sans", "Segoe UI", Arial, sans-serif';
  const countWidth = ctx.measureText(`${num(office.decisions)}`).width;
  ctx.fillText('decisions in the latest file', 72 + Math.max(360, countWidth + 24), 410);

  const rate = office.decisions ? pct((Number(office.approved) / Number(office.decisions)) * 100) : '—';
  pill(ctx, `${rate} approved`, 72, 452);
  ctx.fillStyle = 'rgba(255,255,255,0.76)';
  ctx.font = '500 24px "Liberation Sans", "Segoe UI", Arial, sans-serif';
  ctx.fillText(`${num(office.approved)} approved  ·  ${num(office.refused)} refused`, 72, 536);

  footer(ctx);
  return embedOfficeFigures(canvas.toBuffer('image/png'), office);
}

function drawMonthCard(report, createCanvas = getCanvasFactory()) {
  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d');
  background(ctx);
  brand(ctx, 'Monthly report');

  ctx.fillStyle = '#ffffff';
  ctx.font = '700 70px "Liberation Sans", "Segoe UI", Arial, sans-serif';
  ctx.fillText(monthLabel(report.month), 72, 232);

  ctx.fillStyle = '#a7f3d0';
  ctx.font = '600 28px "Liberation Sans", "Segoe UI", Arial, sans-serif';
  ctx.fillText('Dated decisions in the published files', 72, 282);

  ctx.fillStyle = '#ffffff';
  ctx.font = '800 108px "Liberation Sans", "Segoe UI", Arial, sans-serif';
  ctx.fillText(num(report.totals.total), 72, 414);
  ctx.fillStyle = 'rgba(255,255,255,0.72)';
  ctx.font = '500 26px "Liberation Sans", "Segoe UI", Arial, sans-serif';
  ctx.fillText('dated decisions this month', 72 + Math.max(320, ctx.measureText(num(report.totals.total)).width + 24), 410);

  pill(ctx, `${pct(report.totals.approval_rate)} approved`, 72, 452);
  ctx.fillStyle = 'rgba(255,255,255,0.76)';
  ctx.font = '500 24px "Liberation Sans", "Segoe UI", Arial, sans-serif';
  ctx.fillText(`${num(report.totals.approved)} approved  ·  ${num(report.totals.refused)} refused`, 72, 536);

  footer(ctx);
  return canvas.toBuffer('image/png');
}

// A distinct card for each major surface, so a shared /help or /data link does
// not look like the homepage in Telegram, WhatsApp or a forum preview.
export const SURFACES = [
  { key: 'home', file: 'index.html', kicker: 'Independent tracker', title: 'Irish visa decisions', subtitle: 'Search one application number across six offices', badge: 'Updated after every official file', note: 'Approved, refused and the date the file reports' },
  { key: 'search', file: 'visa.html', kicker: 'Application search', title: 'Check a visa decision', subtitle: 'One number, every published office file', badge: 'No account needed', note: 'Exact match first, then the closest numbers' },
  { key: 'help', file: 'help.html', kicker: 'Help', title: 'Understand your result', subtitle: 'Numbers, dates and what a decision list cannot tell you', badge: 'Plain-English answers', note: 'Written for applicants, not lawyers' },
  { key: 'data', file: 'data.html', kicker: 'Open data', title: 'The published decisions', subtitle: 'Counts, dates and the files behind them', badge: 'JSON and CSV', note: 'Official files, checksummed and dated' },
  { key: 'status', file: 'status.html', kicker: 'Status', title: 'Is the data current?', subtitle: 'Freshness for all six offices', badge: 'Checked every six hours', note: 'A gap is shown as a gap, never as zero' },
  { key: 'wait-times', file: 'wait-times.html', kicker: 'Community', title: 'How long decisions take', subtitle: 'Aggregate wait times from community reports', badge: 'Minimum 10 reports per group', note: 'No individual application is published' },
  { key: 'check', file: 'check.html', kicker: 'Case check', title: 'Check a case in one box', subtitle: 'An application number, a date or a country', badge: 'Works without JavaScript', note: 'Saved cases, bulk lists and the office finder in one place' },
  { key: 'reports', file: 'reports.html', kicker: 'Reports', title: 'Every official report', subtitle: 'Browse the archive by office and date', badge: 'Archived with checksums', note: 'The original file is always linked' },
  { key: 'decisions', file: 'decisions.html', kicker: 'By date', title: 'Decisions by date', subtitle: 'What each office published on a given day', badge: 'Newest first', note: 'Dates come from the official file' },
  { key: 'decisions-by-office', file: 'decisions-by-office.html', kicker: 'Analysis', title: 'Decisions by office', subtitle: 'Monthly volume and approval share', badge: 'No wait-time claim', note: 'The files carry no application dates' },
  { key: 'after-decision', file: 'approved-or-refused.html', kicker: 'After the decision', title: 'Approved or refused?', subtitle: 'What to do next, and what to check first', badge: 'Next steps', note: 'Not immigration advice' },
  { key: 'refusal', file: 'refusal-reasons.html', kicker: 'Refusals', title: 'Read a refusal', subtitle: 'Common reasons and the appeal routes that exist', badge: 'By office', note: 'Appeal windows differ by office' },
  { key: 'guide', file: 'how-to-read-irish-visa-decision-list.html', kicker: 'Guide', title: 'How to read a decision list', subtitle: 'What the rows mean and what they leave out', badge: 'Five-minute read', note: 'With worked examples' },
  { key: 'stamp1g', file: 'stamp-1g-processing-dates.html', kicker: 'Stamp 1G', title: 'Stamp 1G processing', subtitle: 'The published dates, explained', badge: 'Graduate scheme', note: 'Based on official and community sources' },
];

export function drawSurfaceCard(surface, createCanvas = getCanvasFactory()) {
  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d');
  background(ctx);
  brand(ctx, surface.kicker);

  ctx.fillStyle = '#ffffff';
  const size = fitFont(ctx, surface.title, 1010, 84);
  ctx.font = `700 ${size}px "Liberation Sans", "Segoe UI", Arial, sans-serif`;
  ctx.fillText(surface.title, 72, 262);

  ctx.fillStyle = '#a7f3d0';
  ctx.font = '600 28px "Liberation Sans", "Segoe UI", Arial, sans-serif';
  ctx.fillText(surface.subtitle, 72, 320);

  if (surface.badge) pill(ctx, surface.badge, 72, 400);

  ctx.fillStyle = 'rgba(255,255,255,0.76)';
  ctx.font = '500 24px "Liberation Sans", "Segoe UI", Arial, sans-serif';
  ctx.fillText(surface.note || '', 72, 520);

  footer(ctx);
  // Palette PNG keeps a simple text card well under the asset budget.
  return canvas.toBuffer('image/png', { compressionLevel: 9, palette: true });
}

export async function buildSocialCards(options = {}) {
  const assetsRoot = path.resolve(options.assetsRootDir || ROOT);
  const outRoot = path.resolve(options.outDir || path.join(assetsRoot, 'assets', 'social'));
  // Rendering with canvas depends on the host's font stack. Reuse the
  // checked-in cards in ordinary builds so the GitHub verifier and the
  // Cloudflare build publish byte-identical assets; --write refreshes them.
  const force = options.force === true;
  const manifest = JSON.parse(fs.readFileSync(path.join(assetsRoot, 'data', 'data_manifest.json'), 'utf8'));
  const data = await loadMonthlyData(assetsRoot);
  const latestMonth = data.latestDate ? data.latestDate.slice(0, 7) : '';
  const months = [...new Set(data.rows
    .filter((row) => row.dated !== false && /^\d{4}-\d{2}/.test(row.date))
    .map((row) => row.date.slice(0, 7)))]
    .sort()
    .reverse();

  fs.mkdirSync(outRoot, { recursive: true });
  const factory = options.getCanvasFactory || getCanvasFactory;
  let createCanvas = null;
  const canvas = () => {
    if (!createCanvas) createCanvas = factory();
    return createCanvas;
  };
  let count = 0;
  for (const office of manifest.offices || []) {
    if (!office || !office.slug || !Number(office.decisions)) continue;
    const target = path.join(outRoot, `office-${office.slug}.png`);
    if (!force && fs.existsSync(target)) {
      count += 1;
      continue;
    }
    const png = drawOfficeCard(office, canvas());
    fs.writeFileSync(target, png);
    count += 1;
  }
  for (const month of months) {
    const report = buildMonthlyReport(data.rows, month, data.officeList);
    const target = path.join(outRoot, `month-${month}.png`);
    if (!force && fs.existsSync(target)) {
      count += 1;
      continue;
    }
    const png = drawMonthCard(report, canvas());
    fs.writeFileSync(target, png);
    count += 1;
  }
  for (const surface of SURFACES) {
    const target = path.join(outRoot, `surface-${surface.key}.png`);
    if (!force && fs.existsSync(target)) {
      count += 1;
      continue;
    }
    const png = drawSurfaceCard(surface, canvas());
    fs.writeFileSync(target, png);
    count += 1;
  }
  return { count, skipped: 0, latestMonth, months: months.length, surfaces: SURFACES.length, outRoot };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const outDir = process.argv.includes('--write')
    ? path.join(ROOT, 'assets', 'social')
    : path.join(ROOT, '.pages-dist', 'assets', 'social');
  buildSocialCards({ outDir, force: process.argv.includes('--write') })
    .then((result) => console.log(`Social cards: ${result.count} PNG(s) in ${path.relative(ROOT, result.outRoot)}.`))
    .catch((error) => {
      console.error('Social cards failed:', error);
      process.exit(1);
    });
}
