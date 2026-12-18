#!/usr/bin/env node
/**
 * Give each major surface its own Open Graph image.
 *
 * The office pages and monthly reports already carry a card with their own
 * numbers. Everything else shared the one generic `og-image.png`, so a link to
 * /help, /data or /wait-times looked identical in Telegram, WhatsApp and
 * forums. This rewrites `og:image` (and the alt text) in the built pages to the
 * matching `assets/social/surface-<key>.png`.
 *
 *   node tools/build/surface-og.mjs --dist .pages-dist
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { SURFACES } from './social-cards.mjs';
import { SITE_ORIGIN } from './site-config.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export function injectSurfaceOg({ distDir } = {}) {
  const dir = path.resolve(distDir || path.join(ROOT, '.pages-dist'));
  let changed = 0;
  const applied = [];
  for (const surface of SURFACES) {
    const file = path.join(dir, surface.file);
    if (!fs.existsSync(file)) continue;
    const before = fs.readFileSync(file, 'utf8');
    let html = before;
    const url = `${SITE_ORIGIN}/assets/social/surface-${surface.key}.png`;
    const alt = `${surface.title} — ${surface.subtitle}`;

    html = html.replace(
      /(<meta\s+property="og:image"\s+content=")[^"]*(")/i,
      `$1${url}$2`
    );
    html = html.replace(
      /(<meta\s+name="twitter:image"\s+content=")[^"]*(")/i,
      `$1${url}$2`
    );
    if (/property="og:image:alt"/i.test(html)) {
      html = html.replace(
        /(<meta\s+property="og:image:alt"\s+content=")[^"]*(")/i,
        `$1${alt}$2`
      );
    } else if (/property="og:image"/i.test(html)) {
      html = html.replace(
        /(<meta\s+property="og:image"[^>]*>)/i,
        `$1\n<meta property="og:image:alt" content="${alt}">`
      );
    }
    if (html !== before) {
      fs.writeFileSync(file, html);
      changed += 1;
      applied.push(surface.file);
    }
  }
  return { changed, surfaces: SURFACES.length, files: applied, dir };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const flag = process.argv.indexOf('--dist');
  const distDir = flag >= 0 ? process.argv[flag + 1] : undefined;
  const result = injectSurfaceOg({ distDir });
  console.log(
    `Surface OG images: ${result.changed}/${result.surfaces} page(s) updated` +
    (result.changed ? ` (${result.files.length} files)` : '') + '.'
  );
}
