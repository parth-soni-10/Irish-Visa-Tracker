import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildWikidataProposal } from '../tools/data/wikidata-proposal.mjs';

test('the Wikidata proposal is reviewable and makes no unearned claim', () => {
  const proposal = buildWikidataProposal();
  assert.equal(proposal.status, 'proposal');
  assert.match(proposal.note, /No Wikidata edit/);
  const byProperty = Object.fromEntries(proposal.statements.map((row) => [row.property, row]));
  assert.equal(byProperty.P31.value, 'Q1172284');
  assert.equal(byProperty.P17.value, 'Q27');
  assert.equal(byProperty.P407.value, 'Q1860');
  assert.match(byProperty.P856.value, /^https:\/\//);
  assert.ok(proposal.sources.length >= 7);
  assert.equal(proposal.identifiers.doi, null);
  assert.ok(proposal.openQuestions.some((question) => /notability/.test(question)));
});
