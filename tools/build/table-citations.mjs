#!/usr/bin/env node
/**
 * Put a copyable citation under every data table.
 *
 * A table that is screenshotted or copied out of the page travels without the
 * surrounding paragraph. This adds one short line after each `office-table` or
 * `compare-table` in the built tree, unless the page already has one. The line
 * names the data and the canonical citation page, and the visible table still
 * carries its own report date.
 *
 *   node tools/build/table-citations.mjs --dist .pages-dist
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { SITE_ORIGIN } from './site-config.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const TABLE = /<table\b[^>]*class="[^"]*(?:office-table|compare-table)[^"]*"[^>]*>[\s\S]*?<\/table>/gi;

export function citationHtml() {
  return '<p class="table-cite">Source: the official office decision files and the tracker’s own checks. ' +
    `Cite: Parth Soni, <em>Irish Visa Decision Tracker</em>, ${SITE_ORIGIN}/data.</p>`;
}

export function addTableCitations(html) {
  let changed = 0;
  const output = html.replace(TABLE, (table, offset) => {
    // A source note already follows this table? Leave it alone.
    const tail = html.slice(offset + table.length, offset + table.length + 400);
    if (/table-cite/.test(tail)) return table;
    changed += 1;
    return table + '\n' + citationHtml();
  });
  return { html: output, changed };
}

function htmlFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) htmlFiles(full, out);
    else if (entry.name.endsWith('.html')) out.push(full);
  }
  return out;
}

export function injectTableCitations({ distDir } = {}) {
  const dir = path.resolve(distDir || path.join(ROOT, '.pages-dist'));
  if (!fs.existsSync(dir)) return { files: 0, tables: 0 };
  let files = 0;
  let tables = 0;
  for (const file of htmlFiles(dir)) {
    const before = fs.readFileSync(file, 'utf8');
    const { html, changed } = addTableCitations(before);
    if (changed) {
      fs.writeFileSync(file, html);
      files += 1;
      tables += changed;
    }
  }
  return { files, tables };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const flag = process.argv.indexOf('--dist');
  const result = injectTableCitations({ distDir: flag >= 0 ? process.argv[flag + 1] : undefined });
  console.log(`Table citations: ${result.tables} table(s) in ${result.files} file(s).`);
}
