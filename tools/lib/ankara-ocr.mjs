/**
 * Annex OCR helpers for scanned embassy PDFs.
 *
 * CI uses Poppler's `pdftoppm` to render pages at 300 DPI and the Tesseract
 * CLI with single-column page segmentation. A Node fallback keeps local runs
 * usable when those binaries are absent, using the same page segmentation.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';

const OCR_LANG = process.env.TESSERACT_LANG || 'eng';
const OCR_PSM = '4';
const DEFAULT_DPI = 300;

function run(command, args, options = {}) {
  try {
    return execFileSync(command, args, {
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
      timeout: 120000,
      ...options,
    });
  } catch (error) {
    const stderr = error.stderr ? String(error.stderr).trim() : '';
    throw new Error(`${command} failed: ${stderr || error.message}`);
  }
}

function commandAvailable(command, args) {
  try {
    execFileSync(command, args, { stdio: 'ignore', timeout: 10000 });
    return true;
  } catch {
    return false;
  }
}

function resolvePoppler() {
  if (process.env.PDFTOPPM) return process.env.PDFTOPPM;
  // pdf-poppler ships Windows and macOS builds only, and the package includes
  // both on every platform. Selecting the bundled binary without checking the
  // host made Linux CI try to exec a Windows PE file (EACCES), so the poppler
  // that poppler-utils installs is the correct choice there.
  if (process.platform === 'win32') {
    const bundled = path.resolve(process.cwd(), 'node_modules', 'pdf-poppler', 'lib', 'win', 'poppler-0.51', 'bin', 'pdftoppm.exe');
    if (fs.existsSync(bundled)) return bundled;
  }
  if (process.platform === 'darwin') {
    const bundled = path.resolve(process.cwd(), 'node_modules', 'pdf-poppler', 'lib', 'osx', 'poppler-0.66', 'bin', 'pdftoppm');
    if (fs.existsSync(bundled)) return bundled;
  }
  return 'pdftoppm';
}

function cliTools() {
  const pdftoppm = resolvePoppler();
  const tesseract = process.env.TESSERACT || 'tesseract';
  if (!commandAvailable(pdftoppm, ['-v']) || !commandAvailable(tesseract, ['--version'])) return null;
  return { pdftoppm, tesseract };
}

function pageNumber(file) {
  const match = file.match(/-(\d+)\.png$/);
  return match ? Number(match[1]) : 0;
}

/**
 * Tesseract TSV is the only reliable source of per-word confidence. Rebuild
 * the page text from level-5 word rows and compute both the page mean and the
 * minimum confidence of a line that actually carries a decision.
 */
export function parseTesseractTsv(tsv) {
  const rows = String(tsv || '').split(/\r?\n/);
  if (!rows.length) return { text: '', confidence: null, decisionConfidence: null, lowConfidenceWords: [] };
  const header = rows[0].split('\t');
  const index = Object.fromEntries(header.map((name, position) => [name, position]));
  const confIndex = index.conf != null ? index.conf : 10;
  const textIndex = index.text != null ? index.text : 11;
  const lineMap = new Map();
  const words = [];

  for (const row of rows.slice(1)) {
    if (!row) continue;
    const cells = row.split('\t');
    const level = Number(cells[0]);
    if (level !== 5) continue;
    const text = String(cells[textIndex] || '').trim();
    const confidence = Number(cells[confIndex]);
    if (!text || !Number.isFinite(confidence) || confidence < 0) continue;
    const key = [cells[1], cells[2], cells[3], cells[4]].join('|');
    if (!lineMap.has(key)) lineMap.set(key, []);
    lineMap.get(key).push({ text, confidence });
    words.push({ text, confidence });
  }

  const lines = [...lineMap.entries()]
    .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
    .map(([, lineWords]) => ({
      text: lineWords.map((word) => word.text).join(' '),
      confidence: lineWords.reduce((sum, word) => sum + word.confidence, 0) / lineWords.length,
    }));
  const decisionLines = lines.filter((line) => /\b\d{7,10}\b\s+(?:Approved|Refused)\b/i.test(line.text));
  return {
    text: lines.map((line) => line.text).join('\n'),
    confidence: words.length
      ? words.reduce((sum, word) => sum + word.confidence, 0) / words.length
      : null,
    decisionConfidence: decisionLines.length
      ? Math.min(...decisionLines.map((line) => line.confidence))
      : null,
    lowConfidenceWords: words
      .filter((word) => word.confidence < 60)
      .map((word) => word.text)
      .slice(0, 40),
  };
}

