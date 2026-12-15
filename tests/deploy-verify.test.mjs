import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { isIgnored, limitFiles, normaliseAsset, stripCloudflareAnalytics, stripGeneratedBuildTime, projectSnapshot } from '../tools/qa/verify-deploy.mjs';

const VERIFY_SCRIPT = fileURLToPath(new URL('../tools/qa/verify-deploy.mjs', import.meta.url));

function makeDist(commit) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-verify-'));
  fs.writeFileSync(path.join(dir, 'build-info.json'), JSON.stringify({ commit, built_at: '2026-11-17T11:00:00Z' }));
  fs.writeFileSync(path.join(dir, 'index.html'), '<h1>same</h1>\n');
  fs.writeFileSync(path.join(dir, 'asset.txt'), 'same\n');
  return dir;
}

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
    }
  };
}

function runVerifier(base, dist, commit, extraEnv = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [VERIFY_SCRIPT], {
      env: {
        ...process.env,
        VERIFY_BASE_URL: base,
        VERIFY_DIST_DIR: dist,
        VERIFY_COMMIT: commit,
        VERIFY_TIMEOUT_MS: '4000',
        VERIFY_INTERVAL_MS: '25',
        ...extraEnv
      },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('verifier timed out in test'));
    }, 10000);
    child.stdout.on('data', (data) => { stdout += data; });
    child.stderr.on('data', (data) => { stderr += data; });
    child.on('error', (error) => { clearTimeout(timer); reject(error); });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

function send(res, status, type, body) {
  res.writeHead(status, { 'Content-Type': type });
  res.end(body);
}

test("deploy verifier removes only the Pages analytics injection (+2 more)", async () => {
  await (async () => {
  const local = '<!doctype html><html><body><h1>Tracker</h1>\n</body></html>\n';
  const live =
    '<!doctype html><html><body><h1>Tracker</h1>\n' +
    "<!-- Cloudflare Pages Analytics --><script defer src='https://static.cloudflareinsights.com/beacon.min.js' data-cf-beacon='{\"token\":\"test\"}'></script><!-- Cloudflare Pages Analytics -->" +
    '</body></html>\n';
  assert.equal(stripCloudflareAnalytics(live), local);
  assert.equal(normaliseAsset('index.html', Buffer.from(live)).toString('utf8'), local);
})();
  await (async () => {
  const html = Buffer.from('<p>line</p>\r\n<p>next</p>\r\n');
  assert.equal(normaliseAsset('page.html', html).toString('utf8'), '<p>line</p>\n<p>next</p>\n');

  const binary = Buffer.from([0, 1, 2, 13, 10, 255]);
  assert.deepEqual(normaliseAsset('icon.png', binary), binary);

  const csv = Buffer.from('office,decisions\r\nNew Delhi,43599\r\n');
  assert.equal(normaliseAsset('data/snapshots/2026-11-20/office-summary.csv', csv).toString('utf8'), 'office,decisions\nNew Delhi,43599\n');
})();
  await (async () => {
  const first = Buffer.from(JSON.stringify({ generated_at: '2026-11-17T10:00:00Z', rows: [['x']] }));
  const second = Buffer.from(JSON.stringify({ generated_at: '2026-11-17T11:00:00Z', rows: [['x']] }));
  for (const name of ['data/search_fallback.json', 'data/search_preview.json', 'data/run-slo.json']) {
    assert.deepEqual(normaliseAsset(name, first), normaliseAsset(name, second), name);
  }

  // Nested build clocks are noise too; real content still differs.
  const nestedA = Buffer.from(JSON.stringify({ generated_at: 'a', checks: [{ checked_at: 'a', status: 'ok' }] }));
  const nestedB = Buffer.from(JSON.stringify({ generated_at: 'b', checks: [{ checked_at: 'b', status: 'ok' }] }));
  assert.deepEqual(normaliseAsset('data/run-slo.json', nestedA), normaliseAsset('data/run-slo.json', nestedB));
  const changed = Buffer.from(JSON.stringify({ generated_at: 'b', checks: [{ checked_at: 'b', status: 'failed' }] }));
  assert.notDeepEqual(normaliseAsset('data/run-slo.json', nestedA), normaliseAsset('data/run-slo.json', changed));

  // Durations are measured from "now", so two builds minutes apart differ by a
  // tenth; absolute timestamps still have to match.
  const timed = Buffer.from(JSON.stringify({ generated_at: 'a', streams: [{ detection_hours: 2.2, due_at: '2026-12-01T00:00:00.000Z' }] }));
  const later = Buffer.from(JSON.stringify({ generated_at: 'b', streams: [{ detection_hours: 2.3, due_at: '2026-12-01T00:00:00.000Z' }] }));
  assert.deepEqual(normaliseAsset('data/run-slo.json', timed), normaliseAsset('data/run-slo.json', later));
  const movedDue = Buffer.from(JSON.stringify({ generated_at: 'b', streams: [{ detection_hours: 2.3, due_at: '2026-12-02T00:00:00.000Z' }] }));
  assert.notDeepEqual(normaliseAsset('data/run-slo.json', timed), normaliseAsset('data/run-slo.json', movedDue));

  // The SLO snapshot follows the ledger, so a later run may move the due date,
  // the status and the summary while still describing the same deployment.
  const snapshot = (extra) => Buffer.from(JSON.stringify({
    generated_at: extra.at,
    offices: [{ office: 'new-delhi', due_at: extra.due, overdue: extra.overdue }],
    streams: [{ stream: 'work-permits', status: extra.status }],
    summary: { overdue_offices: extra.overdue ? 1 : 0 }
  }));
  const early = snapshot({ at: 'a', due: '2026-12-02T19:00:00.000Z', status: 'ok', overdue: false });
  const late = snapshot({ at: 'b', due: '2026-12-02T20:49:52.589Z', status: 'failed', overdue: true });
  assert.equal(projectSnapshot('data/run-slo.json', early), projectSnapshot('data/run-slo.json', late));
  const missingStream = Buffer.from(JSON.stringify({ offices: [{ office: 'new-delhi' }], streams: [] }));
  assert.notEqual(projectSnapshot('data/run-slo.json', early), projectSnapshot('data/run-slo.json', missingStream));
  assert.equal(projectSnapshot('data/freshness.json', early), null);
})();
});

