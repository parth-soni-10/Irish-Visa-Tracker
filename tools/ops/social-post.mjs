#!/usr/bin/env node
/**
 * Post a new official file to Bluesky and Mastodon.
 *
 * Dry-run by default. When the platform credentials are present, the tool
 * creates one short post from the manifest entry and sends it. It never posts
 * an application number, a name or a visitor-derived value, and it never prints
 * a token.
 *
 *   node tools/ops/social-post.mjs                    # dry-run, latest file
 *   node tools/ops/social-post.mjs --platform=bluesky # one platform
 *   BLUESKY_IDENTIFIER=... BLUESKY_APP_PASSWORD=... node tools/ops/social-post.mjs --send
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { SITE_ORIGIN } from '../build/site-config.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const MANIFEST = path.join(ROOT, 'data', 'data_manifest.json');

const num = (value) => Number(value || 0).toLocaleString('en-IE');
const OFFICE_URL = (slug) => `${SITE_ORIGIN}/${slug}-visa-decisions`;

export function latestOffice(manifest) {
  const offices = (manifest && manifest.offices) || [];
  return offices
    .filter((office) => office && office.slug && Number(office.decisions) > 0)
    .sort((a, b) => String(b.report_date || '').localeCompare(String(a.report_date || '')))[0] || null;
}

export function buildPost(office) {
  if (!office) return '';
  const rate = office.decisions ? ((Number(office.approved) / Number(office.decisions)) * 100).toFixed(1) : null;
  return `${office.name} published ${num(office.decisions)} visa decisions dated ${office.report_date}: ` +
    `${num(office.approved)} approved and ${num(office.refused)} refused` +
    (rate ? ` (${rate}% approved)` : '') + '. ' +
    `Independent, unofficial record: ${OFFICE_URL(office.slug)}`;
}

async function jsonRequest(fetchImpl, url, options) {
  const response = await fetchImpl(url, options);
  const text = await response.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = null; }
  if (!response.ok) {
    const message = body && (body.error || body.message || body.error_description);
    throw new Error(`${url} -> HTTP ${response.status}${message ? `: ${message}` : ''}`);
  }
  return body;
}

export async function postToBluesky({ service = 'https://bsky.social', identifier, password, text, fetchImpl = fetch }) {
  if (!identifier || !password) throw new Error('Bluesky identifier and app password are required');
  const session = await jsonRequest(fetchImpl, `${service}/xrpc/com.atproto.server.createSession`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, password }),
  });
  if (!session || !session.accessJwt || !session.did) throw new Error('Bluesky session response is missing a token');
  const record = {
    text,
    createdAt: new Date().toISOString(),
    langs: ['en'],
  };
  const created = await jsonRequest(fetchImpl, `${service}/xrpc/com.atproto.repo.createRecord`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.accessJwt}` },
    body: JSON.stringify({ repo: session.did, collection: 'app.bsky.feed.post', record }),
  });
  return { platform: 'bluesky', uri: created && created.uri ? created.uri : null };
}

export async function postToMastodon({ instance, token, text, fetchImpl = fetch }) {
  if (!instance || !token) throw new Error('Mastodon instance and token are required');
  const base = String(instance).replace(/\/+$/, '');
  const status = await jsonRequest(fetchImpl, `${base}/api/v1/statuses`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ status: text, visibility: 'public' }),
  });
  return { platform: 'mastodon', url: status && status.url ? status.url : null };
}

const readJson = (file) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
};

export async function runSocialPost(options = {}) {
  const env = options.env || process.env;
  const fetchImpl = options.fetchImpl || fetch;
  const manifest = JSON.parse(fs.readFileSync(options.manifestPath || MANIFEST, 'utf8'));
  const office = latestOffice(manifest);
  if (!office) throw new Error('No published office file to post');
  const text = buildPost(office);
  const platform = options.platform || 'both';
  const send = options.send === true;
  const statePath = options.statePath || env.SOCIAL_STATE_PATH || path.join(ROOT, '.cache', 'social-post-state.json');
  const key = `${office.slug}|${office.report_date}`;
  const state = readJson(statePath);
  if (options.once !== false && state && state.last === key) {
    return { dryRun: !send, skipped: 'already posted', office: office.slug, text, posts: [] };
  }

  if (!send) return { dryRun: true, office: office.slug, text, posts: [] };

  const posts = [];
  if (platform === 'both' || platform === 'bluesky') {
    const identifier = env.BLUESKY_IDENTIFIER;
    const password = env.BLUESKY_APP_PASSWORD;
    if (!identifier || !password) {
      posts.push({ platform: 'bluesky', skipped: 'credentials not configured' });
    } else {
      posts.push(await postToBluesky({
        service: env.BLUESKY_SERVICE || 'https://bsky.social',
        identifier,
        password,
        text,
        fetchImpl,
      }));
    }
  }
  if (platform === 'both' || platform === 'mastodon') {
    const instance = env.MASTODON_INSTANCE;
    const token = env.MASTODON_TOKEN;
    if (!instance || !token) {
      posts.push({ platform: 'mastodon', skipped: 'credentials not configured' });
    } else {
      posts.push(await postToMastodon({ instance, token, text, fetchImpl }));
    }
  }
  if (posts.some((post) => !post.skipped)) {
    fs.mkdirSync(path.dirname(statePath), { recursive: true });
    fs.writeFileSync(statePath, JSON.stringify({ last: key, at: new Date().toISOString() }, null, 2) + '\n');
  }
  return { dryRun: false, office: office.slug, text, posts };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const platformFlag = process.argv.find((arg) => arg.startsWith('--platform='));
  runSocialPost({
    platform: platformFlag ? platformFlag.split('=')[1] : 'both',
    send: process.argv.includes('--send'),
  }).then((result) => {
    console.log(result.text);
    if (result.dryRun) {
      console.log('Dry run. Add --send and the platform credentials to post.');
      return;
    }
    for (const post of result.posts) {
      console.log(post.skipped ? `${post.platform}: skipped (${post.skipped})` : `${post.platform}: posted ${post.uri || post.url || ''}`);
    }
  }).catch((error) => {
    console.error('Social post failed:', error.message);
    process.exit(1);
  });
}
