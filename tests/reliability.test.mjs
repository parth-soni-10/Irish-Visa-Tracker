import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  appendIngestAttempt,
  dispatchSlo,
  ledgerSummary,
  loadStreamFreshness,
  reliabilityAsOf,
  streamStatus,
  writeRunSlo,
  writeStreamFreshness,
} from '../tools/data/reliability.mjs';
import { streamsHTML } from '../tools/build/reliability-ui.mjs';
import { stamp1gIsStale, staleStreams } from '../tools/lib/dead-man.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function tempData() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ivt-reliability-'));
  fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
  return path.join(dir, 'data');
}

test('recording an attempt rebuilds both derived files and stays byte-stable', () => {
  const dir = tempData();
  const attemptedAt = '2026-12-01T12:00:00.000Z';
  fs.writeFileSync(path.join(dir, 'stamp_1g.json'), JSON.stringify([
    { run_date: '2026-12-01', run_time: '11:00:00', category: '1G', processing_date: '2026-10-01' },
  ]));

  // Exercise the real writer, not just the generator: this is the coupling
  // that the data workflows rely on.
  execFileSync(process.execPath, [
    path.join(ROOT, 'tools', 'data/record-attempt.mjs'),
    '--stream', 'stamp-1g',
    '--outcome', 'success',
    '--attempted-at', attemptedAt,
    '--data-dir', dir,
  ], { encoding: 'utf8' });

  const sloFile = path.join(dir, 'run-slo.json');
  const freshnessFile = path.join(dir, 'stream-freshness.json');
  const slo = JSON.parse(fs.readFileSync(sloFile, 'utf8'));
  const freshness = JSON.parse(fs.readFileSync(freshnessFile, 'utf8'));
  assert.equal(slo.generated_at, attemptedAt);
  assert.equal(freshness.generated_at, attemptedAt);
  assert.equal(reliabilityAsOf(dir), Date.parse(attemptedAt));

  // A second build over the same ledger must not rewrite either file; this is
  // the property the build-clean gate relies on.
  const sloBytes = fs.readFileSync(sloFile, 'utf8');
  const freshnessBytes = fs.readFileSync(freshnessFile, 'utf8');
  writeRunSlo(dir);
  writeStreamFreshness(dir);
  assert.equal(fs.readFileSync(sloFile, 'utf8'), sloBytes);
  assert.equal(fs.readFileSync(freshnessFile, 'utf8'), freshnessBytes);
});

test('persisted freshness is anchored to the data, not the current clock', () => {
  const dir = tempData();
  fs.writeFileSync(path.join(dir, 'stamp_1g.json'), JSON.stringify([
    { run_date: '2026-11-30', run_time: '11:00:00', category: '1G', processing_date: '2026-09-30' },
    { run_date: '2026-12-01', run_time: '11:00:00', category: '1G', processing_date: '2026-10-01' },
  ]));
  appendIngestAttempt({
    stream: 'stamp-1g',
    outcome: 'success',
    attempted_at: '2026-12-01T12:00:00.000Z',
  }, { dataDir: dir, now: '2026-12-01T12:00:00.000Z' });

  const persisted = writeStreamFreshness(dir);
  const stamp = persisted.streams.find((stream) => stream.id === 'stamp-1g');
  assert.equal(persisted.generated_at, '2026-12-01T12:00:00.000Z');
  assert.equal(stamp.status, 'ok');

  // Reading at a later time still exposes the gap/staleness to the monitor.
  // Stamp 1G has a weekly source cadence, so five days is still current.
  const live = loadStreamFreshness(dir, Date.parse('2026-12-10T12:00:00Z'));
  assert.notEqual(live.streams.find((stream) => stream.id === 'stamp-1g').status, 'ok');
});

test('a recent verified stamp row is current', () => {
  const now = Date.parse('2026-12-01T20:00:00Z');
  const status = streamStatus({
    id: 'stamp-1g',
    name: 'Stamp 1G',
    cadence_days: 1,
    expected_runs_per_day: 7,
    kind: 'stamp',
  }, {
    rows: [
      { run_date: '2026-11-30', run_time: '17:00:00', category: '1G', processing_date: '2026-10-03' },
      { run_date: '2026-12-01', run_time: '17:00:00', category: '1G', processing_date: '2026-10-03' },
    ],
    now,
  });
  assert.equal(status.status, 'ok');
  assert.equal(status.last_success_at, '2026-12-01T17:00:00.000Z');
  assert.equal(status.age_days, 0);
});

test('staleStreams can omit a stream already owned by a raw 1G check', () => {
  const now = Date.parse('2026-12-03T00:17:00Z');
  const failed1g = { id: 'stamp-1g', status: 'failed', last_success_at: '' };
  const failedPermits = { id: 'work-permits', status: 'failed', last_success_at: '' };
  const freshness = { streams: [failed1g, failedPermits] };
  assert.deepEqual(
    staleStreams(freshness, now, { skipIds: ['stamp-1g'] }).map((stream) => stream.id),
    ['work-permits'],
  );
  assert.deepEqual(
    staleStreams(freshness, now).map((stream) => stream.id),
    ['stamp-1g', 'work-permits'],
  );
});

