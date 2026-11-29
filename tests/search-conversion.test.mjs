import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const ROOT = new URL('../', import.meta.url);
const read = (name) => readFile(new URL(name, ROOT), 'utf8');

test('the homepage answers the query in visible copy and keeps freshness current', async () => {
  const html = await read('index.html');
  assert.match(html, /What this page answers/);
  assert.match(html, /<strong>Is my number published\?<\/strong>/);
  assert.match(html, /data-freshness-line/);
  assert.match(html, /Next expected New Delhi update/);
  assert.match(html, /Last checked/);
});

test('primary search forms keep the office selector behind an optional disclosure', async () => {
  const [script, html] = await Promise.all([read('scripts/index.js'), read('index.html')]);
  const homeForm = script.slice(script.indexOf('home-lookup-form'), script.indexOf('home-search-options'));
  const landingForm = html.slice(html.indexOf('class="landing-search"'), html.indexOf('landing-search-options'));
  assert.ok(homeForm.length > 0 && landingForm.length > 0);
  assert.doesNotMatch(homeForm, /id="home-office"/);
  assert.doesNotMatch(landingForm, /id="landing-office"/);
  assert.match(script, /<details class="search-options" id="home-search-options">/);
  assert.match(html, /<details class="search-options landing-search-options">/);
  assert.match(html, /All six offices are searched by default/);
});

test('the landing hero ships in the HTML so LCP does not wait for the bundle', async () => {
  const [script, html] = await Promise.all([read('scripts/index.js'), read('index.html')]);
  const hero = html.match(/<div class="landing-wrap page-title-block" data-landing-hero>([\s\S]*?)<article class="static-fallback"/);
  assert.ok(hero, 'static landing hero is missing');
  assert.match(hero[1], /<h1>Check your Irish visa decision<\/h1>/);
  assert.match(hero[1], /id="landing-q"/);
  assert.match(hero[1], /class="home-office-strip" aria-label="Official files by office"/);
  for (const route of ['new-delhi', 'beijing', 'abu-dhabi', 'abuja', 'ankara', 'dublin']) {
    assert.match(hero[1], new RegExp(`href="/${route}-visa-decisions"`));
  }
  assert.equal((html.match(/id="landing-q"/g) || []).length, 1, 'landing search id must appear once');
  assert.match(script, /querySelector\('\.landing-wrap\[data-landing-hero\]'\)/);
  assert.match(script, /staticFallback\.remove\(\)/);
});

test('funnel events carry device and office dimensions', async () => {
  const script = await read('scripts/index.js');
  assert.match(script, /trackConversion\('homepage_view', 'landing'\)/);
  assert.match(script, /trackSearchStarted\('landing'\)/);
  assert.match(script, /trackConversion\('search_started', source, office\)/);
  assert.match(script, /session_id: pageSessionId/);
  assert.match(script, /window\.__IVT_TRACK__ = trackConversion/);
  assert.match(script, /device: \(document\.body/);
  assert.match(script, /payload\.office = selectedOffice/);
});

test('push permission outcomes are part of the activation vocabulary', async () => {
  const push = await read('scripts/index-push.js');
  assert.match(push, /push_permission_granted/);
  assert.match(push, /push_permission_denied/);
  assert.match(push, /push_subscribed/);
  assert.match(push, /push_subscription_failed/);
  assert.match(push, /window\.__IVT_TRACK__/);
});

test('result and saved-application alert CTAs use the direct handoff', async () => {
  const script = await read('scripts/index.js');
  assert.match(script, /window\.__IVT_TELEGRAM_POLL__ = pollTelegramLink/);
  assert.match(script, /openAlertForResult\(number, office, 'lookup_empty', btn\)/);
  assert.match(script, /openAlertForResult\(\s*telegram\.getAttribute\('data-watch-notify-telegram'\),/);
  assert.match(script, /alert_telegram_link_confirmed/);
  assert.match(script, /trackConversion\('alert_prompt_view', 'watch_notify', office\)/);
});

test('funnel instrumentation deduplicates searches and records card CTAs', async () => {
  const script = await read('scripts/index.js');
  assert.match(script, /function trackSearchStarted\(source, office\)/);
  assert.match(script, /function trackApplicationSearch\(term, source, office\)/);
  assert.match(script, /now - _lastApplicationSearchAt < 2000/);
  assert.match(script, /trackApplicationSearch\(homeSearchTerm, 'landing_'/);
  assert.match(script, /function scheduleNoResultTracking\(term, source, office\)/);
  assert.match(script, /trackAlertCtaView\(term, 'lookup_empty', homeSearchOffice\)/);
  assert.match(script, /trackAlertCtaView\(term, 'lookup_result', homeSearchOffice\)/);
  assert.match(script, /trackConversion\('watchlist_added', 'lookup_result', office\)/);
});

test('search guidance, result recovery and install prompts are present', async () => {
  const [script, html] = await Promise.all([read('scripts/index.js'), read('index.html')]);
  assert.match(script, /function searchFormatState/);
  assert.match(script, /data-home-search-format/);
  assert.match(script, /data-landing-search-format/);
  assert.match(html, /Example: <strong>48850812<\/strong> \(not a real applicant\)/);
  assert.match(script, /data-lookup-another/);
  assert.match(script, /Find my office/);
  assert.match(script, /Why a number may be missing/);
  assert.match(script, /function promptPWAInstall/);
  assert.match(script, /data-pwa-install/);
});
