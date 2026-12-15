import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

test('the manual a11y pass covers search, result, alert and status', () => {
  const script = read('tools/qa/a11y-manual-check.mjs');
  assert.match(script, /skip-link/);
  assert.match(script, /result-focus/);
  assert.match(script, /lookup-result-title/);
  assert.match(script, /status/);
  assert.match(script, /forcedColors/);
  assert.match(script, /640/);
  const runbook = read('docs/runbooks/manual-a11y.md');
  for (const item of ['screen reader', 'Escape', 'High Contrast', 'Reduced motion', '200% zoom']) {
    assert.match(runbook, new RegExp(item, 'i'));
  }
  assert.match(runbook, /Reviewed by:/);
});
