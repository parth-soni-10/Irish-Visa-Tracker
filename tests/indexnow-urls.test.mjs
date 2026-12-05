import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { buildIndexNowUrls, collectIndexNowFingerprints } from '../tools/indexnow.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));

test('every IndexNow URL still maps to a built page', () => {
  const urls = buildIndexNowUrls();
  const { missing } = collectIndexNowFingerprints(urls, path.join(ROOT, '.pages-dist'));
  assert.deepEqual(missing, [], 'IndexNow must not submit a URL the build no longer emits');
});