test('a carried day is current within the weekly 1G source cadence', () => {
  const stream = {
    id: 'stamp-1g',
    name: 'Stamp 1G',
    cadence_days: 7,
    kind: 'stamp',
  };
  const rows = [
    { run_date: '2026-11-30', run_time: '17:00:00', category: '1G', processing_date: '2026-10-03' },
    { run_date: '2026-12-01', run_time: '17:00:00', category: '1G', processing_date: '2026-10-03', carried_forward: true },
    { run_date: '2026-12-02', run_time: '17:00:00', category: '1G', processing_date: '2026-10-04' },
    { run_date: '2026-12-03', run_time: '10:00:00', category: '4', processing_date: '2026-10-01' },
  ];
  const attempt = { attempted_at: '2026-12-03T01:44:16.000Z', outcome: 'success' };
  const status = streamStatus(stream, {
    rows,
    attempt,
    now: Date.parse('2026-12-03T00:17:00Z'),
  });
  assert.equal(status.status, 'ok');
  // The attempt ran after the last read, but it cannot stand in for one: the
  // success clock is the verified row, not the attempt that wrote placeholders.
  assert.equal(status.last_success_at, '2026-12-02T17:00:00.000Z');
  assert.equal(status.last_verified_at, '2026-12-02T17:00:00.000Z');
  assert.equal(status.failure_reason, '');
  assert.equal(staleStreams({ streams: [status] }, Date.parse('2026-12-03T00:17:00Z')).length, 0);

  const overdue = streamStatus(stream, {
    rows,
    attempt,
    now: Date.parse('2026-12-12T00:17:00Z'),
  });
  assert.equal(overdue.status, 'stale');
  assert.match(overdue.failure_reason, /no successful observation/);
  assert.equal(staleStreams({ streams: [overdue] }, Date.parse('2026-12-12T00:17:00Z')).length, 1);
});

test('reviewed gaps keep the stream record in step with the monitor', () => {
  // The monitor excuses a completed day the ledger names. Comparing raw age
  // instead called the same history stale, so the published stream record and
  // the alert disagreed whenever reviewed gaps covered the window. Both now ask
  // the same predicate, with the same reviewed gaps.
  const stamp1g = { id: 'stamp-1g', name: 'Stamp 1G', cadence_days: 7, kind: 'stamp' };
  const now = Date.parse('2026-11-30T12:00:00Z');
  const rows = [
    { run_date: '2026-11-19', run_time: '17:00:00', category: '1G', processing_date: '2026-10-01' },
  ];
  const knownGaps = Array.from({ length: 10 }, (_, i) => `2026-11-${20 + i}`);
  const attempt = { attempted_at: '2026-11-30T10:00:00.000Z', outcome: 'skipped', reason: '403 Cloudflare challenge' };

  const unreviewed = streamStatus(stamp1g, { rows, attempt, now });
  assert.equal(unreviewed.stale, true);
  assert.equal(unreviewed.status, 'stale');
  assert.equal(staleStreams({ streams: [unreviewed] }, now).length, 1);

  const reviewed = streamStatus(stamp1g, { rows, attempt, now, knownGaps });
  assert.equal(reviewed.stale, false, 'a reviewed gap excuses the missing day');
  assert.notEqual(reviewed.status, 'stale');
  assert.equal(reviewed.stale, stamp1gIsStale(rows, now, { knownGaps }), 'one rule decides both');
  assert.equal(staleStreams({ streams: [reviewed] }, now).length, 0);
  assert.deepEqual(reviewed.known_gaps, [...knownGaps].sort());
});

test('carried-forward rows never prove the source was read', () => {
  const stamp1g = { id: 'stamp-1g', name: 'Stamp 1G', cadence_days: 7, kind: 'stamp' };
  const carriedOnly = [
    { run_date: '2026-12-01', run_time: '17:00:00', category: '1G', carried_forward: true },
  ];
  const status = streamStatus(stamp1g, {
    rows: carriedOnly,
    now: Date.parse('2026-12-01T20:00:00Z'),
  });
  assert.equal(status.status, 'unknown');
  assert.equal(status.last_success_at, '');

  // A successful attempt only proves the job ran. ISD answers a blocked run
  // with these placeholders, so the attempt must not turn the stream green.
  const withSuccessAttempt = streamStatus(stamp1g, {
    rows: carriedOnly,
    attempt: { attempted_at: '2026-12-01T18:10:00.000Z', outcome: 'success' },
    now: Date.parse('2026-12-01T20:00:00Z'),
  });
  assert.equal(withSuccessAttempt.last_verified_at, '');
  assert.equal(withSuccessAttempt.last_success_at, '');
  assert.notEqual(withSuccessAttempt.status, 'ok');
  assert.equal(withSuccessAttempt.stale, true);
  assert.equal(staleStreams({ streams: [withSuccessAttempt] }, Date.parse('2026-12-01T20:00:00Z')).length, 1);
});