test("deploy verifier skips Pages-consumed platform files (+2 more)", async () => {
  await (async () => {
  assert.equal(isIgnored('_redirects'), true);
  assert.equal(isIgnored('_routes.json'), true);
  assert.equal(isIgnored('_headers'), true);
  assert.equal(isIgnored('404.html'), true);
  assert.equal(isIgnored('accuracy.html'), true);
  assert.equal(isIgnored('index.html'), false);
})();
  await (async () => {
  const first = '<time id="latest-reports-generated" datetime="2026-11-17T10:00:00Z">10:00 UTC</time>';
  const second = '<time id="latest-reports-generated" datetime="2026-11-17T11:00:00Z">11:00 UTC</time>';
  assert.equal(stripGeneratedBuildTime(first), '<time id="latest-reports-generated"></time>');
  assert.equal(stripGeneratedBuildTime(first), stripGeneratedBuildTime(second));
})();
  await (async () => {
  const first = '<strong>Page built:</strong> <time datetime="2026-11-17T10:00:00Z">17 November 2026 at 10:00</time> Dublin time';
  const second = '<strong>Page built:</strong> <time datetime="2026-11-17T11:00:00Z">17 November 2026 at 11:00</time> Dublin time';
  assert.equal(stripGeneratedBuildTime(first), '<strong>Page built:</strong><time></time> Dublin time');
  assert.equal(stripGeneratedBuildTime(first), stripGeneratedBuildTime(second));
})();
});

