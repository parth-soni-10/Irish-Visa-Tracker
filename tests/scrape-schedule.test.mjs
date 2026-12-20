/**
 * Scrape schedule coverage.
 *
 *   node --test tests/scrape-schedule.test.mjs
 *
 * A schedule gap does not fail anything - it just stops the site from updating,
 * quietly. Pin the two promises scrape.yml makes: some run happens on every day
 * of the week, and every office with a fixed publication window has a run after
 * that window closes.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

import { PUBLICATION_SCHEDULES } from '../shared/publication-schedule.js';

const workflow = fs.readFileSync(new URL('../.github/workflows/scrape.yml', import.meta.url), 'utf8');
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** A cron day-of-week field: `*`, `1-5`, or `0,2,5,6`. */
function dayList(spec) {
  if (spec === '*') return [0, 1, 2, 3, 4, 5, 6];
  return spec.split(',').flatMap((part) => {
    const [from, to] = part.split('-').map(Number);
    if (!Number.isFinite(from)) return [];
    const last = Number.isFinite(to) ? to : from;
    const days = [];
    for (let day = from; day <= last; day += 1) days.push(day === 7 ? 0 : day);
    return days;
  });
}

/** `m h dom mon dow` -> minutes past midnight plus the weekdays it fires on. */
function expand(cron) {
  const [minute, hour, , , dow] = cron.trim().split(/\s+/);
  return { minute: Number(minute), hour: Number(hour), days: dayList(dow) };
}

const crons = [...workflow.matchAll(/cron:\s*'([^']+)'/g)].map((match) => expand(match[1]));
const minuteOf = (cron) => cron.hour * 60 + cron.minute;

/** The weekdays an office publishes on. */
function publishingDays(schedule) {
  if (Array.isArray(schedule.weekdays) && schedule.weekdays.length) return schedule.weekdays;
  if (schedule.kind === 'weekday' && schedule.weekday == null) return [1, 2, 3, 4, 5];
  return [schedule.weekday];
}

test("scrape.yml parses into at least one scheduled run (+2 more)", async () => {
  await (async () => {
  assert.ok(crons.length > 0, 'scrape.yml needs at least one cron entry');
  for (const cron of crons) {
    assert.ok(Number.isFinite(cron.hour) && Number.isFinite(cron.minute), 'every cron needs a fixed hour and minute');
  }
})();
  await (async () => {
  for (let day = 0; day < 7; day += 1) {
    assert.ok(
      crons.some((cron) => cron.days.includes(day)),
      `no scrape is scheduled on ${DAYS[day]}, so that day's file waits for the next run`,
    );
  }
})();
  await (async () => {
  for (const [slug, schedule] of Object.entries(PUBLICATION_SCHEDULES)) {
    if (schedule.kind === 'irregular') continue;
    const closes = schedule.hourUtc * 60 + schedule.minuteUtc + schedule.durationMinutes;
    for (const day of publishingDays(schedule)) {
      assert.ok(
        crons.some((cron) => cron.days.includes(day) && minuteOf(cron) >= closes),
        `${slug} publishes on ${DAYS[day]} and its window closes at ${String(Math.floor(closes / 60)).padStart(2, '0')}:${String(closes % 60).padStart(2, '0')} UTC, with no run after it`,
      );
    }
  }
})();
});

test('the final gate attributes a failed scraper instead of blessing old data', () => {
  assert.match(workflow, /- name: Run scraper\r?\n\s+id: scrape/);
  const gate = workflow.split('Fail when an office could not refresh')[1];
  assert.match(gate, /steps\.scrape\.outcome/);
  assert.match(gate, /Run scraper failed before ingestion/);
});

test('one shared script is the only retention purge caller', () => {
  const dir = new URL('../.github/workflows/', import.meta.url);
  const callers = [];
  const direct = [];
  for (const name of fs.readdirSync(dir).filter((entry) => entry.endsWith('.yml'))) {
    const body = fs.readFileSync(new URL(name, dir), 'utf8');
    if (/retention-purge\.sh/.test(body)) callers.push(name);
    if (/api\/admin\/retention/.test(body)) direct.push(name);
  }

  // Two callers, one implementation: the daily scrape step and the manual
  // re-run both shell out to the script, and neither reimplements the purge.
  assert.deepEqual(callers.sort(), ['manual-ops.yml', 'scrape.yml']);
  assert.deepEqual(direct, [], 'workflows run the script instead of calling the endpoint');
  const manual = fs.readFileSync(new URL('manual-ops.yml', dir), 'utf8');
  assert.doesNotMatch(manual, /^\s*schedule:/m, 'the manual purge stays manual-only');
  assert.match(manual, /group:\s*data-writer-/, 'manual retention serializes its own write');
  assert.doesNotMatch(manual, /group:\s*main-data-writer/, 'manual retention must not share the cross-workflow lock');
  assert.match(manual, /cancel-in-progress:\s*false/, 'a queued purge must not cancel the scrape it is waiting behind');
});
