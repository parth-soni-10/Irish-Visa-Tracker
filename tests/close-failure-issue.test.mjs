import assert from 'node:assert/strict';
import test from 'node:test';

import { closeFailureIssue, recoveryComment } from '../tools/close-failure-issue.mjs';

test('a recovered workflow closes the issue its failure opened', () => {
  const calls = [];
  const runner = (args) => {
    calls.push(args);
    if (args[0] === 'issue' && args[1] === 'list') {
      return JSON.stringify([
        { number: 16, title: 'Workflow failure: Sync Community Timelines' },
        { number: 5, title: 'Workflow failure: Track Stamp 1G Processing Date' },
      ]);
    }
    return '';
  };

  const result = closeFailureIssue({
    workflow: 'Sync Community Timelines',
    runUrl: 'https://example.test/run/1',
    runner,
    now: new Date('2026-12-05T09:00:00Z'),
  });

  assert.deepEqual(result, { closed: true, number: 16 });
  const comment = calls.find((args) => args[1] === 'comment');
  assert.deepEqual(comment.slice(0, 3), ['issue', 'comment', '16']);
  assert.match(comment.at(-1), /recovered/);
  assert.match(comment.at(-1), /2026-12-05 09:00 UTC/);
  assert.deepEqual(calls.find((args) => args[1] === 'close'), ['issue', 'close', '16']);
  // The other workflow's issue is left alone.
  assert.ok(!calls.some((args) => args.includes('5')));
});

test('a success with no recorded failure closes nothing', () => {
  const calls = [];
  const runner = (args) => {
    calls.push(args);
    return '[]';
  };

  assert.deepEqual(closeFailureIssue({ workflow: 'Replay retained source archive', runner }),
    { closed: false, number: null });
  assert.equal(calls.length, 1);
});

test('the recovery comment omits an empty run link', () => {
  const body = recoveryComment({ workflow: 'Scrape Visa Decisions', now: new Date('2026-12-05T09:05:00Z') });
  assert.match(body, /Scrape Visa Decisions recovered/);
  assert.ok(!body.includes('- Run:'));
  assert.match(body, /2026-12-05 09:05 UTC/);
});
