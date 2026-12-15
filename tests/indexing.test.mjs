import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { PAGES } from '../tools/build/site-chrome.mjs';

const SITE = 'https://irishvisaupdatetracker.pages.dev';
// /visa is the only content page allowed to be noindex. The 404 page is an
// error page, not content, and must also stay out of the index.
const ALLOWED_NOINDEX_ROUTE = '/visa';
const ERROR_PAGE = '404.html';

function robotsContent(html) {
  const tag = (html.match(/<meta[^>]+name=["']robots["'][^>]*>/i) || [])[0] || '';
  return (tag.match(/content=["']([^"']*)["']/i) || [])[1] || '';
}

function headerBlocks(headers) {
  const blocks = new Map();
  for (const chunk of headers.replace(/\r\n/g, '\n').split(/\n\n+/)) {
    const lines = chunk.split('\n').map((line) => line.trim()).filter(Boolean);
    const start = lines.findIndex((line) => line.startsWith('/'));
    if (start === -1) continue;
    blocks.set(lines[start], lines.slice(start + 1).join('\n'));
  }
  return blocks;
}

test(`only ${ALLOWED_NOINDEX_ROUTE} is allowed to be noindex`, async () => {
  for (const page of PAGES) {
    const html = await readFile(page.file, 'utf8');
    const robots = robotsContent(html);

    if (page.route === ALLOWED_NOINDEX_ROUTE) {
      assert.match(robots, /noindex/i, `${page.file} must stay noindex`);
      assert.match(robots, /follow/i, `${page.file} must keep follow`);
      continue;
    }
    if (page.file === ERROR_PAGE) {
      assert.match(robots, /noindex/i, 'the 404 page must stay noindex');
      continue;
    }

    assert.doesNotMatch(
      robots,
      /noindex/i,
      `${page.file} must not be noindex; ${ALLOWED_NOINDEX_ROUTE} is the only content page allowed`,
    );
    const expected = page.route === '/' ? `${SITE}/` : `${SITE}${page.route}`;
    const canonical = (html.match(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i) || [])[1] || '';
    assert.equal(canonical, expected, `${page.file} needs a self-canonical`);
  }

  const blocks = headerBlocks(await readFile('_headers', 'utf8'));

  for (const page of PAGES) {
    if (page.route === ALLOWED_NOINDEX_ROUTE || page.file === ERROR_PAGE) continue;
    for (const selector of [page.route, page.route === '/' ? '/' : `${page.route}.html`]) {
      assert.doesNotMatch(
        blocks.get(selector) || '',
        /X-Robots-Tag:\s*noindex/i,
        `${selector} must not be noindex in _headers`,
      );
    }
  }

  for (const selector of [ALLOWED_NOINDEX_ROUTE, `${ALLOWED_NOINDEX_ROUTE}.html`]) {
    assert.match(blocks.get(selector) || '', /X-Robots-Tag:\s*noindex/i, `${selector} must stay noindex`);
  }
  assert.match(blocks.get('/404.html') || '', /X-Robots-Tag:\s*noindex/i, 'the 404 page must stay noindex');
});
