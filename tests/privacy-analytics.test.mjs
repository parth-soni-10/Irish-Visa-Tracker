import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { PRIVACY_MARKDOWN } from '../functions/_lib/content/_agent-docs.js';
import { GA_MEASUREMENT_ID } from '../tools/build/analytics-tag.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(ROOT, 'privacy.html'), 'utf8');

test('privacy notice names Google Analytics, its cookies and how to block it', () => {
  assert.equal(GA_MEASUREMENT_ID, 'G-R4XS5QG7CK');
  for (const [label, text] of [['privacy.html', html], ['PRIVACY_MARKDOWN', PRIVACY_MARKDOWN]]) {
    assert.match(text, /Google Analytics 4/, `${label}: missing Google Analytics 4`);
    assert.ok(text.includes(GA_MEASUREMENT_ID), `${label}: missing measurement ID`);
    assert.match(text, /_ga_R4XS5QG7CK/, `${label}: missing GA4 cookie name`);
    assert.match(text, /cookie banner/, `${label}: does not say there is no cookie banner`);
    assert.match(text, /tools\.google\.com\/dlpage\/gaoptout/, `${label}: missing opt-out link`);
    assert.match(text, /blocking it does not stop you using/i, `${label}: missing block reassurance`);
    assert.doesNotMatch(text, /no analytics product/i, `${label}: stale no-analytics claim`);
    assert.doesNotMatch(text, /no cookie to consent to/i, `${label}: stale no-cookie claim`);
  }
  assert.match(html, /Last updated 29 December 2026/);
  assert.match(PRIVACY_MARKDOWN, /\*\*Last updated:\*\* 29 December 2026/);
});
