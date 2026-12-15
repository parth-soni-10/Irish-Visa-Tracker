#!/usr/bin/env node
/**
 * Post-deploy canary.
 *
 * The deploy already compares the uploaded artifact with production. This is
 * the independent check a rollback decision can point at: the build marker, a
 * page, the search advert, the manifest and one hashed asset the page actually
 * references. A tree that uploaded HTML but not its script or data fails here,
 * so a half-built deploy is never treated as healthy.
 *
 *   node tools/build/deploy-canary.mjs [--base https://...] [--expect-commit <sha>]
 */

import { fileURLToPath } from 'node:url';

const DEFAULT_BASE = 'https://irishvisaupdatetracker.pages.dev';

async function get(fetchImpl, url, timeoutMs) {
  const response = await fetchImpl(url, {
    headers: { Accept: 'text/html,application/json;q=0.9,*/*;q=0.8' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  return response;
}

/**
 * @param {{baseUrl?: string, expectCommit?: string, fetchImpl?: Function, timeoutMs?: number}} options
 */
export async function runCanary(options = {}) {
  const baseUrl = String(options.baseUrl || DEFAULT_BASE).replace(/\/+$/, '');
  const fetchImpl = options.fetchImpl || fetch;
  const timeoutMs = options.timeoutMs || 15000;
  const checks = [];

  const add = (name, ok, detail) => checks.push({ name, ok, detail });

  try {
    const health = await get(fetchImpl, `${baseUrl}/api/health`, timeoutMs);
    const body = await health.json().catch(() => null);
    const build = body && (body.build || body);
    const commit = build && (build.commit || build.sha || '');
    add('health', health.ok && Boolean(body), `HTTP ${health.status}`);
    if (options.expectCommit) {
      add('build marker', String(commit).startsWith(String(options.expectCommit).slice(0, 12)),
        `served ${commit || 'none'} / expected ${options.expectCommit}`);
    }
  } catch (error) {
    add('health', false, error.message);
  }

  let html = '';
  try {
    const home = await get(fetchImpl, `${baseUrl}/`, timeoutMs);
    html = await home.text();
    add('home', home.ok && /<title>/i.test(html) && /<main/i.test(html), `HTTP ${home.status}`);
  } catch (error) {
    add('home', false, error.message);
  }

  try {
    const advert = await get(fetchImpl, `${baseUrl}/api/search`, timeoutMs);
    const body = await advert.json().catch(() => null);
    add('search advert', advert.ok && Boolean(body && body.modes), `HTTP ${advert.status}`);
  } catch (error) {
    add('search advert', false, error.message);
  }

  try {
    const manifest = await get(fetchImpl, `${baseUrl}/data/data_manifest.json`, timeoutMs);
    const body = await manifest.json().catch(() => null);
    add('manifest', manifest.ok && Boolean(body && Array.isArray(body.offices)), `HTTP ${manifest.status}`);
  } catch (error) {
    add('manifest', false, error.message);
  }

  const asset = (html.match(/<script[^>]+src="(\/scripts\/[^"]+\.js[^"]*)"/i) || [])[1];
  if (asset) {
    try {
      const response = await get(fetchImpl, `${baseUrl}${asset}`, timeoutMs);
      add('referenced asset', response.ok, `${asset} -> HTTP ${response.status}`);
    } catch (error) {
      add('referenced asset', false, `${asset}: ${error.message}`);
    }
  } else {
    add('referenced asset', false, 'index.html references no script bundle');
  }

  return { baseUrl, ok: checks.every((check) => check.ok), checks };
}

if (process.argv[1] && pathToSelf(process.argv[1])) {
  const flag = process.argv.indexOf('--base');
  const commitFlag = process.argv.indexOf('--expect-commit');
  runCanary({
    baseUrl: flag >= 0 ? process.argv[flag + 1] : process.env.CANARY_BASE_URL,
    expectCommit: commitFlag >= 0 ? process.argv[commitFlag + 1] : process.env.CANARY_EXPECT_COMMIT,
  }).then((result) => {
    for (const check of result.checks) {
      console.log(`${check.ok ? 'ok  ' : 'FAIL'} ${check.name}: ${check.detail}`);
    }
    if (!result.ok) process.exit(1);
  }).catch((error) => {
    console.error('Canary failed:', error);
    process.exit(1);
  });
}

function pathToSelf(value) {
  try {
    return fileURLToPath(import.meta.url) === value;
  } catch {
    return false;
  }
}
