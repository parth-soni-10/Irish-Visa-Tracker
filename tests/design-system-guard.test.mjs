import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { auditCss, collectTokenValues, findRawTokenUses } from '../tools/qa/design-system-guard.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tokensCss = fs.readFileSync(path.join(ROOT, 'styles/design-tokens.css'), 'utf8');

test('page CSS uses tokens instead of raw values that have tokens', () => {
  const violations = findRawTokenUses({ root: ROOT });
  assert.deepEqual(
    violations,
    [],
    violations.slice(0, 10).map((v) => `${v.file}:${v.line} raw ${v.kind} ${v.value} -> ${v.token}`).join('\n')
  );
});

test('the design-system guard catches raw values when a token exists', () => {
  const tokens = collectTokenValues(tokensCss);
  const violations = auditCss(
    '.x { color: #171717; padding: 8px; font-size: 13px; border-radius: 6px; border: 1px solid #ffffff; box-shadow: 0 1px 2px rgba(0,0,0,0.03); }',
    tokens,
    'fixture.css'
  );
  const kinds = new Set(violations.map((v) => v.kind));
  assert.deepEqual([...kinds].sort(), ['border', 'color', 'font-size', 'radius', 'shadow', 'spacing']);
});

test('token values stay equal to the site values they replace', () => {
  const tokens = collectTokenValues(tokensCss);
  assert.ok(tokens.color.has('#171717'));
  assert.ok(tokens.color.has('#0b1220'));
  assert.ok(tokens.spacing.has('8px'));
  assert.ok(tokens['font-size'].has('13px'));
  assert.ok(tokens.radius.has('6px'));
  assert.ok(tokens.border.has('1px'));
});