test("deploy verifier retries a transient edge mismatch (+2 more)", async (t) => {
  await (async (t) => {
  const commit = 'a'.repeat(40);
  const dist = makeDist(commit);
  let assetRequests = 0;
  const { base, close } = await startServer((req, res) => {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    if (pathname === '/build-info.json') return send(res, 200, 'application/json', JSON.stringify({ commit }));
    if (pathname === '/asset.txt') {
      assetRequests += 1;
      return send(res, 200, 'text/plain', assetRequests === 1 ? 'stale\n' : 'same\n');
    }
    if (pathname === '/index.html') return send(res, 200, 'text/html', '<h1>same</h1>\n');
    return send(res, 404, 'text/plain', '');
  });
  t.after(() => {
    close();
    fs.rmSync(dist, { recursive: true, force: true });
  });

  const result = await runVerifier(base, dist, commit);
  assert.equal(result.code, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /Deployment verified/);
  assert.match(result.stdout, /after 2 attempts/);
  assert.ok(assetRequests >= 2, `expected a retry, saw ${assetRequests} asset request(s)`);
})(t);
  await (async (t) => {
  const commit = 'b'.repeat(40);
  const newer = 'c'.repeat(40);
  const dist = makeDist(commit);
  const outputPath = path.join(os.tmpdir(), `deploy-verify-${process.pid}-${Date.now()}`);
  let infoRequests = 0;
  const { base, close } = await startServer((req, res) => {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    if (pathname === '/build-info.json') {
      infoRequests += 1;
      return send(res, 200, 'application/json', JSON.stringify({ commit: infoRequests === 1 ? commit : newer }));
    }
    if (pathname === '/asset.txt') return send(res, 200, 'text/plain', 'stale\n');
    if (pathname === '/index.html') return send(res, 200, 'text/html', '<h1>same</h1>\n');
    return send(res, 404, 'text/plain', '');
  });
  t.after(() => {
    close();
    fs.rmSync(dist, { recursive: true, force: true });
    fs.rmSync(outputPath, { force: true });
  });

  const result = await runVerifier(base, dist, commit, { GITHUB_OUTPUT: outputPath });
  assert.equal(result.code, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /Deployment superseded/);
  assert.match(result.stdout, new RegExp(newer.slice(0, 12)));
  assert.match(fs.readFileSync(outputPath, 'utf8'), /superseded=true/);
})(t);
  await (async (t) => {
  const commit = 'd'.repeat(40);
  const dist = makeDist(commit);
  const { base, close } = await startServer((req, res) => {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    if (pathname === '/build-info.json') return send(res, 200, 'application/json', JSON.stringify({ commit }));
    if (pathname === '/asset.txt') return send(res, 200, 'text/plain', 'different\n');
    if (pathname === '/index.html') return send(res, 200, 'text/html', '<h1>same</h1>\n');
    return send(res, 404, 'text/plain', '');
  });
  t.after(() => {
    close();
    fs.rmSync(dist, { recursive: true, force: true });
  });

  const result = await runVerifier(base, dist, commit);
  assert.equal(result.code, 1, result.stderr + result.stdout);
  assert.match(result.stderr, /artifacts still differ/);
  assert.match(result.stderr, /asset\.txt: content differs/);
})(t);
});

test('every artifact is compared unless sampling is asked for', () => {
  const files = Array.from({ length: 40 }, (_, index) => `page-${index}.html`);
  assert.equal(limitFiles(files).length, 40);
  assert.equal(limitFiles(files, 0).length, 40);
  assert.equal(limitFiles(files, 5).length, 5);
  const withEntryPoint = ['index.html', ...files];
  assert.ok(limitFiles(withEntryPoint, 5).includes('index.html'), 'a sample keeps the entry point');
});

test('deploy verifier retries a transient network failure', async (t) => {
  const commit = 'e'.repeat(40);
  const dist = makeDist(commit);
  let assetRequests = 0;
  const { base, close } = await startServer((req, res) => {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    if (pathname === '/build-info.json') return send(res, 200, 'application/json', JSON.stringify({ commit }));
    if (pathname === '/asset.txt') {
      assetRequests += 1;
      if (assetRequests === 1) {
        req.socket.destroy();
        return;
      }
      return send(res, 200, 'text/plain', 'same\n');
    }
    if (pathname === '/index.html') return send(res, 200, 'text/html', '<h1>same</h1>\n');
    return send(res, 404, 'text/plain', '');
  });
  t.after(() => {
    close();
    fs.rmSync(dist, { recursive: true, force: true });
  });

  const result = await runVerifier(base, dist, commit);
  assert.equal(result.code, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /after 2 attempts/);
  assert.ok(assetRequests >= 2, `expected a network retry, saw ${assetRequests} asset request(s)`);
});

test('deploy verifier rechecks every artifact before declaring success', async (t) => {
  const commit = 'f'.repeat(40);
  const dist = makeDist(commit);
  let assetRequests = 0;
  let indexRequests = 0;
  const { base, close } = await startServer((req, res) => {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    if (pathname === '/build-info.json') return send(res, 200, 'application/json', JSON.stringify({ commit }));
    if (pathname === '/asset.txt') {
      assetRequests += 1;
      return send(res, 200, 'text/plain', assetRequests === 1 ? 'stale\n' : 'same\n');
    }
    if (pathname === '/index.html') {
      indexRequests += 1;
      return send(res, 200, 'text/html', indexRequests === 1 ? '<h1>same</h1>\n' : '<h1>changed</h1>\n');
    }
    return send(res, 404, 'text/plain', '');
  });
  t.after(() => {
    close();
    fs.rmSync(dist, { recursive: true, force: true });
  });

  const result = await runVerifier(base, dist, commit);
  assert.equal(result.code, 1, result.stderr + result.stdout);
  assert.match(result.stderr, /index\.html: content differs/);
  assert.ok(indexRequests >= 2, `expected every artifact to be rechecked, saw ${indexRequests} index request(s)`);
});
