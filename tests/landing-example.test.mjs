import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

// 48850812 was shown as "not a real applicant" while it was a published New
// Delhi decision, so the page both printed someone's application number and
// claimed it was fake. The example has to be a number no office has published.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');

function exampleFrom(source, pattern) {
  const match = source.match(pattern);
  assert.ok(match, 'the copy still shows an 8-digit example');
  return match[1];
}

test('the example application number is not a published application (+1 more)', async () => {
  await (async () => {
    const example = exampleFrom(read('index.html'), /Example: <strong>(\d{8})<\/strong>/);
    const data = JSON.parse(read('data/visa_decisions.json'));
    const rows = Array.isArray(data) ? data : data.rows || data.decisions || [];
    const published = rows.some(
      (row) => String(Array.isArray(row) ? row[1] : row.applicationNumber) === example
    );
    assert.equal(published, false, example + ' is a published application, so it cannot be the example');
  })();

  await (async () => {
    // The homepage hint, the in-app hint and every search placeholder have to
    // offer the same number, or a reader can copy one that is a real person.
    const example = exampleFrom(read('index.html'), /Example: <strong>(\d{8})<\/strong>/);
    assert.equal(exampleFrom(read('scripts/index.js'), /Example: <strong>(\d{8})<\/strong>/), example);

    for (const page of fs.readdirSync(ROOT).filter((name) => name.endsWith('.html'))) {
      for (const match of read(page).matchAll(/e\.g\. (\d{8})/g)) {
        assert.equal(match[1], example, page + ' offers a different example number');
      }
    }
  })();
});
