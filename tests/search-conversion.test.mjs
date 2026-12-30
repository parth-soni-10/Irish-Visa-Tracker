import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import { OFFICE_SLUGS } from '../shared/offices.js';

const ROOT = new URL('../', import.meta.url);
const read = (name) => readFile(new URL(name, ROOT), 'utf8');

test("the homepage answers the query in visible copy and keeps freshness current (+2 more)", async () => {
  await (async () => {
  const html = await read('index.html');
  assert.match(html, /What this page answers/);
  assert.match(html, /<strong>Is my number published\?<\/strong>/);
  assert.match(html, /data-freshness-line/);
  assert.match(html, /New Delhi publishes each Tuesday and Thursday/);
  assert.doesNotMatch(html, /Next expected New Delhi update/);
  assert.match(html, /Last checked/);
  // The checked-in copy carries no hardcoded date; the build injects the date
  // from data_manifest.json so a new data drop moves it without a code edit.
  const newestLine = (html.match(/<p[^>]*data-newest-publication-line[^>]*>([\s\S]*?)<\/p>/) || [])[1] || '';
  assert.match(newestLine, /Newest official publications?: /);
  assert.doesNotMatch(newestLine, /As of \d|\b\d{1,2} [A-Z][a-z]+ \d{4}\b|\b\d{1,3},\d{3}\b/);
  const built = await read('.pages-dist/index.html');
  const builtNewest = (built.match(/<p[^>]*data-newest-publication-line[^>]*>([\s\S]*?)<\/p>/) || [])[1] || '';
  assert.match(builtNewest, /Newest official publications?: /);
  assert.equal((builtNewest.match(/\b\d{1,2} [A-Z][a-z]+ \d{4}\b/g) || []).length, 1, builtNewest);
})();
  await (async () => {
  const [script, html] = await Promise.all([read('scripts/index.js'), read('index.html')]);
  const homeForm = script.slice(script.indexOf('home-lookup-form'), script.indexOf('home-search-options'));
  assert.ok(homeForm.length > 0);
  assert.doesNotMatch(homeForm, /id="home-office"/);
  const formStart = html.indexOf('id="home-check-form"');
  const landingForm = html.slice(formStart, html.indexOf('</form>', formStart));
  assert.ok(formStart > -1 && landingForm.length > 0, 'the home check form is missing');
  assert.match(landingForm, /action="\/check"/);
  assert.match(landingForm, /method="get"/);
  assert.doesNotMatch(landingForm, /id="landing-office"/);
  assert.doesNotMatch(html, /id="landing-office"/);
  assert.match(script, /<details class="search-options" id="home-search-options">/);
  assert.match(html, /All six offices are searched/);
})();
  await (async () => {
  const [script, html] = await Promise.all([read('scripts/index.js'), read('index.html')]);
  const hero = html.match(/<div class="landing-wrap page-title-block" data-landing-hero>([\s\S]*?)<article class="static-fallback"/);
  assert.ok(hero, 'static landing hero is missing');
  assert.match(hero[1], /<h1 data-home-headline>See if your Irish visa decision is published<\/h1>/);
  assert.match(hero[1], /Search published Irish visa decisions from all six offices, including Dublin and New Delhi/);
  assert.match(hero[1], /decision dates, employment permit queues and Stamp 1G processing dates/);
  assert.match(hero[1], /id="check-q"/);
  assert.match(hero[1], /class="home-office-strip" aria-label="Official files by office"/);
  const officeNames = {
    'new-delhi': 'New Delhi',
    beijing: 'Beijing',
    'abu-dhabi': 'Abu Dhabi',
    abuja: 'Abuja',
    ankara: 'Ankara',
    dublin: 'Dublin',
  };
  for (const route of OFFICE_SLUGS) {
    assert.match(hero[1], new RegExp(`href="/${route}-visa-decisions"`));
    assert.match(
      hero[1],
      new RegExp(`<a href="/${route}-visa-decisions">${officeNames[route]} visa decisions</a>`),
      `homepage office strip lacks plain anchor text for ${route}`,
    );
  }
  assert.equal((html.match(/id="check-q"/g) || []).length, 1, 'check field id must appear once');
  assert.match(hero[1], /href="\/check"/);
  assert.match(script, /querySelector\('\.landing-wrap\[data-landing-hero\]'\)/);
  assert.match(script, /staticFallback\.remove\(\)/);
})();
});

test("funnel events carry device and office dimensions (+2 more)", async () => {
  await (async () => {
  const script = await read('scripts/index.js');
  assert.match(script, /trackConversion\('homepage_view', 'landing'\)/);
  assert.match(script, /trackSearchStarted\('landing'\)/);
  assert.match(script, /trackConversion\('search_started', source, office\)/);
  assert.match(script, /session_id: pageSessionId/);
  assert.match(script, /window\.__IVT_TRACK__ = trackConversion/);
  assert.match(script, /device: \(document\.body/);
  assert.match(script, /payload\.office = selectedOffice/);
})();
  await (async () => {
  const script = await read('scripts/index.js');
  assert.match(script, /window\.__IVT_TELEGRAM_POLL__ = pollTelegramLink/);
  assert.match(script, /openAlertForResult\(number, office, 'lookup_empty', btn\)/);
  assert.match(script, /openAlertForResult\(\s*telegram\.getAttribute\('data-watch-notify-telegram'\),/);
  assert.match(script, /alert_telegram_link_confirmed/);
  assert.match(script, /trackConversion\('alert_prompt_view', 'watch_notify_' \+ abVariant\(\), office\)/);
})();
});

test("funnel instrumentation deduplicates searches and records card CTAs (+1 more)", async () => {
  await (async () => {
  const script = await read('scripts/index.js');
  assert.match(script, /function trackSearchStarted\(source, office\)/);
  assert.match(script, /function trackApplicationSearch\(term, source, office\)/);
  assert.match(script, /now - _lastApplicationSearchAt < 2000/);
  assert.match(script, /trackApplicationSearch\(term, 'landing_all'/);
  assert.match(script, /function scheduleNoResultTracking\(term, source, office\)/);
  assert.match(script, /trackAlertCtaView\(term, 'lookup_empty', homeSearchOffice\)/);
  assert.match(script, /trackAlertCtaView\(term, 'lookup_result', homeSearchOffice\)/);
  assert.match(script, /trackConversion\('watchlist_added', 'lookup_result', office\)/);
})();
  await (async () => {
  const [script, html] = await Promise.all([read('scripts/index.js'), read('index.html')]);
  assert.match(script, /function searchFormatState/);
  assert.match(script, /data-home-search-format/);
  assert.match(script, /getElementById\('home-check-form'\)/);
  assert.match(html, /Example: <strong>12345678<\/strong> \(example number, not a published application\)/);
  assert.match(script, /data-lookup-another/);
  assert.match(script, /Find my office/);
  assert.match(script, /Why a number may be missing/);
  assert.match(script, /function promptPWAInstall/);
  assert.match(script, /data-pwa-install/);
})();
});
