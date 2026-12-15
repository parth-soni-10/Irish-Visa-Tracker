/**
 * Decision-alert matching and dedupe.
 *
 *   node --test tests/alert-matching.test.mjs
 *
 * The runner used to be tested only through a full scheduled run, so the two
 * functions that decide whether an applicant is alerted at all had no direct
 * fixtures. These pin the two ways that goes wrong: an alert for the wrong
 * office, and a second alert for a decision already sent.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { findDecision, shouldSend } from '../functions/_lib/http/alerts-run.js';

test('a number is matched only in its own office', () => {
  const rows = [
    { number: 'IRL1234567', office: 'new-delhi', decision: 'Approved', date: '2026-11-20' },
    { number: 'IRL1234567', office: 'beijing', decision: 'Refused', date: '2026-11-22' }
  ];
  assert.equal(findDecision(rows, '1234567', 'beijing').decision, 'Refused');
  assert.equal(findDecision(rows, '1234567', 'new-delhi').decision, 'Approved');
  assert.equal(findDecision(rows, '1234567', 'dublin'), null, 'no cross-office alert');
});

test('formatting and a leading zero do not change the match', () => {
  const rows = [{ number: '7654321', office: 'new-delhi', decision: 'Approved', date: '2026-11-25' }];
  assert.ok(findDecision(rows, 'IRL 0 765-4321', 'new-delhi'));
  assert.equal(findDecision(rows, 'IRL7654322', 'new-delhi'), null, 'a different number is not matched');
});

test('an unreadable subscription never matches', () => {
  const rows = [{ number: '1234567', office: 'new-delhi', decision: 'Approved', date: '2026-11-20' }];
  assert.equal(findDecision(rows, '', 'new-delhi'), null);
  assert.equal(findDecision(rows, '1234567', ''), null);
  assert.equal(findDecision(null, '1234567', 'new-delhi'), null);
});

test('the same decision date is sent once', () => {
  assert.equal(shouldSend(null, '2026-11-20'), true);
  assert.equal(shouldSend('2026-11-20', '2026-11-20'), false, 'a retry is idempotent');
  assert.equal(shouldSend('2026-11-20 09:00:00', '2026-11-20'), false, 'timestamps compare by date');
  assert.equal(shouldSend('2026-11-20', '2026-11-21'), true, 'a corrected date gets one more alert');
  assert.equal(shouldSend('2026-11-21', '2026-11-20'), false, 'an older date never re-alerts');
  assert.equal(shouldSend(null, ''), false, 'no date, no alert');
});
