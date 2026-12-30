import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('the home page lazy-loads the below-fold brand mark and sizes both images', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const images = [...html.matchAll(/<img\b[^>]*>/gi)].map((match) => match[0]);
  assert.equal(images.length, 2, 'the home page has the header and footer brand marks');
  for (const image of images) {
    assert.match(image, /\bwidth="24"\s+height="24"/, 'intrinsic dimensions reserve space');
  }
  const header = images.find((image) => image.startsWith('<img src="/icon.svg" alt="" width="24" height="24">'));
  const footer = images.find((image) => /\bloading="lazy"/.test(image));
  assert.ok(header, 'the above-fold header mark stays eager');
  assert.ok(footer, 'the below-fold footer mark is lazy');
  assert.equal(images.filter((image) => /\bloading="lazy"/.test(image)).length, 1);
  // Both marks are the same 24 px SVG. SVG has no pixels to select with srcset,
  // so a candidate list would add bytes without improving anything.
  assert.doesNotMatch(html, /<img[^>]+icon\.svg[^>]+srcset/);
});

test('the lazy mark is part of the generated shared chrome on every page', () => {
  const generator = fs.readFileSync(path.join(ROOT, 'tools/build/site-chrome.mjs'), 'utf8');
  assert.match(generator, /<img src="\/icon\.svg" alt="" width="24" height="24" loading="lazy">/);
});
