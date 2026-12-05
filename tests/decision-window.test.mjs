import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

test('the status page exposes a personal decision-window estimator', () => {
  const html = read('status.html');
  assert.match(html, /id="decision-window-form"/);
  assert.match(html, /id="decision-window-office"/);
  assert.match(html, /id="decision-window-visa"/);
  assert.match(html, /id="decision-window-applied"/);
  assert.match(html, /id="decision-window-result"/);

  const script = read('scripts/status-1.js');
  assert.match(script, /function initDecisionWindow/);
  assert.match(script, /initDecisionWindow\(\)/);
  assert.match(script, /\/api\/predict/);
  // The UI must not claim a calibrated confidence interval.
  assert.match(script, /not a confidence interval/i);
});
