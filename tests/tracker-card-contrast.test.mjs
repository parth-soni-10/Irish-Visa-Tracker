import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

test('the tracker card does not fade its background while the deferred sheet loads', () => {
  // The visa card's blue background is in the deferred index-extras.css. A
  // background transition here let the nightly axe audit read a half-faded card
  // and report the four tracker spans as colour-contrast failures.
  const css = read('styles/blueprint.css');
  const block = css.match(/#visa-dash \.tracker-card \{[^}]*\}/);
  assert.ok(block, 'the blueprint tracker card rule exists');
  assert.match(block[0], /transition:\s*none/);
  assert.doesNotMatch(block[0], /transition:\s*background-color/);
});

test('gitleaks allowlists the old localStorage field name, not a credential', () => {
  const config = read('.gitleaks.toml');
  assert.match(config, /'''stamp1g-expiry'''/);
});
