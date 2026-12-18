#!/usr/bin/env node
/**
 * Subset the self-hosted fonts to the characters this site actually renders.
 *
 * The files in /fonts started life as Google Fonts Latin subsets. They still
 * carried glyphs (and hunking tables) for characters no page prints, which is
 * ~12 KB per content page once the four preloaded faces are counted. This
 * tool rebuilds them from the repository text with fontTools' pyftsubset.
 *
 * It is deliberately explicit rather than part of `npm run build`: Cloudflare
 * Pages only guarantees Node, and a build step that needs Python fontTools
 * would fail there. Run it after adding copy, and commit the regenerated
 * fonts plus fonts/subset-manifest.json.
 *
 *   npm run fonts:subset          rewrite the fonts and the manifest
 *   node tools/build/subset-fonts.mjs --check
 *                                 fail if site text contains a character the
 *                                 committed subset was not asked to keep
 *
 * Latin-1 (U+00A0-U+00FF) is always kept because community submissions and
 * place names use it freely; the rest is read out of the repository.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FONTS = [
  'chakra-petch-500',
  'chakra-petch-600',
  'ibm-plex-mono-400',
  'ibm-plex-mono-500',
  'ibm-plex-sans-var',
  'inter-latin',
];
const MANIFEST = path.join(ROOT, 'fonts', 'subset-manifest.json');

/** Text this site can put in front of a visitor. */
function sourceFiles() {
  const files = [];
  const add = (pattern) => {
    for (const name of fs.readdirSync(ROOT)) {
      if (pattern.test(name)) files.push(path.join(ROOT, name));
    }
  };
  add(/\.(html|md)$/i);
  for (const dir of ['data', 'scripts', 'styles', 'seasonal', 'reports', 'decisions', 'monthly-report', 'refusal-reasons']) {
    const full = path.join(ROOT, dir);
    if (!fs.existsSync(full)) continue;
    for (const entry of fs.readdirSync(full, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      if (/\.(json|js|css|html|md)$/i.test(entry.name)) files.push(path.join(full, entry.name));
    }
  }
  return files;
}

export function siteCharacters() {
  const chars = new Set();
  for (let code = 0x20; code <= 0x7e; code += 1) chars.add(String.fromCodePoint(code));
  for (let code = 0xa0; code <= 0xff; code += 1) chars.add(String.fromCodePoint(code));
  for (const file of sourceFiles()) {
    let text = '';
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    for (const ch of text) {
      const code = ch.codePointAt(0);
      if (code >= 0x20 && code !== 0x7f) chars.add(ch);
    }
  }
  chars.delete('\ufeff');
  chars.delete('\u200b');
  return [...chars].sort().join('');
}

function fontToolsAvailable() {
  const probe = spawnSync('python', ['-c', 'import fontTools'], { stdio: 'ignore' });
  return probe.status === 0;
}

function readManifest() {
  try {
    return JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
  } catch {
    return null;
  }
}

function check() {
  const wanted = siteCharacters();
  const manifest = readManifest();
  if (!manifest?.characters) {
    console.error('fonts/subset-manifest.json is missing. Run: npm run fonts:subset');
    return 1;
  }
  const kept = new Set([...manifest.characters]);
  const missing = [...wanted].filter((ch) => !kept.has(ch));
  if (missing.length) {
    console.error('Site text uses characters the font subset does not keep:');
    console.error('  ' + missing.map((ch) => `${JSON.stringify(ch)} U+${ch.codePointAt(0).toString(16).toUpperCase()}`).join(', '));
    console.error('Run: npm run fonts:subset');
    return 1;
  }
  const missingFiles = FONTS.filter((name) => !fs.existsSync(path.join(ROOT, 'fonts', `${name}.woff2`)));
  if (missingFiles.length) {
    console.error('Missing font files: ' + missingFiles.join(', '));
    return 1;
  }
  console.log(`Font subset OK: ${kept.size} characters kept, ${FONTS.length} files present.`);
  return 0;
}

function subset() {
  if (!fontToolsAvailable()) {
    console.error('Python fontTools is required: pip install fonttools brotli');
    return 1;
  }
  const characters = siteCharacters();
  const textFile = path.join(ROOT, 'fonts', 'subset-chars.txt');
  fs.writeFileSync(textFile, characters, 'utf8');

  const rows = [];
  for (const name of FONTS) {
    const input = path.join(ROOT, 'fonts', `${name}.woff2`);
    if (!fs.existsSync(input)) {
      console.error(`Missing ${input}`);
      return 1;
    }
    const before = fs.statSync(input).size;
    const output = `${input}.subset`;
    const result = spawnSync(
      'python',
      [
        '-m', 'fontTools.subset', input,
        `--text-file=${textFile}`,
        '--flavor=woff2',
        '--layout-features=*',
        `--output-file=${output}`,
      ],
      { encoding: 'utf8' },
    );
    if (result.status !== 0) {
      console.error(`pyftsubset failed for ${name}`);
      console.error(result.stderr || result.stdout);
      return 1;
    }
    fs.renameSync(output, input);
    const after = fs.statSync(input).size;
    rows.push({ font: `${name}.woff2`, before, after });
    console.log(`  ${name}: ${(before / 1024).toFixed(1)} KB -> ${(after / 1024).toFixed(1)} KB`);
  }

  fs.writeFileSync(
    MANIFEST,
    JSON.stringify({
      note: 'Generated by tools/build/subset-fonts.mjs. Characters are kept in every font; glyphs a face does not contain fall back per character.',
      characters,
      fonts: rows,
    }, null, 2) + '\n',
  );
  fs.rmSync(textFile, { force: true });
  console.log(`Fonts subset to ${[...characters].length} characters. Manifest: fonts/subset-manifest.json`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const code = process.argv.includes('--check') ? check() : subset();
  process.exit(code);
}
