import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { statusFreshnessBlocks } from '../tools/deploy-pages.mjs';

// The build injects the status history and footer from data/freshness.json.
// The committed source page used to keep an older build's timestamps, so a
// plain `node --test` read a stale page and failed. This guard makes that
// mismatch a test failure instead of a mystery.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

function between(html, start, end) {
  const from = html.indexOf(start);
  const to = html.indexOf(end);
  if (from < 0 || to < 0 || to <= from) return null;
  return html.slice(from + start.length, to);
}

test('the committed status page matches the freshness data', () => {
  const html = read('status.html');
  const { history, footer } = statusFreshnessBlocks();
  assert.equal(
    between(html, '<!-- freshness-history:start -->', '<!-- freshness-history:end -->'),
    history,
    'root status.html is stale: run npm run build',
  );
  assert.equal(
    between(html, '<!-- freshness-footer:start -->', '<!-- freshness-footer:end -->'),
    footer,
    'root status.html is stale: run npm run build',
  );
});
