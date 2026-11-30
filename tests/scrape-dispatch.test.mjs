/**
 * Scrape dispatch contract.
 *
 *   node --test tests/scrape-dispatch.test.mjs
 *
 * The weekday dispatcher posts no request body. GitHub validates dispatch
 * inputs against the workflow file and rejects any dispatch that omits a
 * required input with HTTP 422, creating no run at all - so a required
 * `confirm` input fails the caller instead of producing the skipped run the
 * kill switch was meant to produce.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

const workflow = fs.readFileSync(new URL('../.github/workflows/scrape.yml', import.meta.url), 'utf8');

/** The `workflow_dispatch` block, from its key to the next top-level `on:` key. */
function dispatchBlock(text) {
  const start = text.indexOf('workflow_dispatch:');
  assert.notEqual(start, -1, 'scrape.yml must stay dispatchable, for the admin trigger');
  const rest = text.slice(start + 'workflow_dispatch:'.length);
  const end = rest.search(/^\s{2}schedule:/m);
  return end === -1 ? rest : rest.slice(0, end);
}

test('every dispatch input is optional, so a caller that sends no body still gets a run', () => {
  const block = dispatchBlock(workflow);
  assert.doesNotMatch(block, /required:\s*true/, 'a required input turns a bodyless dispatch into HTTP 422');
  assert.match(block, /confirm:/, 'the kill-switch input must stay declared');
});

test('a dispatch without confirm=run hands the run to the skip guard', () => {
  assert.match(workflow, /github\.event\.inputs\.confirm == 'run'/);
});
