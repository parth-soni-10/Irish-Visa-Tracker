import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const ROOT = new URL('../', import.meta.url);

function read(relativePath) {
  return fs.readFileSync(new URL(relativePath, ROOT), 'utf8');
}

test('static CSP allows the Cloudflare Insights RUM endpoint', () => {
  const policy = read('_headers')
    .split(/\r?\n/)
    .find((line) => line.trim().startsWith('Content-Security-Policy:'));
  assert.ok(policy, 'expected a Content-Security-Policy line in _headers');

  const connectSrc = policy.match(/connect-src ([^;]+);/)?.[1] || '';
  assert.match(connectSrc, /https:\/\/cloudflareinsights\.com/);
});

test('router CSP allows the Cloudflare Insights RUM endpoint', () => {
  const router = read('functions/_lib/core/_router-shared.js');
  assert.match(
    router,
    /connect-src 'self' https:\/\/fcm\.googleapis\.com https:\/\/cloudflareinsights\.com https:\/\/www\.google-analytics\.com https:\/\/region1\.google-analytics\.com;/
  );
});