test('a failed attempt newer than success is visible with its reason', () => {
  const now = Date.parse('2026-12-01T20:00:00Z');
  const status = streamStatus({
    id: 'work-permits',
    name: 'Employment permits',
    cadence_days: 1,
    kind: 'stamp',
  }, {
    rows: [{ run_date: '2026-11-30', run_time: '10:00:00', category: 'General' }],
    attempt: {
      attempted_at: '2026-12-01T19:00:00.000Z',
      outcome: 'source_unavailable',
      reason: 'enterprise.gov.ie returned HTTP 503',
    },
    now,
  });
  assert.equal(status.status, 'failed');
  assert.match(status.failure_reason, /503/);
  assert.equal(staleStreams({ streams: [status] }, now).length, 1);
});

test('a skipped attempt newer than success is a warning with its reason', () => {
  const now = Date.parse('2026-12-02T20:00:00Z');
  const stream = {
    id: 'stamp-1g',
    name: 'Stamp 1G',
    cadence_days: 1,
    kind: 'stamp',
  };
  const rows = [{ run_date: '2026-12-01', run_time: '17:00:00', category: '1G', processing_date: '2026-10-03' }];
  const reason = 'the live page answered HTTP 403 Cloudflare challenge';
  const skipped = streamStatus(stream, {
    rows,
    attempt: {
      attempted_at: '2026-12-01T18:10:00.000Z',
      outcome: 'skipped',
      reason,
    },
    now,
  });
  assert.equal(skipped.status, 'skipped');
  assert.equal(skipped.status_tone, 'warn');
  assert.equal(skipped.age_days, 1);
  assert.equal(skipped.failure_reason, reason);
  assert.equal(skipped.last_outcome, 'skipped');
  assert.match(streamsHTML({ streams: [skipped] }), /Last attempt skipped/);
  assert.match(streamsHTML({ streams: [skipped] }), /HTTP 403/);

  const recovered = streamStatus(stream, {
    rows: [...rows, { run_date: '2026-12-02', run_time: '20:30:00', category: '1G' }],
    attempt: { attempted_at: '2026-12-02T20:30:00.000Z', outcome: 'success' },
    now: Date.parse('2026-12-02T21:00:00Z'),
  });
  assert.equal(recovered.status, 'ok');
  assert.equal(recovered.failure_reason, '');
});

test('the ledger is bounded, keeps latest attempts, and reports dispatch SLO', () => {
  const dataDir = tempData();
  for (let index = 0; index < 3; index += 1) {
    appendIngestAttempt({
      stream: 'stamp-1g',
      outcome: index === 2 ? 'source_unavailable' : 'success',
      attempted_at: `2026-12-01T1${index}:00:00.000Z`,
      reason: index === 2 ? 'blocked' : '',
    }, { dataDir, now: '2026-12-01T20:00:00Z' });
  }
  appendIngestAttempt({
    stream: 'dispatch',
    outcome: 'success',
    attempted_at: '2026-12-01T19:30:00.000Z',
  }, { dataDir, now: '2026-12-01T20:00:00Z' });

  const summary = ledgerSummary(dataDir);
  assert.equal(summary.total_attempts, 4);
  assert.equal(summary.latest_streams['stamp-1g'].outcome, 'source_unavailable');
  assert.equal(dispatchSlo(dataDir, Date.parse('2026-12-01T20:00:00Z')).heartbeat_status, 'ok');

  const ledger = JSON.parse(fs.readFileSync(path.join(dataDir, 'ingest-ledger.json'), 'utf8'));
  assert.equal(ledger.attempts.length, 4);
});

test('stream freshness is derived from records, not the clock', () => {
  const dataDir = tempData();
  fs.writeFileSync(path.join(dataDir, 'stamp_1g.json'), JSON.stringify([
    { run_date: '2026-11-30', run_time: '17:00:00', category: '1G' },
  ]));
  fs.writeFileSync(path.join(dataDir, 'work_permits.json'), JSON.stringify([
    { run_date: '2026-12-01', run_time: '09:00:00', category: 'General' },
  ]));
  const first = writeStreamFreshness(dataDir, Date.parse('2026-12-01T12:00:00Z'));
  const second = loadStreamFreshness(dataDir, Date.parse('2026-12-04T12:00:00Z'));
  assert.equal(first.generated_at, second.generated_at);
  assert.equal(second.streams.find((stream) => stream.id === 'work-permits').status, 'stale');
});