async function ocrWithCli(buffer, { dpi, pdftoppm, tesseract }) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'irish-visa-ocr-'));
  try {
    const pdfPath = path.join(tempDir, 'source.pdf');
    const prefix = path.join(tempDir, 'page');
    fs.writeFileSync(pdfPath, buffer);
    run(pdftoppm, ['-r', String(dpi), '-png', pdfPath, prefix], { cwd: tempDir });

    const images = fs.readdirSync(tempDir)
      .filter((file) => /^page-\d+\.png$/.test(file))
      .sort((a, b) => pageNumber(a) - pageNumber(b));
    if (!images.length) throw new Error('pdftoppm produced no page images');

    const pages = images.map((image) => {
      const imagePath = path.join(tempDir, image);
      const text = run(tesseract, [imagePath, 'stdout', '-l', OCR_LANG, '--psm', OCR_PSM], {
        cwd: tempDir,
      });
      const tsv = run(tesseract, [imagePath, 'stdout', '-l', OCR_LANG, '--psm', OCR_PSM, 'tsv'], {
        cwd: tempDir,
      });
      return { text, ...parseTesseractTsv(tsv) };
    });
    const measured = pages.filter((page) => Number.isFinite(page.confidence));
    return {
      text: pages.map((page) => page.text).join('\n\f\n'),
      pages: pages.length,
      dpi,
      engine: 'poppler+tesseract',
      confidence: measured.length
        ? measured.reduce((sum, page) => sum + page.confidence, 0) / measured.length
        : null,
      decisionConfidence: (() => {
        const values = pages.map((page) => page.decisionConfidence).filter(Number.isFinite);
        return values.length ? Math.min(...values) : null;
      })(),
      lowConfidenceWords: pages.flatMap((page) => page.lowConfidenceWords).slice(0, 40),
    };
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

async function ocrWithNode(buffer, { dpi }) {
  const { createWorker, PSM } = await import('tesseract.js');
  const pdftoppm = resolvePoppler();
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'irish-visa-ocr-'));
  try {
    const pdfPath = path.join(tempDir, 'source.pdf');
    const prefix = path.join(tempDir, 'page');
    fs.writeFileSync(pdfPath, buffer);
    run(pdftoppm, ['-r', String(dpi), '-png', pdfPath, prefix], { cwd: tempDir });

    const images = fs.readdirSync(tempDir)
      .filter((file) => /^page-\d+\.png$/.test(file))
      .sort((a, b) => pageNumber(a) - pageNumber(b));
    if (!images.length) throw new Error('pdftoppm produced no page images');

    const worker = await createWorker(OCR_LANG);
    const pages = [];
    try {
      await worker.setParameters({
        tessedit_pageseg_mode: PSM.SINGLE_COLUMN,
        user_defined_dpi: String(dpi),
      });
      for (const image of images) {
        const result = await worker.recognize(path.join(tempDir, image));
        const data = result.data || {};
        const lines = Array.isArray(data.lines) ? data.lines : [];
        const decisionLines = lines.filter((line) =>
          /\b\d{7,10}\b\s+(?:Approved|Refused)\b/i.test(String(line.text || ''))
        );
        const words = Array.isArray(data.words) ? data.words : [];
        pages.push({
          text: data.text || '',
          confidence: Number.isFinite(Number(data.confidence)) ? Number(data.confidence) : null,
          decisionConfidence: decisionLines.length
            ? Math.min(...decisionLines.map((line) => Number(line.confidence)).filter(Number.isFinite))
            : null,
          lowConfidenceWords: words
            .filter((word) => Number(word.confidence) < 60)
            .map((word) => String(word.text || '').trim())
            .filter(Boolean)
            .slice(0, 40),
        });
      }
    } finally {
      await worker.terminate().catch(() => {});
    }

    return {
      text: pages.map((page) => page.text).join('\n\f\n'),
      pages: pages.length,
      dpi,
      engine: 'poppler+tesseract.js',
      confidence: pages.filter((page) => Number.isFinite(page.confidence)).length
        ? pages.filter((page) => Number.isFinite(page.confidence))
          .reduce((sum, page) => sum + page.confidence, 0)
          / pages.filter((page) => Number.isFinite(page.confidence)).length
        : null,
      decisionConfidence: (() => {
        const values = pages.map((page) => page.decisionConfidence).filter(Number.isFinite);
        return values.length ? Math.min(...values) : null;
      })(),
      lowConfidenceWords: pages.flatMap((page) => page.lowConfidenceWords).slice(0, 40),
    };
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

export async function ocrPdfBuffer(buffer, options = {}) {
  const dpi = Number(options.dpi) || DEFAULT_DPI;
  const tools = options.engine === 'node' ? null : cliTools();
  if (tools) return ocrWithCli(buffer, { ...tools, dpi });
  return ocrWithNode(buffer, { dpi });
}

/**
 * Parse Tesseract's output. Ankara's table is two columns; PSM 4 normally
 * emits one row per line as "74576782 Approved". Stripping table pipes makes
 * the parser tolerant of other Tesseract builds.
 */
export function parseOcrDecisionText(text) {
  const decisions = new Map();
  const re = /(?:^|\n)\s*\|?\s*(\d{7,10})\s*\|?\s*(Approved|Refused)\b/gi;
  let match;
  while ((match = re.exec(String(text || '')))) {
    const number = match[1];
    const decision = match[2][0].toUpperCase() + match[2].slice(1).toLowerCase();
    decisions.set(number, decision);
  }
  return [...decisions.entries()].map(([number, decision]) => ({ number, decision }));
}

export function parseReportPeriodEnd(text) {
  const value = String(text || '');
  const dates = [];
  for (const match of value.matchAll(/\b(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})\b/g)) {
    const day = Number(match[1]);
    const month = Number(match[2]);
    const year = Number(match[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) continue;
    dates.push(`${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`);
  }
  for (const match of value.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) {
    dates.push(`${match[1]}-${match[2]}-${match[3]}`);
  }
  return dates.sort().at(-1) || null;
}
