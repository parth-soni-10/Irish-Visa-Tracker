/**
 * Run the xlsx parser in a subprocess.
 *
 * The rest of the ingestion code never imports `xlsx`; it hands the buffer to
 * this wrapper and receives a plain grid. The child is bounded by a timeout and
 * an output cap, so a decompression bomb or a pathological workbook fails the
 * one file instead of the run.
 */

import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const WORKER = fileURLToPath(new URL('./xlsx-parse-worker.mjs', import.meta.url));
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;

/**
 * @param {Buffer|Uint8Array|ArrayBuffer} buffer
 * @param {{timeout?: number}} [options]
 * @returns {Array<Array<string>>} the first sheet as a row grid
 */
export function readSheetRows(buffer, { timeout = 30000 } = {}) {
  if (!buffer) throw new Error('readSheetRows: no buffer');
  const input = Buffer.from(buffer).toString('base64');
  const stdout = execFileSync(process.execPath, [WORKER], {
    input,
    timeout,
    maxBuffer: MAX_OUTPUT_BYTES,
    encoding: 'utf8',
    windowsHide: true,
  });
  let parsed;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    throw new Error('Spreadsheet worker returned invalid JSON');
  }
  if (!parsed || !Array.isArray(parsed.rows)) {
    throw new Error('Spreadsheet worker returned no rows');
  }
  return parsed.rows;
}

/** The sheet names the worker saw, for diagnostics. */
export function readSheetInfo(buffer, { timeout = 30000 } = {}) {
  const input = Buffer.from(buffer).toString('base64');
  const stdout = execFileSync(process.execPath, [WORKER], {
    input,
    timeout,
    maxBuffer: MAX_OUTPUT_BYTES,
    encoding: 'utf8',
    windowsHide: true,
  });
  return JSON.parse(stdout);
}
