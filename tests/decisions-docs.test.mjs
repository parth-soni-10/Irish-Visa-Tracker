import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

test('the custom-domain decision is recorded with review dates', () => {
  const doc = read('docs/custom-domain.md');
  assert.match(doc, /decided 5 December 2026/);
  assert.match(doc, /28 November 2027/);
  assert.match(doc, /28 May 2027/);
  assert.match(doc, /Stay on `pages\.dev` for now/);
});

test('the legal and sustainability artifacts are explicit about their status', () => {
  const legal = read('docs/legal-review-packet.md');
  assert.match(legal, /prepared, not reviewed/);
  assert.match(legal, /Questions for the reviewer/);
  const sustainability = read('docs/sustainability.md');
  assert.match(sustainability, /free, independent and ad-free/);
  assert.match(sustainability, /Unrestricted donations/);
  assert.match(sustainability, /Not used:.*advertising/);
});

test('the admin token is verified unused and the rotation procedure is recorded', () => {
  const doc = read('docs/security/token-rotation.md');
  assert.match(doc, /ADMIN_DASHBOARD_TOKEN/);
  assert.match(doc, /no route/i);
  assert.match(doc, /tools\/qa\/token-audit\.mjs/);
  assert.match(doc, /explicit authorization/);
});

test('the pre-2026 backfill refuses to invent history', () => {
  const doc = read('docs/pre-2026-backfill.md');
  assert.match(doc, /does not publish pre-2026 decision rows/);
  assert.match(doc, /available: false/);
  assert.match(doc, /checksum/);
});
