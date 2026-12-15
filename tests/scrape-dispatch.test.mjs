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

test("every dispatch input is optional, so a caller that sends no body still gets a run (+1 more)", async () => {
  await (async () => {
  const block = dispatchBlock(workflow);
  assert.doesNotMatch(block, /required:\s*true/, 'a required input turns a bodyless dispatch into HTTP 422');
  assert.match(block, /confirm:/, 'the kill-switch input must stay declared');
})();
  await (async () => {
  assert.match(workflow, /github\.event\.inputs\.confirm == 'run'/);
})();
});

test('a committed data push uses the checked publisher and queues the deploy gate', () => {
  assert.match(
    workflow,
    /tools\/ops\/publish-data-pr\.sh/,
    'scrape must use the shared protected-main publisher',
  );
  const publisher = fs.readFileSync(
    new URL('../tools/ops/publish-data-pr.sh', import.meta.url),
    'utf8',
  );
  assert.match(
    publisher,
    /gh workflow run Tests[\s\S]*--ref main/,
    'the publisher must queue the deploy gate after a successful merge',
  );
});

test('the nightly schedule cannot cancel a deploy run', () => {
  const gate = fs.readFileSync(new URL('../.github/workflows/test.yml', import.meta.url), 'utf8');
  assert.match(
    gate,
    /cancel-in-progress:\s*\$\{\{\s*github\.event_name != 'schedule'\s*\}\}/,
    'schedule runs do not deploy, so they must not cancel a push that does',
  );
});
