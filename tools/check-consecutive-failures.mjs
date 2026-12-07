#!/usr/bin/env node
/**
 * Check for consecutive days of failed ingestion per office.
 *
 * Reads the ingest ledger and determines if any office has had
 * consecutive days of failed/unavailable ingestion exceeding the threshold.
 *
 * Usage:
 *   node tools/check-consecutive-failures.mjs [--threshold=5] [--ledger=data/ingest-ledger.json]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_LEDGER = path.join(ROOT, 'data', 'ingest-ledger.json');
const EXPECTED_OFFICES = ['new-delhi', 'beijing', 'dublin', 'abu-dhabi', 'abuja', 'ankara'];

/** Outcome values that count as a "failure" for streak purposes. */
const FAILURE_OUTCOMES = new Set([
  'source_unavailable',
  'failure',
  'error',
]);

/** Parse command line arguments. */
function parseArgs() {
  const args = process.argv.slice(2);
  const opts = { threshold: 5, ledger: DEFAULT_LEDGER };
  for (const arg of args) {
    if (arg.startsWith('--threshold=')) {
      opts.threshold = parseInt(arg.split('=')[1], 10);
    } else if (arg.startsWith('--ledger=')) {
      opts.ledger = arg.split('=')[1];
    }
  }
  return opts;
}

/** Group attempts by office and date (UTC day). */
function groupByOfficeAndDay(attempts) {
  const map = new Map(); // office -> Map<dateStr, attempt[]>
  for (const attempt of attempts) {
    if (attempt.stream !== 'embassy-ingest' || !attempt.office) continue;
    const office = attempt.office;
    const dateStr = attempt.attempted_at.slice(0, 10); // YYYY-MM-DD
    if (!map.has(office)) map.set(office, new Map());
    const officeMap = map.get(office);
    if (!officeMap.has(dateStr)) officeMap.set(dateStr, []);
    officeMap.get(dateStr).push(attempt);
  }
  return map;
}

/** Determine if an attempt is a failure for streak purposes. */
function isFailure(attempt) {
  return FAILURE_OUTCOMES.has(attempt.outcome);
}

/** Check if there was at least one successful attempt on a given day. */
function hasSuccessOnDay(attempts) {
  return attempts.some(a => a.outcome === 'success' || a.outcome === 'official');
}

/** Calculate max consecutive failure days for each office. */
function calculateConsecutiveFailures(ledger) {
  const byOfficeAndDay = groupByOfficeAndDay(ledger.attempts);
  const results = {};

  for (const office of EXPECTED_OFFICES) {
    const dayMap = byOfficeAndDay.get(office);
    if (!dayMap) {
      results[office] = { streak: 0, lastAttempt: null, message: 'No attempts recorded' };
      continue;
    }

    // Sort days chronologically
    const days = Array.from(dayMap.keys()).sort();
    let streak = 0;
    let maxStreak = 0;
    let lastAttemptDate = null;

    for (const day of days) {
      const attempts = dayMap.get(day);
      const hasSuccess = hasSuccessOnDay(attempts);
      const allFailed = attempts.every(isFailure);

      if (hasSuccess) {
        streak = 0;
      } else if (allFailed) {
        streak += 1;
        maxStreak = Math.max(maxStreak, streak);
      }
      // If mixed (some failed, some succeeded but not 'success' outcome), don't increment streak
      lastAttemptDate = day;
    }

    results[office] = {
      streak,
      maxStreak,
      lastAttempt: lastAttemptDate,
      totalDaysWithAttempts: days.length,
    };
  }

  return results;
}

function main() {
  const { threshold, ledger } = parseArgs();

  if (!fs.existsSync(ledger)) {
    console.error(`Ledger file not found: ${ledger}`);
    process.exit(1);
  }

  const data = JSON.parse(fs.readFileSync(ledger, 'utf8'));
  const results = calculateConsecutiveFailures(data);

  let hasFailure = false;
  console.log(`Consecutive failure check (threshold: ${threshold} days)`);
  console.log('');

  for (const office of EXPECTED_OFFICES) {
    const r = results[office];
    const status = r.streak >= threshold ? '❌ EXCEEDS THRESHOLD' : '✅ OK';
    if (r.streak >= threshold) hasFailure = true;

    console.log(`${office}:`);
    console.log(`  Current streak: ${r.streak} day(s)`);
    console.log(`  Max streak: ${r.maxStreak} day(s)`);
    console.log(`  Last attempt: ${r.lastAttempt || 'N/A'}`);
    console.log(`  Days with attempts: ${r.totalDaysWithAttempts}`);
    console.log(`  Status: ${status}`);
    console.log('');
  }

  if (hasFailure) {
    console.log(`❌ One or more offices exceed the ${threshold}-day threshold.`);
    process.exit(1);
  } else {
    console.log(`✅ All offices within the ${threshold}-day threshold.`);
    process.exit(0);
  }
}

main();
