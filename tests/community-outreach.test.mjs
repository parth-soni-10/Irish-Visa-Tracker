import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { draftFaq, groupQuestions } from '../tools/ops/faq-intake.mjs';
import { buildCommunityUpdate } from '../tools/ops/community-update.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

test('FAQ intake groups real questions and keeps them as drafts', () => {
  const groups = groupQuestions([
    { question: 'Where do I find my application number?', date: '2026-12-05', channel: 'email' },
    { question: 'How long does a refusal appeal take?', date: '2026-12-04', channel: 'contact' },
    { question: 'The status page shows no result', date: '2026-12-03', channel: 'email' },
  ]);
  assert.ok(groups.number);
  assert.ok(groups.refusal);
  assert.ok(groups.status);
  const draft = draftFaq([
    { question: 'Where do I find my application number?', date: '2026-12-05', channel: 'email' },
  ]);
  assert.match(draft, /FAQ drafts from real questions/);
  assert.match(draft, /draft - verify/);
  assert.match(draft, /Remove every personal detail/);
  assert.match(read('docs/faq-intake.md'), /Never publish a name/);
});

test('the monthly community update is generated from committed data', async () => {
  const update = await buildCommunityUpdate({ root: ROOT });
  assert.match(update.month, /^\d{4}-\d{2}$/);
  assert.match(update.markdown, /# Community update/);
  assert.match(update.markdown, /## What was published/);
  assert.match(update.markdown, /Community wait-time reports/);
  assert.match(update.markdown, /not immigration advice/);
});

test('outreach covers universities, solicitors, communities and media', () => {
  const data = JSON.parse(read('data/outreach-targets.json'));
  const kinds = new Set(data.targets.map((target) => target.kind));
  for (const kind of ['university', 'solicitor', 'community', 'media']) {
    assert.ok(kinds.has(kind), `missing ${kind} target`);
  }
  for (const target of data.targets) {
    assert.ok(target.url.startsWith('https://'));
    assert.ok(target.fit && target.finding && target.ask);
  }
  assert.match(read('docs/outreach-plan.md'), /one per month/);
  assert.match(read('tools/ops/outreach-packet.mjs'), /target\.kind/);
});

test('the embed page has an opt-in partner directory with an empty state', () => {
  const template = read('tools/build/insight-archive-pages.mjs');
  assert.match(template, /id="partner-directory"/);
  assert.match(template, /scripts\/partner-directory\.js/);
  const script = read('scripts/partner-directory.js');
  assert.match(script, /No partners are listed yet/);
  const data = JSON.parse(read('data/partner-embeds.json'));
  assert.deepEqual(data.partners, []);
});
