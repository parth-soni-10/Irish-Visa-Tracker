/**
 * 1G schedule coverage.
 *
 *   node --test tests/track-1g-schedule.test.mjs
 *
 * track_1g.py records at most one observation per day, so a missing attempt
 * only shows up as a lost day. The 10:30 UTC slot lands after the Internet
 * Archive's ~09:00 capture and the 17:40 slot after its ~17:00 capture; the
 * evening slot is what saves a day when the morning crawl never ran (as on
 * 2026-12-01), and it is the only attempt marked final.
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

test('track_1g.yml keeps all six daily attempts', () => {
  assert.equal(
    crons.length,
    6,
    `expected six cron attempts, found: ${crons.join(', ') || 'none'}`,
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
  assert.deepEqual(times, ['02:17', '03:00', '05:23', '07:41', '10:30', '17:40']);
});

test('the 10:30 attempt stays after the archive 09:00 capture', () => {
  const slot = crons.map(parse).find((cron) => cron.hour === 10 && cron.minute === 30);
  assert.ok(slot, 'the 10:30 UTC attempt is missing');
  assert.ok(
    slot.minuteOfDay > 9 * 60,
    'the 10:30 attempt must land after the archive capture window at 09:00 UTC',
  );
});

test('the 17:40 attempt stays after the archive 17:00 capture', () => {
  const slot = crons.map(parse).find((cron) => cron.hour === 17 && cron.minute === 40);
  assert.ok(slot, 'the 17:40 UTC attempt is missing');
  assert.ok(
    slot.minuteOfDay > 17 * 60,
    'the last attempt must land after the archive capture window at 17:00 UTC',
  );
});
