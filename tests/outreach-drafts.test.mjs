import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildDrafts, selectTargets } from '../tools/data/outreach-drafts.mjs';

const DATA = {
  targets: [
    { name: 'ICOS', kind: 'university', status: 'draft', url: 'https://example.test/icos', finding: 'Finding A', ask: 'Ask A' },
    { name: 'UCD', kind: 'university', status: 'not_contacted', url: 'https://example.test/ucd', finding: 'Finding B', ask: 'Ask B' },
    { name: 'Solicitor', kind: 'solicitor', status: 'not_contacted', url: 'https://example.test/law', finding: 'Finding C', ask: 'Ask C' },
  ],
};

test('drafts select a track and render one copy-ready block per target', () => {
  const selected = selectTargets(DATA, { kind: 'university', limit: 3 });
  assert.deepEqual(selected.map((target) => target.name), ['ICOS', 'UCD']);
  const draft = buildDrafts(DATA, { kind: 'university' });
  assert.match(draft.markdown, /## ICOS \(university\)/);
  assert.match(draft.markdown, /No email address is stored/);
  assert.match(draft.markdown, /A draft is not a sent email/);
  assert.doesNotMatch(draft.markdown, /mailto:/);
  assert.doesNotMatch(draft.markdown, /^\s*To:/m);
});
