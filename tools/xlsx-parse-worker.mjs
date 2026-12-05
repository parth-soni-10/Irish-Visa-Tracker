#!/usr/bin/env node
/**
 * Isolated spreadsheet reader.
 *
 * `xlsx` parses a zip of XML with a long history of advisories. The scraper and
 * the source-contract probe only need the first sheet as a grid, so this worker
 * does the parsing in a separate process: a malformed or hostile file can crash
 * or hang the worker without taking the ingestion run or its timeout with it.
 *
 * Protocol: base64 of the file on stdin, `{ "rows": [...], "sheets": [...] }`
 * as JSON on stdout.
 */

import fs from 'node:fs';
import * as XLSX from 'xlsx';

const input = fs.readFileSync(0, 'utf8').trim();
if (!input) {
  console.error('xlsx worker: no input');
  process.exit(2);
}

const buffer = Buffer.from(input, 'base64');
const workbook = XLSX.read(buffer, { type: 'buffer' });
const sheets = workbook.SheetNames || [];
if (!sheets.length) {
  console.error('xlsx worker: no sheets in workbook');
  process.exit(3);
}
const first = sheets[0];
const rows = first
  ? XLSX.utils.sheet_to_json(workbook.Sheets[first], { header: 1, raw: false, defval: '' })
  : [];
process.stdout.write(JSON.stringify({ sheets, rows }));
