import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const router = fs.readFileSync(path.join(ROOT, 'functions', '_lib/core/_router.js'), 'utf8');

test('the acknowledge-only scraper trigger is gone', () => {
  assert.doesNotMatch(router, /['"]\/api\/scraper\/trigger['"]/);
  assert.match(router, /deliberately no \/api\/scraper\/trigger route/);
  assert.doesNotMatch(router, /Actual scraping runs via GitHub Actions on schedule; this endpoint acknowledges/);
});

test('preview read-only policy does not whitelist a removed trigger', () => {
  const middleware = fs.readFileSync(path.join(ROOT, 'functions', '_middleware.js'), 'utf8');
  assert.doesNotMatch(middleware, /scraper\/trigger/);
  assert.match(middleware, /READ_ONLY_POST_PATHS/);
});
