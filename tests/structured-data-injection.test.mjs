import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const DIST = path.resolve(process.env.SITE_HTML_BASE || '.pages-dist');

function htmlFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) htmlFiles(file, out);
    else if (entry.name.endsWith('.html')) out.push(file);
  }
  return out;
}

test('structured data is valid JSON and cannot break out of its script block', () => {
  const files = htmlFiles(DIST);
  assert.ok(files.length > 0, 'run npm run build first');
  let blocks = 0;
  for (const file of files) {
    const html = fs.readFileSync(file, 'utf8');
    for (const match of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
      blocks += 1;
      assert.doesNotMatch(match[1], /<\/script/i, `${path.basename(file)} has a closing script tag inside JSON-LD`);
      assert.doesNotThrow(() => JSON.parse(match[1]), `${path.basename(file)} has invalid JSON-LD`);
    }
  }
  assert.ok(blocks > 0, 'no JSON-LD blocks were found');
});
