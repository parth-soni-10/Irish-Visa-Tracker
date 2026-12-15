import assert from 'node:assert/strict';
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

function fixtureBodies(office) {
  const today = new Date().toISOString().slice(0, 10);
  return new Map([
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

async function runMonitor(office) {
  const server = await startFixtureServer(fixtureBodies(office));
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
