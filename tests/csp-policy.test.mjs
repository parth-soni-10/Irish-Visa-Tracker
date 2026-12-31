import assert from 'node:assert/strict';
import { test } from 'node:test';

import { contentSecurityPolicy, handleCspReport } from '../functions/_lib/core/_router.js';
import { THEME_PREPAINT_HASH } from '../tools/build/theme-prepaint.mjs';

function directives() {
  const map = new Map();
  for (const part of contentSecurityPolicy().split(';')) {
    const [name, ...values] = part.trim().split(/\s+/).filter(Boolean);
    if (name) map.set(name, values);
  }
  return map;
}

test('the CSP keeps the script and connect origins on a short allowlist', () => {
  const csp = directives();
  assert.deepEqual(csp.get('default-src'), ["'self'"]);
  assert.deepEqual(csp.get('object-src'), ["'none'"]);
  assert.deepEqual(csp.get('frame-ancestors'), ["'none'"]);
  const scripts = csp.get('script-src') || [];
  const allowed = new Set([
    "'self'",
    'https://cdn.jsdelivr.net',
    'https://static.cloudflareinsights.com',
    'https://www.googletagmanager.com',
    "'sha256-y9NfIt+VQhXtz5fOuPgDU76ZBZsrnmhkiiAmJSA8PD8='",
    `'${THEME_PREPAINT_HASH}'`,
  ]);
  for (const source of scripts) assert.ok(allowed.has(source), `unexpected script-src origin ${source}`);
  assert.ok(!scripts.includes("'unsafe-inline'"));
  assert.ok(!scripts.includes("'unsafe-eval'"));
  assert.deepEqual(csp.get('connect-src'), [
    "'self'",
    'https://fcm.googleapis.com',
    'https://cloudflareinsights.com',
    'https://www.google-analytics.com',
    'https://region1.google-analytics.com',
  ]);
  assert.deepEqual(csp.get('report-uri'), ['/api/csp-report']);
});

test('a CSP report is sanitized and never logs the query string', async () => {
  const lines = [];
  const originalWarn = console.warn;
  console.warn = (line) => { lines.push(String(line)); };
  let response;
  try {
    response = await handleCspReport(new Request('https://tracker.test/api/csp-report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/csp-report' },
      body: JSON.stringify({
        'csp-report': {
          'document-uri': 'https://tracker.test/visa?q=87153462',
          'blocked-uri': 'https://evil.example/steal',
          'violated-directive': 'script-src',
        },
      }),
    }));
  } finally {
    console.warn = originalWarn;
  }
  assert.equal(response.status, 204);
  const logged = lines.join('\n');
  assert.match(logged, /csp_report/);
  assert.match(logged, /\/visa/);
  assert.ok(!logged.includes('87153462'), 'the report must not log the query string');
  assert.ok(!logged.includes('/steal'), 'the report must not log the blocked path');
});
