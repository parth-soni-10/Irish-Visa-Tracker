#!/usr/bin/env node
/**
 * One registry for the design tokens.
 *
 * The site has three stylesheet families (pages, site chrome and the blueprint
 * content pages) and each defines its own `--*` properties. This collects every
 * definition into one machine-readable file so a token rename, a removed value or
 * a new family is visible in review instead of hiding in a 2,800-rule file.
 * It does not rewrite the CSS; `tools/qa/check-css.mjs` still proves every used
 * token is defined.
 *
 *   node tools/qa/design-tokens.mjs --write
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeJSONIfChanged } from '../build/write-json.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'data', 'design-tokens.json');

const FILES = ['pages.css', 'site-chrome.css', 'styles/blueprint.css', 'styles/index.css', 'styles/bulk.css'];

const readJson = (file, fallback) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
};

export function collectDesignTokens({ root = ROOT } = {}) {
  const files = [];
  const tokens = new Map();
  for (const relative of FILES) {
    const file = path.join(root, relative);
    if (!fs.existsSync(file)) continue;
    const source = fs.readFileSync(file, 'utf8');
    const definitions = [];
    for (const match of source.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;}{]+);/gi)) {
      const name = match[1];
      const value = match[2].trim();
      definitions.push({ name, value });
      if (!tokens.has(name)) tokens.set(name, []);
      tokens.get(name).push({ file: relative, value });
    }
    files.push({ file: relative, definitions: definitions.length, unique: new Set(definitions.map((item) => item.name)).size });
  }
  const payload = {
    generated_at: '',
    files,
    total: tokens.size,
    tokens: Object.fromEntries([...tokens.entries()].sort(([a], [b]) => a.localeCompare(b))),
  };
  const previous = readJson(OUT, null);
  const unchanged = previous && previous.generated_at &&
    JSON.stringify({ ...previous, generated_at: '' }) === JSON.stringify({ ...payload, generated_at: '' });
  payload.generated_at = unchanged ? previous.generated_at : new Date().toISOString();
  return payload;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const payload = collectDesignTokens();
  if (process.argv.includes('--write')) {
    writeJSONIfChanged(OUT, payload);
  }
  console.log(`Design tokens: ${payload.total} name(s) across ${payload.files.length} stylesheet(s).`);
}
