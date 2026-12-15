import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const DIST = path.resolve(process.env.SITE_HTML_BASE || '.pages-dist');

test('every major page advertises the RSS and JSON feeds', () => {
  for (const file of ['index.html', 'visa.html', 'help.html', 'status.html', 'data.html', 'new-delhi-visa-decisions.html']) {
    const html = fs.readFileSync(path.join(DIST, file), 'utf8');
    assert.match(html, /type="application\/rss\+xml"[^>]+href="\/feed\.xml"/, `${file} has no RSS link`);
    assert.match(html, /type="application\/feed\+json"[^>]+href="\/official-file-feed\.json"/, `${file} has no JSON feed link`);
  }
});
