import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const ROOT = new URL('../', import.meta.url);

async function read(name) {
  return readFile(new URL(name, ROOT), 'utf8');
}

test('the homepage and static assets bypass the catch-all Pages Function', async () => {
  const routes = JSON.parse(await read('_routes.json'));
  assert.equal(routes.version, 1);
  assert.deepEqual(routes.include, ['/*']);
  for (const path of ['/', '/index.html', '/styles/*', '/scripts/*', '/fonts/*', '/assets/*', '/data/*',
    '/analytics-chart.css', '/pages.css', '/site-chrome.css', '/site-chrome.js', '/manifest.json',
    '/sw.js', '/robots.txt', '/sitemap.xml', '/llms.txt', '/icon-192.png', '/og-image.png']) {
    assert.ok(routes.exclude.includes(path), `${path} must bypass the Function`);
  }
  // Dynamic pages and APIs still need the router for Markdown negotiation,
  // redirects and data shaping.
  for (const path of ['/api/*', '/reports/*', '/new-delhi-visa-decisions', '/search-coverage']) {
    assert.ok(!routes.exclude.includes(path), `${path} must stay on the Function`);
  }
  const deploy = await read('tools/build/deploy-config.mjs');
  assert.match(deploy, /'_routes\.json'/);
});
