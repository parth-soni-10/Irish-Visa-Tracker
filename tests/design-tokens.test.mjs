import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { collectDesignTokens } from '../tools/qa/design-tokens.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('the design-token registry covers the stylesheet families', () => {
  const report = collectDesignTokens({ root: ROOT });
  assert.ok(report.total > 40);
  assert.ok(report.tokens['--ink'], 'pages token is registered');
  assert.ok(report.tokens['--sc-ink'], 'site chrome token is registered');
  assert.ok(report.tokens['--bp-ink'], 'blueprint token is registered');
  for (const file of report.files) {
    assert.ok(fs.existsSync(path.join(ROOT, file.file)), `${file.file} is missing`);
  }
  const committed = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'design-tokens.json'), 'utf8'));
  assert.equal(committed.total, report.total, 'run npm run tokens after changing a token');
});
