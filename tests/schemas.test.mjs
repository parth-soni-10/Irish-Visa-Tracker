import assert from 'node:assert/strict';
import { test } from 'node:test';

import { askBodySchema, manifestSchema, validate } from '../functions/_schemas.js';
import { validateData } from '../tools/validate-data.mjs';

test('the ask body schema accepts a question and rejects an empty one', () => {
  assert.equal(validate(askBodySchema, { question: 'approved in Dublin' }).ok, true);
  const empty = validate(askBodySchema, { question: '   ' });
  assert.equal(empty.ok, false);
  assert.equal(empty.details[0].path, 'question');
  const tooLong = validate(askBodySchema, { question: 'x'.repeat(301) });
  assert.equal(tooLong.ok, false);
});

test('the published data files match their boundary schemas', () => {
  const report = validateData();
  assert.equal(report.ok, true, report.results
    .filter((result) => !result.ok)
    .map((result) => `${result.file}: ${result.details.map((detail) => detail.message).join(', ')}`)
    .join(' | '));
});

test('a manifest without offices fails the data schema', () => {
  const bad = validate(manifestSchema, { offices: [] });
  assert.equal(bad.ok, false);
});
