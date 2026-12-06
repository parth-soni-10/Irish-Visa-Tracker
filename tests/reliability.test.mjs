import assert from 'node:assert/strict';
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
  streamStatus,
  writeRunSlo,
  writeStreamFreshness,
} from '../tools/reliability.mjs';
import { streamsHTML } from '../tools/reliability-ui.mjs';
import { staleStreams } from '../tools/dead-man.mjs';

function tempData() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ivt-reliability-'));
  fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
  return path.join(dir, 'data');
}

test('recording an attempt rebuilds the run SLO deterministically from the ledger', () => {
  const dir = tempData();
  const source = fileURLToPath(new URL('../data/', import.meta.url));
  for (const name of fs.readdirSync(source)) {
    if (name.endsWith('.json')) fs.copyFileSync(path.join(source, name), path.join(dir, name));
  }
  const attemptedAt = '2026-12-06T12:00:00.000Z';
  appendIngestAttempt({ stream: 'stamp-1g', outcome: 'success', attempted_at: attemptedAt }, { dataDir: dir });

  const slo = writeRunSlo(dir);
  const file = path.join(dir, 'run-slo.json');
  const first = fs.readFileSync(file, 'utf8');
  assert.equal(slo.generated_at, attemptedAt);

  // A second build over the same ledger must not rewrite the file; this is the
  // property the build-clean gate relies on.
  writeRunSlo(dir);
  assert.equal(fs.readFileSync(file, 'utf8'), first);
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

test('a carried day fails the 1G stream even after a later verified day', () => {
  const status = streamStatus({
    id: 'stamp-1g',
    name: 'Stamp 1G',
    cadence_days: 1,
    kind: 'stamp',
  }, {
    rows: [
      { run_date: '2026-11-30', run_time: '17:00:00', category: '1G', processing_date: '2026-10-03' },
      { run_date: '2026-12-01', run_time: '17:00:00', category: '1G', processing_date: '2026-10-03', carried_forward: true },
      { run_date: '2026-12-02', run_time: '17:00:00', category: '1G', processing_date: '2026-10-04' },
      { run_date: '2026-12-03', run_time: '10:00:00', category: '4', processing_date: '2026-10-01' },
    ],
    attempt: { attempted_at: '2026-12-03T01:44:16.000Z', outcome: 'success' },
    now: Date.parse('2026-12-03T00:17:00Z'),
  });
  assert.equal(status.status, 'failed');
  assert.equal(status.last_success_at, '2026-12-03T01:44:16.000Z');
  assert.equal(status.last_verified_at, '2026-12-02T17:00:00.000Z');
  assert.match(status.failure_reason, /2026-12-01/);
  assert.match(status.failure_reason, /later day does not clear/);
  assert.equal(staleStreams({ streams: [status] }, Date.parse('2026-12-03T00:17:00Z')).length, 1);
});

test('carried-forward rows never prove the source was read', () => {
  const status = streamStatus({
    id: 'stamp-1g',
    name: 'Stamp 1G',
    cadence_days: 1,
    kind: 'stamp',
  }, {
    rows: [{ run_date: '2026-12-01', run_time: '17:00:00', category: '1G', carried_forward: true }],
    now: Date.parse('2026-12-01T20:00:00Z'),
  });
  assert.equal(status.status, 'unknown');
  assert.equal(status.last_success_at, '');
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
