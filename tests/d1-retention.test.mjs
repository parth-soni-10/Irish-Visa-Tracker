import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../tools/data/d1-retention.mjs', import.meta.url));

async function startServer(handler) {
  const server = http.createServer(handler);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    base: `http://127.0.0.1:${server.address().port}`,
    close() {
      if (server.closeAllConnections) server.closeAllConnections();
      server.close();
    },
  };
}

function runRetention(env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SCRIPT], {
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (data) => { stdout += data; });
    child.stderr.on('data', (data) => { stderr += data; });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

function mockD1({ deleteChanges = 2 } = {}) {
  const statements = [];
  return {
    handler(req, res) {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', () => {
        const request = JSON.parse(body || '{}');
        statements.push(request);
        const isSelect = String(request.sql || '').startsWith('SELECT');
        const result = isSelect
          ? [{ results: [{ expired_rows: 2 }], success: true, meta: {} }]
          : [{ results: [], success: true, meta: { changes: deleteChanges } }];
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, result }));
      });
    },
    statements,
  };
}

test('D1 retention deletes every expired table set', async (t) => {
  const mock = mockD1();
  const { base, close } = await startServer(mock.handler);
  t.after(close);

  const result = await runRetention({
    CLOUDFLARE_API_TOKEN: 'test-token',
    CLOUDFLARE_ACCOUNT_ID: 'test-account',
    D1_DATABASE_ID: 'test-database',
    D1_API_BASE: base,
  });

  assert.equal(result.code, 0, result.stderr + result.stdout);
  assert.equal(JSON.parse(result.stdout).ok, true);
  assert.equal(mock.statements.length, 10, 'each table needs a count and a delete');
  assert.deepEqual(
    mock.statements
      .map((statement) => statement.sql.match(/FROM (conversion_events|rate_limits|client_errors|submissions|idempotency_keys)/)?.[1])
      .filter(Boolean),
    [
      'conversion_events', 'conversion_events',
      'rate_limits', 'rate_limits',
      'client_errors', 'client_errors',
      'submissions', 'submissions',
      'idempotency_keys', 'idempotency_keys',
    ],
  );
  const rateLimitParams = mock.statements
    .filter((statement) => /rate_limits/.test(statement.sql))
    .map((statement) => statement.params[0]);
  assert.ok(rateLimitParams.every((value) => Number.isFinite(value) && value > 0));
});

test('D1 retention fails when a delete removes fewer rows than it found', async (t) => {
  const mock = mockD1({ deleteChanges: 1 });
  const { base, close } = await startServer(mock.handler);
  t.after(close);

  const result = await runRetention({
    CLOUDFLARE_API_TOKEN: 'test-token',
    CLOUDFLARE_ACCOUNT_ID: 'test-account',
    D1_DATABASE_ID: 'test-database',
    D1_API_BASE: base,
  });

  assert.equal(result.code, 1, result.stderr + result.stdout);
  assert.equal(JSON.parse(result.stdout).ok, false);
  assert.match(result.stderr, /found 2 expired rows but deleted 1/);
});

test('D1 retention fails closed without credentials', async () => {
  const result = await runRetention({
    CLOUDFLARE_API_TOKEN: '',
    CLOUDFLARE_ACCOUNT_ID: '',
    D1_DATABASE_ID: '',
  });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /CLOUDFLARE_API_TOKEN is not configured/);
});
