import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ensureSchema } from '../functions/db-schema.js';
import { getDb, getDbSafe, isPreviewEnvironment, PREVIEW_READ_ONLY } from '../functions/db-guard.js';
import { onRequest as installGuard } from '../functions/_middleware.js';

function mockDb() {
  const prepared = [];
  return {
    prepared,
    prepare(sql) {
      prepared.push(sql);
      return {
        bind() { return this; },
        async run() { return { success: true }; },
        async all() { return { results: [] }; },
        async first() { return null; }
      };
    }
  };
}

test('production keeps the raw D1 binding', () => {
  const db = mockDb();
  assert.equal(isPreviewEnvironment({ CF_PAGES_BRANCH: 'main' }), false);
  assert.equal(getDb({ CF_PAGES_BRANCH: 'main', DB: db }), db);
});

test('feature branches and unknown preview branches are read-only', () => {
  for (const branch of ['feature/x', 'pr-123', 'preview', 'staging']) {
    assert.equal(isPreviewEnvironment({ CF_PAGES_BRANCH: branch }), true, branch);
  }
});

test('preview blocks writes before they reach D1', () => {
  const db = mockDb();
  const guarded = getDb({ CF_PAGES_BRANCH: 'feature/x', DB: db });
  assert.throws(() => guarded.prepare('INSERT INTO submissions (form) VALUES (?)'), /blocked/);
  assert.throws(() => guarded.prepare('SELECT 1; DELETE FROM submissions'), /blocked/);
  assert.throws(() => guarded.exec('DELETE FROM submissions'), /blocked/);
  assert.throws(() => guarded.batch([]), /blocked/);
  // D1 sessions expose their own prepare/exec/batch methods; do not hand one
  // out from a preview binding.
  assert.throws(() => guarded.withSession(), /blocked/);
  assert.equal(db.prepared.length, 0);
});

test('a Pages deployment without a branch fails closed', () => {
  // CF_PAGES_URL is hash-based for production too, so it cannot distinguish a
  // preview. A deployed environment that cannot prove it is `main` must not
  // hand out the writable production binding.
  assert.equal(isPreviewEnvironment({
    CF_PAGES: '1',
    CF_PAGES_URL: 'https://abc123.irishvisaupdatetracker.pages.dev'
  }), true);

  // A bare unit-test environment is not a Pages deployment. Direct imports
  // can still pass a mock DB without a branch.
  assert.equal(isPreviewEnvironment({}), false);
  assert.equal(isPreviewEnvironment({ DB: mockDb() }), false);
});

test('preview allows reads, read-only CTEs and read-only pragmas', () => {
  const db = mockDb();
  const guarded = getDb({ CF_PAGES_BRANCH: 'feature/x', DB: db });

  guarded.prepare('SELECT 1').all();
  guarded.prepare('WITH recent AS (SELECT 1) SELECT * FROM recent').all();
  guarded.prepare('PRAGMA table_info(submissions)').all();

  assert.deepEqual(db.prepared, [
    'SELECT 1',
    'WITH recent AS (SELECT 1) SELECT * FROM recent',
    'PRAGMA table_info(submissions)'
  ]);
});

test('preview rejects mutating CTEs and pragmas', () => {
  const db = mockDb();
  const guarded = getDb({ CF_PAGES_BRANCH: 'feature/x', DB: db });
  assert.throws(() => guarded.prepare('WITH x AS (SELECT 1) INSERT INTO submissions (form) SELECT form FROM x'), /blocked/);
  assert.throws(() => guarded.prepare('PRAGMA writable_schema = ON'), /blocked/);
  assert.equal(db.prepared.length, 0);
});

test('preview schema bootstrap is skipped, not turned into a 500', async () => {
  const db = mockDb();
  const guarded = getDb({ CF_PAGES_BRANCH: 'feature/x', DB: db });
  assert.equal(guarded[PREVIEW_READ_ONLY], true);
  await ensureSchema(guarded);
  assert.equal(db.prepared.length, 0);
});

test('middleware mutates the env every downstream handler reads', async () => {
  const previewDb = mockDb();
  const previewEnv = { CF_PAGES_BRANCH: 'feature/x', DB: previewDb };
  const preview = {
    env: previewEnv,
    async next() {
      // Pages passes the original env object to downstream handlers.
      assert.notEqual(previewEnv.DB, previewDb);
      assert.throws(() => previewEnv.DB.prepare('DELETE FROM submissions'), /blocked/);
      return new Response('ok');
    }
  };
  const response = await installGuard(preview);
  assert.equal(await response.text(), 'ok');
  assert.equal(preview.env, previewEnv);

  const productionDb = mockDb();
  const productionEnv = { CF_PAGES_BRANCH: 'main', DB: productionDb };
  const production = {
    env: productionEnv,
    async next() {
      assert.equal(productionEnv.DB, productionDb);
      return new Response('ok');
    }
  };
  await installGuard(production);
  assert.equal(production.env, productionEnv);
});

test('preview rejects mutating HTTP routes before handlers run', async () => {
  const db = mockDb();
  const env = { CF_PAGES_BRANCH: 'pr-123', DB: db };
  for (const [method, path] of [
    ['POST', '/api/telegram/start'],
    ['POST', '/api/push/subscribe'],
    ['POST', '/api/admin/retention'],
    ['DELETE', '/api/admin/tokens'],
    ['POST', '/api/events'],
    ['POST', '/api/predict/feedback'],
    ['GET', '/api/push/unsubscribe']
  ]) {
    let reached = false;
    const response = await installGuard({
      env,
      request: new Request(`https://pr-123.irishvisaupdatetracker.pages.dev${path}`, { method }),
      async next() {
        reached = true;
        return new Response('handler should not run');
      }
    });
    assert.equal(response.status, 405, `${method} ${path}`);
    assert.equal(reached, false, `${method} ${path} reached the handler`);
    assert.equal(db.prepared.length, 0, `${method} ${path} touched D1`);
  }
});

test('preview allows reads and the three read-only POST APIs', async () => {
  const env = { CF_PAGES_BRANCH: 'pr-123', DB: mockDb() };
  for (const [method, path] of [
    ['GET', '/api/health'],
    ['HEAD', '/api/health'],
    ['POST', '/api/search'],
    ['POST', '/api/predict'],
    ['POST', '/api/checklist']
  ]) {
    let reached = false;
    const response = await installGuard({
      env,
      request: new Request(`https://pr-123.irishvisaupdatetracker.pages.dev${path}`, { method }),
      async next() {
        reached = true;
        return new Response('ok');
      }
    });
    assert.equal(await response.text(), 'ok', `${method} ${path}`);
    assert.equal(reached, true, `${method} ${path} was blocked`);
  }
});

test('production is not given the preview request guard', async () => {
  const env = { CF_PAGES_BRANCH: 'main', DB: mockDb() };
  let reached = false;
  const response = await installGuard({
    env,
    request: new Request('https://irishvisaupdatetracker.pages.dev/api/telegram/start', { method: 'POST' }),
    async next() {
      reached = true;
      return new Response('ok');
    }
  });
  assert.equal(await response.text(), 'ok');
  assert.equal(reached, true);
});

test('the optional getter returns null when D1 is absent', async () => {
  assert.equal(await getDbSafe({}), null);
  assert.equal(await getDbSafe(null), null);
});
