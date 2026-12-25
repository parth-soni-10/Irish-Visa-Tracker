import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const ROOT = new URL('../', import.meta.url);

test('the alert sign-up area has an email form and the Spam note', async () => {
  const index = await readFile(new URL('scripts/index.js', ROOT), 'utf8');
  const tabs = await readFile(new URL('scripts/index-tabs.js', ROOT), 'utf8');
  assert.match(index, /id="email-alert-form"|EMAIL_ALERT_FORM_HTML/);
  assert.match(tabs, /id="email-alert-form"/);
  assert.match(index, /Alerts may land in Spam because mail is sent without a custom domain, so check the Spam folder\./);
  assert.match(index, /EMAIL_ALERT_FORM_HTML[\s\S]*id="email-alert-spam"/);
  assert.match(tabs, /\/api\/alerts\/email/);
});

test('the data headers allow a short edge copy and browser revalidation', async () => {
  const headers = await readFile(new URL('_headers', ROOT), 'utf8');
  const block = headers.split(/\r?\n\r?\n/).find((part) => /^\/data\/\*/m.test(part));
  assert.ok(block, '/data/* block is missing');
  assert.match(block, /Cache-Control: public, max-age=0, must-revalidate/);
  assert.match(block, /CDN-Cache-Control: public, s-maxage=60, stale-while-revalidate=300/);
  assert.doesNotMatch(block, /no-store/);
});
