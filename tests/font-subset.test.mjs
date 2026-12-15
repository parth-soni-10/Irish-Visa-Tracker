import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { siteCharacters } from '../tools/build/subset-fonts.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('the committed font subset keeps every character the site prints', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'fonts', 'subset-manifest.json'), 'utf8'));
  const kept = new Set([...manifest.characters]);
  const missing = [...siteCharacters()].filter((ch) => !kept.has(ch));
  assert.deepEqual(
    missing.map((ch) => `${ch} U+${ch.codePointAt(0).toString(16).toUpperCase()}`),
    [],
    'site text uses characters the subset dropped; run: npm run fonts:subset',
  );
});

test('every subset font file exists and is a woff2', () => {
  for (const name of ['chakra-petch-500', 'chakra-petch-600', 'ibm-plex-mono-400', 'ibm-plex-mono-500', 'ibm-plex-sans-var', 'inter-latin']) {
    const file = path.join(root, 'fonts', `${name}.woff2`);
    assert.ok(fs.existsSync(file), `${name}.woff2 is missing`);
    assert.equal(fs.readFileSync(file).subarray(0, 4).toString('latin1'), 'wOF2', `${name}.woff2 is not woff2`);
  }
});
