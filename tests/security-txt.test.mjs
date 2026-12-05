import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

test('security.txt carries the RFC 9116 contact fields', () => {
  const text = fs.readFileSync('security.txt', 'utf8');
  assert.match(text, /^Contact: mailto:[^@\s]+@[^@\s]+$/m);
  assert.match(text, /^Expires: \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/m);
  assert.match(text, /^Preferred-Languages: en$/m);
  assert.match(text, /^Canonical: https:\/\/irishvisaupdatetracker\.pages\.dev\/security\.txt$/m);
});
