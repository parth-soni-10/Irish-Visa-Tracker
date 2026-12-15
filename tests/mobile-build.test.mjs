import assert from 'node:assert/strict';
import { test } from 'node:test';

import { withSafeAreaViewport } from '../tools/build/deploy-pages.mjs';

test('every viewport form gains safe-area support exactly once', () => {
  for (const content of [
    'width=device-width, initial-scale=1.0',
    'width=device-width, initial-scale=1',
  ]) {
    const source = `<meta name="viewport" content="${content}">`;
    const expected = `<meta name="viewport" content="${content}, viewport-fit=cover">`;
    assert.equal(withSafeAreaViewport(source), expected);
    assert.equal(withSafeAreaViewport(expected), expected, 'the build is idempotent');
  }
});

test('viewport rewriting leaves other meta tags and content alone', () => {
  const source = '<meta name="description" content="width=device-width"><meta name="viewport" content="width=device-width">';
  assert.equal(withSafeAreaViewport(source),
    '<meta name="description" content="width=device-width"><meta name="viewport" content="width=device-width, viewport-fit=cover">');
});
