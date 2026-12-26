/**
 * 1G schedule coverage.
 *
 *   node --test tests/track-1g-schedule.test.mjs
 *
 * track_1g.py records at most one observation per day, so a missing attempt
 * only shows up as a lost day. The 10:30 UTC slot lands after the Internet
 * Archive's ~09:00 capture, the 17:40 slot after its ~17:00 capture, and the
 * 18:10 slot is the final attempt after the 18:00 alert hour. The evening
 * slot is what saves a day when the morning crawl never ran (as on
 * 2026-12-01).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

const workflow = fs.readFileSync(
  new URL('../.github/workflows/track_1g.yml', import.meta.url),
  'utf8',
);
// A trailing comment is allowed (the 03:00 slot carries the original IST
// rationale), so the match stops at the closing quote rather than end-of-line.
const crons = [...workflow.matchAll(/^\s*-\s*cron:\s*'([^']+)'/gm)]
  .map((match) => match[1].trim());

/** `m h dom mon dow` -> fixed clock fields plus minutes past midnight. */
function parse(cron) {
  const [minute, hour, dom, month, dow] = cron.split(/\s+/);
  return {
    minute: Number(minute),
    hour: Number(hour),
    dom,
    month,
    dow,
    minuteOfDay: Number(hour) * 60 + Number(minute),
  };
}

test('track_1g.yml keeps all seven daily attempts', () => {
  assert.equal(
    crons.length,
    7,
    `expected seven cron attempts, found: ${crons.join(', ') || 'none'}`,
  );
  const parsed = crons.map(parse);
  for (const cron of parsed) {
    assert.ok(
      Number.isFinite(cron.hour) && Number.isFinite(cron.minute),
      'every attempt needs a fixed hour and minute',
    );
    assert.equal(cron.dom, '*', 'every attempt must run daily (day of month)');
    assert.equal(cron.month, '*', 'every attempt must run daily (month)');
    assert.equal(cron.dow, '*', 'every attempt must run daily (day of week)');
  }
  const times = parsed
    .map((cron) => `${String(cron.hour).padStart(2, '0')}:${String(cron.minute).padStart(2, '0')}`)
    .sort();
  assert.deepEqual(times, ['02:17', '03:00', '05:23', '07:41', '10:30', '17:40', '18:10']);
});

test('the 10:30 attempt stays after the archive 09:00 capture', () => {
  const slot = crons.map(parse).find((cron) => cron.hour === 10 && cron.minute === 30);
  assert.ok(slot, 'the 10:30 UTC attempt is missing');
  assert.ok(
    slot.minuteOfDay > 9 * 60,
    'the 10:30 attempt must land after the archive capture window at 09:00 UTC',
  );
});

test('the 17:40 recovery attempt lands after the archive capture and before the alert hour', () => {
  const slot = crons.map(parse).find((cron) => cron.hour === 17 && cron.minute === 40);
  assert.ok(slot, 'the 17:40 UTC recovery attempt is missing');
  assert.ok(
    slot.minuteOfDay > 17 * 60 && slot.minuteOfDay < 18 * 60,
    'the recovery attempt must land after the ~17:00 capture and before the 18:00 alert hour',
  );
});

test('the evening attempt lands after its alert hour', () => {
  const slot = crons.map(parse).find((cron) => cron.hour === 18 && cron.minute === 10);
  assert.ok(slot, 'the 18:10 UTC attempt is missing');
  assert.ok(
    slot.minuteOfDay >= 18 * 60,
    'the evening attempt must land after the 18:00 UTC alert hour',
  );
});

test('the always() publish step commits all changes including the raw source archive', () => {
  const commitStep = workflow.slice(
    workflow.indexOf('- name: Publish updated history through the protected gate'),
  );
  assert.match(commitStep, /if: always\(\)/);
  // The publish script does `git add -A` when no paths are specified,
  // so the source archive is committed along with all other changes.
  assert.match(commitStep, /publish-data-pr\.sh/);
});

test('a recorded attempt names the ISD page the tracker actually reads', () => {
  const source = 'https://www.irishimmigration.ie/registering-your-immigration-permission/how-to-renew-your-current-permission/renewing-your-registration-permission-if-you-live-in-the-republic-of-ireland/';
  const recordStep = workflow.slice(
    workflow.indexOf('- name: Record ingestion attempt'),
    workflow.indexOf('- name: Publish updated history through the protected gate'),
  );
  assert.ok(recordStep.includes(`--source-url "${source}"`),
    'the attempt ledger must point to the page track_1g.py fetches');
  assert.doesNotMatch(recordStep, /--source-url "https:\/\/www\.irishimmigration\.ie\/processing-times-and-decisions\/"/);
});

test('a blocked final attempt is recorded as skipped with a warning', () => {
  // The tracker exits 0 for an upstream block so red means real breakage;
  // the outcome file is what stops the ledger counting it as a success.
  assert.match(workflow, /python track_1g\.py --outcome-file/);
  const recordStep = workflow.slice(
    workflow.indexOf('- name: Record ingestion attempt'),
    workflow.indexOf('- name: Publish updated history through the protected gate'),
  );
  assert.match(recordStep, /TRACK_OUTCOME_FILE/);
  assert.match(recordStep, /::warning::/);
  assert.match(recordStep, /--outcome "\$OUTCOME"/);
});
