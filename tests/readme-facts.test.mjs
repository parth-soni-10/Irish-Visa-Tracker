import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { readmeDataFacts, renderReadmeFacts } from '../tools/readme-facts.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));

// A CRLF checkout is the same text; only the generated words are under test.
function withoutCrlf(text) {
  return String(text).replace(/\r\n/g, '\n');
}

test('README data facts are generated from the manifest, not hand-maintained', () => {
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  const block = readme.match(/<!-- data-facts:start -->[\s\S]*?<!-- data-facts:end -->/)?.[0];
  assert.ok(block, 'README needs the data-facts markers');
  assert.equal(withoutCrlf(block), withoutCrlf(renderReadmeFacts(readmeDataFacts(ROOT))));

  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'data_manifest.json'), 'utf8'));
  const latest = manifest.offices.reduce((sum, office) => sum + Number(office.decisions || 0), 0);
  const archive = manifest.offices.reduce((sum, office) => sum + Number(office.archive_decisions || 0), 0);
  assert.ok(block.includes(latest.toLocaleString('en-US')), `latest rows ${latest}`);
  assert.ok(block.includes(archive.toLocaleString('en-US')), `archive rows ${archive}`);
});
