import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildNewsletter } from '../tools/data/newsletter.mjs';

test('the newsletter is a data-derived draft with no tracking claim', async () => {
  const issue = await buildNewsletter();
  assert.match(issue.month, /^\d{4}-\d{2}$/);
  assert.match(issue.markdown, /^# Irish Visa Decision Tracker/m);
  assert.match(issue.markdown, /## The month in numbers/);
  assert.match(issue.markdown, /## Community/);
  assert.match(issue.markdown, /Not immigration advice/);
  assert.match(issue.markdown, /no tracking pixel/i);
  assert.ok(issue.totals.total > 0);
});
