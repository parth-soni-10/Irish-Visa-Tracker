import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// This is the pre-merge New Delhi record: the report is overdue even though
// the source was read successfully, so read age alone would call it healthy.
const HISTORICAL_OFFICE = {
  slug: 'new-delhi',
  name: 'New Delhi',
  report_date: '2026-12-03',
  due_at: '2026-12-04',
  overdue: true,
  publication_status: 'overdue',
  last_success_at: '2026-12-04T08:46:21.767Z',
  cadence_days: 3,
};

const CASES = [
  { label: 'an overdue flag', office: HISTORICAL_OFFICE },
  {
    label: 'a build-time published flag whose due date has passed',
    office: { ...HISTORICAL_OFFICE, overdue: false, publication_status: 'published' },
  },
];

function fixtureBodies(office, attempts = null) {
  const today = new Date().toISOString().slice(0, 10);
  const bodies = new Map([
    ['/api/health', JSON.stringify({
      status: 'healthy',
      services: { database: 'healthy', storage: 'healthy' },
      commit: 'monitor-test',
    })],
    ['/data/freshness.json', JSON.stringify({
      generated_at: new Date().toISOString(),
      offices: [office],
    })],
    ['/data/stamp_1g.json', JSON.stringify([
      { run_date: today, category: '1G', processing_date: '2026-10-03' },
    ])],
    ['/data/stream-freshness.json', JSON.stringify({
      generated_at: new Date().toISOString(),
      streams: [],
    })],
    ['/data/known-gaps.json', JSON.stringify({ streams: {} })],
  ]);
  if (attempts) bodies.set('/data/ingest-attempts.json', JSON.stringify(attempts));
  return bodies;
}

function startFixtureServer(bodies) {
  const server = http.createServer((request, response) => {
    const body = bodies.get(request.url);
    if (!body) {
      response.writeHead(404, { 'content-type': 'text/plain' });
      response.end('not found');
      return;
    }
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(body);
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

async function runMonitor(office, attempts = null) {
  const server = await startFixtureServer(fixtureBodies(office, attempts));
  const { port } = server.address();
  const child = spawn(process.execPath, [path.join(ROOT, 'tools', 'ops/monitor.mjs')], {
    cwd: ROOT,
    env: { ...process.env, MONITOR_BASE_URL: `http://127.0.0.1:${port}` },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => { stdout += chunk; });
  child.stderr.on('data', (chunk) => { stderr += chunk; });

  try {
    const exitCode = await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', resolve);
    });
    return { exitCode, stdout, stderr };
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('the real monitor treats a readable source still serving its newest report as waiting, not failed', { timeout: 30000 }, async () => {
  const attempt = JSON.parse(fs.readFileSync(
    new URL('./fixtures/monitor/new-delhi-ingest-attempt.json', import.meta.url), 'utf8'
  ));
  const office = {
    slug: 'new-delhi',
    name: 'New Delhi',
    status: 'official',
    report_date: '2026-12-23',
    due_at: '2026-12-24',
    overdue: true,
    publication_status: 'overdue',
    last_success_at: '2026-12-24T08:46:34.246Z',
    last_read_at: new Date().toISOString(),
    last_attempt_at: new Date().toISOString(),
    cadence_days: 3,
  };
  const { exitCode, stdout, stderr } = await runMonitor(office, {
    offices: { 'embassy-ingest:new-delhi': attempt },
    streams: {},
  });
  assert.equal(exitCode, 0, `stdout:\n${stdout}\nstderr:\n${stderr}`);
  assert.match(stdout, /WAITING on official publication: New Delhi: report 2026-12-23 overdue since 2026-12-24/);
  assert.match(stdout, /the source was readable at 2026-12-25T15:31:26\.109Z and still returned report 2026-12-23; waiting for the next official file/);
  assert.match(stdout, /PASS freshness .*waiting on official publication/);
  assert.match(stdout, /STATUS: PASS \(1 readable source waiting on official publication\)/);
});

test('the real monitor still fails when the readable source returned a different report file', { timeout: 30000 }, async () => {
  const attempt = JSON.parse(fs.readFileSync(
    new URL('./fixtures/monitor/new-delhi-ingest-attempt.json', import.meta.url), 'utf8'
  ));
  const office = {
    slug: 'new-delhi',
    name: 'New Delhi',
    status: 'official',
    report_date: '2026-12-23',
    due_at: '2026-12-24',
    overdue: true,
    publication_status: 'overdue',
    last_success_at: '2026-12-24T08:46:34.246Z',
    last_read_at: new Date().toISOString(),
    last_attempt_at: new Date().toISOString(),
    cadence_days: 3,
  };
  const { exitCode, stderr } = await runMonitor(office, {
    offices: { 'embassy-ingest:new-delhi': { ...attempt, report_date: '2026-12-22' } },
    streams: {},
  });
  assert.equal(exitCode, 1);
  assert.match(stderr, /freshness: New Delhi: report 2026-12-23 overdue since 2026-12-24/);
});

test('the real monitor still fails when the latest ingest failed', { timeout: 30000 }, async () => {
  const attempt = JSON.parse(fs.readFileSync(
    new URL('./fixtures/monitor/new-delhi-ingest-attempt.json', import.meta.url), 'utf8'
  ));
  const office = {
    slug: 'new-delhi',
    name: 'New Delhi',
    status: 'official',
    report_date: '2026-12-23',
    due_at: '2026-12-24',
    overdue: true,
    publication_status: 'overdue',
    last_success_at: '2026-12-24T08:46:34.246Z',
    last_read_at: new Date().toISOString(),
    last_attempt_at: new Date().toISOString(),
    cadence_days: 3,
  };
  const { exitCode, stderr } = await runMonitor(office, {
    offices: { 'embassy-ingest:new-delhi': { ...attempt, outcome: 'source_unavailable' } },
    streams: {},
  });
  assert.equal(exitCode, 1);
  assert.match(stderr, /freshness: New Delhi: report 2026-12-23 overdue since 2026-12-24/);
});

for (const { label, office } of CASES) {
  test(`the real monitor fails for ${label} despite a successful read`, { timeout: 30000 }, async () => {
    const { exitCode, stdout, stderr } = await runMonitor(office);
    assert.equal(
      exitCode,
      1,
      `monitor should fail for ${label}\nstdout:\n${stdout}\nstderr:\n${stderr}`,
    );
    assert.match(
      stderr,
      /freshness: New Delhi: report 2026-12-03 overdue since 2026-12-04 \(last success 2026-12-04T08:46:21\.767Z\)/,
    );
    assert.match(stdout, /PASS health/);
    assert.match(stdout, /PASS stamp 1G/);
    assert.match(stdout, /PASS streams/);
  });
}
