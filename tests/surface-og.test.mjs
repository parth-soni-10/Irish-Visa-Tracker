import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { SURFACES } from '../tools/build/social-cards.mjs';
import { injectSurfaceOg } from '../tools/build/surface-og.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('each major surface has its own page, card key and checked-in image', () => {
  const keys = new Set();
  const files = new Set();
  for (const surface of SURFACES) {
    assert.ok(!keys.has(surface.key), `duplicate card key ${surface.key}`);
    assert.ok(!files.has(surface.file), `duplicate page ${surface.file}`);
    keys.add(surface.key);
    files.add(surface.file);
    assert.ok(fs.existsSync(path.join(ROOT, surface.file)), `${surface.file} is missing`);
    assert.ok(
      fs.existsSync(path.join(ROOT, 'assets', 'social', `surface-${surface.key}.png`)),
      `surface-${surface.key}.png is not committed`
    );
  }
});

test('the injector rewrites og:image and its alt on a built page', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iv-surface-og-'));
  try {
    const surface = SURFACES.find((entry) => entry.key === 'help');
    fs.writeFileSync(path.join(dir, surface.file), [
      '<meta property="og:title" content="Help">',
      '<meta property="og:image" content="https://example.test/og-image.png">',
      '<meta property="og:image:alt" content="old alt">',
    ].join('\n'));

    const result = injectSurfaceOg({ distDir: dir });
    assert.equal(result.changed, 1);
    const html = fs.readFileSync(path.join(dir, surface.file), 'utf8');
    assert.match(html, new RegExp(`/assets/social/surface-${surface.key}\\.png`));
    assert.match(html, new RegExp(surface.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.doesNotMatch(html, /og-image\.png/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
