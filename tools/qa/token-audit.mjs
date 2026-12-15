#!/usr/bin/env node
/**
 * Token audit.
 *
 * Reads variable *names* from `.dev.vars` (never values) and checks whether the
 * code or a workflow references each name. A name with no reference is a
 * candidate for removal or rotation. The tool does not change a secret; it
 * prints the safe procedure.
 *
 *   node tools/qa/token-audit.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const readNames = (file) => {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#') && line.includes('='))
    .map((line) => line.split('=')[0].trim())
    .filter(Boolean);
};

function sourceText(root) {
  const dirs = ['functions', 'scripts', 'tools', '.github'];
  const out = [];
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(js|mjs|yml|yaml)$/.test(entry.name)) out.push(fs.readFileSync(full, 'utf8'));
    }
  };
  for (const dir of dirs) walk(path.join(root, dir));
  return out.join('\n');
}

export function auditTokens({ root = ROOT, varsPath } = {}) {
  const file = varsPath || path.join(root, '.dev.vars');
  const names = [...new Set(readNames(file))].sort();
  const sources = sourceText(root);
  return names.map((name) => ({
    name,
    referenced: sources.includes(name),
    status: sources.includes(name) ? 'used' : 'unused',
  }));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const rows = auditTokens();
  if (!rows.length) {
    console.log('Token audit: no .dev.vars file here; nothing to inspect.');
    process.exit(0);
  }
  for (const row of rows) {
    console.log(`${row.referenced ? 'used  ' : 'UNUSED'} ${row.name}`);
  }
  const unused = rows.filter((row) => !row.referenced);
  if (unused.length) {
    console.log('');
    console.log('Unused names are candidates for removal, not proof of a leak. Rotate a secret only if it may have been exposed:');
    console.log('1. Create the replacement in the provider console.');
    console.log('2. Update the GitHub environment secret or Pages secret.');
    console.log('3. Revoke the old value.');
    console.log('4. Remove the local name and record the date in docs/services.md.');
  }
}
