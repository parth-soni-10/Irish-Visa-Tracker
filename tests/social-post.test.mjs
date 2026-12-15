import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { buildPost, latestOffice, postToBluesky, postToMastodon, runSocialPost } from '../tools/ops/social-post.mjs';

const OFFICE = {
  slug: 'new-delhi',
  name: 'New Delhi',
  report_date: '2026-12-03',
  decisions: 45216,
  approved: 37926,
  refused: 7290,
};

test('the post is built from the manifest and carries no applicant data', () => {
  const text = buildPost(OFFICE);
  assert.match(text, /New Delhi published 45,216 visa decisions dated 2026-12-03/);
  assert.match(text, /37,926 approved and 7,290 refused/);
  assert.match(text, /new-delhi-visa-decisions/);
  assert.doesNotMatch(text, /\b\d{8}\b/);
});

test('the latest office is the newest dated file', () => {
  const office = latestOffice({ offices: [OFFICE, { ...OFFICE, slug: 'dublin', report_date: '2026-12-04' }] });
  assert.equal(office.slug, 'dublin');
});

test('Bluesky creates a session and posts the record', async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    if (/createSession/.test(url)) {
      return new Response(JSON.stringify({ accessJwt: 'jwt', did: 'did:plc:test' }), { status: 200 });
    }
    return new Response(JSON.stringify({ uri: 'at://did:plc:test/app.bsky.feed.post/1' }), { status: 200 });
  };
  const result = await postToBluesky({ identifier: 'me', password: 'app-pass', text: 'hello', fetchImpl });
  assert.equal(result.platform, 'bluesky');
  assert.match(result.uri, /app\.bsky\.feed\.post/);
  assert.equal(calls.length, 2);
  assert.match(calls[1].options.headers.Authorization, /Bearer jwt/);
  assert.equal(JSON.parse(calls[1].options.body).record.text, 'hello');
});

test('Mastodon posts the status', async () => {
  const fetchImpl = async (url, options) => {
    assert.match(url, /\/api\/v1\/statuses$/);
    assert.match(options.headers.Authorization, /Bearer token/);
    return new Response(JSON.stringify({ url: 'https://example.social/@tracker/1' }), { status: 200 });
  };
  const result = await postToMastodon({ instance: 'https://example.social', token: 'token', text: 'hello', fetchImpl });
  assert.equal(result.platform, 'mastodon');
  assert.match(result.url, /example\.social/);
});

test('a dry run sends nothing', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iv-social-'));
  try {
    const manifest = path.join(dir, 'manifest.json');
    fs.writeFileSync(manifest, JSON.stringify({ offices: [OFFICE] }));
    const result = await runSocialPost({ manifestPath: manifest, send: false, fetchImpl: async () => { throw new Error('must not call'); } });
    assert.equal(result.dryRun, true);
    assert.match(result.text, /New Delhi/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('missing credentials are skipped, not treated as a post', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iv-social-'));
  try {
    const manifest = path.join(dir, 'manifest.json');
    fs.writeFileSync(manifest, JSON.stringify({ offices: [OFFICE] }));
    const result = await runSocialPost({ manifestPath: manifest, send: true, env: {}, fetchImpl: async () => { throw new Error('must not call'); } });
    assert.equal(result.posts.length, 2);
    assert.ok(result.posts.every((post) => post.skipped));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
