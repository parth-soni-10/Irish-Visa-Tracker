/**
 * Post-deploy smoke check.
 *
 * Verifies the deployed origin serves the Functions API, manifest, service
 * worker and the legacy redirects - the things a stale or failed Pages upload
 * silently drops. Exits non-zero so a broken deploy fails its workflow.
 *
 *   node tools/qa/smoke-deploy.mjs
 *   SMOKE_BASE_URL=http://127.0.0.1:8788 node tools/qa/smoke-deploy.mjs
 *   SMOKE_CRON_SECRET=... node tools/qa/smoke-deploy.mjs
 */
import { beaconPolicy, cloudflareBeaconCount } from './beacon-check.mjs';

const BASE = String(process.env.SMOKE_BASE_URL || 'https://irishvisaupdatetracker.pages.dev').replace(/\/+$/, '');
const EXPECT_COMMIT = String(process.env.SMOKE_EXPECT_COMMIT || '').trim();
const CRON_SECRET = String(process.env.SMOKE_CRON_SECRET || '').trim();
let failures = 0;
let warnings = 0;
let requestNumber = 0;

// Must stay in step with the no-store blocks in _headers (asserted by
// tests/cache-policy.test.mjs) and NO_STORE in functions/_router.js.
const NO_STORE = 'no-store, no-cache, must-revalidate, max-age=0';
// The homepage keeps a browser revalidation rule and lets the edge reuse the
// HTML for a minute; /index.html redirects there with the same policy.
const SHARED_CACHE = 'no-cache, must-revalidate, max-age=0';
const SHARED_CDN = 'public, s-maxage=60, stale-while-revalidate=300';

async function get(path, options = {}) {
  // Each probe gets a unique query so an old edge cache entry cannot make a
  // removed route look present (or a new asset look stale).
  const url = new URL(BASE + path);
  url.searchParams.set('__smoke', String(++requestNumber) + '-' + Date.now().toString(36));
  const response = await fetch(url, { redirect: 'follow', ...options });
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* html or js */ }
  return {
    status: response.status,
    type: response.headers.get('content-type') || '',
    cacheControl: response.headers.get('cache-control') || '',
    cdnCacheControl: response.headers.get('cdn-cache-control') || '',
    cfCacheStatus: response.headers.get('cf-cache-status') || '',
    pragma: response.headers.get('pragma') || '',
    expires: response.headers.get('expires') || '',
    location: response.headers.get('location'),
    text,
    json
  };
}

/** The full _headers no-store policy, not just one directive: a deployment
 *  that keeps no-store but drops Pragma/Expires/CDN-Cache-Control, or that
 *  lets the immutable /scripts/* rule leak through, is still a caching bug. */
function noStoreProblems(response) {
  const problems = [];
  if (response.cacheControl !== NO_STORE) problems.push('Cache-Control=' + (response.cacheControl || 'missing'));
  if (response.pragma.toLowerCase() !== 'no-cache') problems.push('Pragma=' + (response.pragma || 'missing'));
  if (response.expires !== '0') problems.push('Expires=' + (response.expires || 'missing'));
  if (response.cdnCacheControl !== 'no-store') problems.push('CDN-Cache-Control=' + (response.cdnCacheControl || 'missing'));
  if (/immutable|public/i.test(response.cacheControl)) problems.push('public/immutable leaked');
  return problems;
}

function checkNoStore(label, response) {
  const problems = noStoreProblems(response);
  check(label + ' is never cached', problems.length === 0, problems.join(', ') || response.cacheControl);
}

/** The homepage contract: the browser revalidates before reuse, the edge may
 *  keep a one-minute copy. A no-store or immutable directive here is a bug. */
function checkSharedCache(label, response) {
  const problems = [];
  if (response.cacheControl !== SHARED_CACHE) problems.push('Cache-Control=' + (response.cacheControl || 'missing'));
  if (response.pragma.toLowerCase() !== 'no-cache') problems.push('Pragma=' + (response.pragma || 'missing'));
  if (response.expires !== '0') problems.push('Expires=' + (response.expires || 'missing'));
  if (response.cdnCacheControl !== SHARED_CDN) problems.push('CDN-Cache-Control=' + (response.cdnCacheControl || 'missing'));
  if (/immutable|no-store/i.test(response.cacheControl)) problems.push('no-store/immutable leaked');
  check(label + ' revalidates in the browser and may be edge-cached for 60s', problems.length === 0,
    problems.join(', ') || response.cdnCacheControl);
}

function check(name, ok, detail) {
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + (detail ? '  (' + detail + ')' : ''));
  if (!ok) failures += 1;
}

/**
 * A warning is a contract this upload does not control. It is printed and
 * counted, but never fails the deploy: a control-plane fault that only the
 * dashboard can clear must not redden every release.
 */
function warn(name, ok, detail) {
  console.log((ok ? 'PASS' : 'WARN') + '  ' + name + (detail ? '  (' + detail + ')' : ''));
  if (!ok) warnings += 1;
}

/** One reporting owner per page: a duplicate fails, a missing beacon warns. */
function checkBeacon(label, html, missingNote = '') {
  const policy = beaconPolicy(cloudflareBeaconCount(html));
  check(label + ' does not carry a duplicate Web Analytics beacon', !policy.fatal,
    policy.fatal ? policy.detail : 'at most one tag');
  warn(label + ' carries the Web Analytics beacon', policy.present,
    policy.present
      ? undefined
      : missingNote ? policy.detail.replace(/^MISSING; /, `MISSING (${missingNote}); `) : policy.detail);
}

console.log('Smoke-testing ' + BASE + '\n');

const home = await get('/');
check('homepage serves', home.status === 200 && /Irish Visa/i.test(home.text), 'HTTP ' + home.status);
check('homepage is HTML', home.type.includes('text/html'), home.type);
checkSharedCache('homepage', home);
// A static Pages asset reports HIT/MISS/EXPIRED; a Function response reports
// DYNAMIC/BYPASS. This is the post-deploy check that / is not paying the
// catch-all Function again after the _routes.json exclusion.
const homeCfStatus = home.cfCacheStatus.toUpperCase();
check('homepage is not a dynamic Function response',
  !homeCfStatus || (homeCfStatus !== 'DYNAMIC' && homeCfStatus !== 'BYPASS'),
  home.cfCacheStatus || 'cf-cache-status absent');

// Cloudflare Pages injects the Web Analytics beacon, so a missing one is a
// control-plane fault (the Pages project's Web Analytics toggle), not a bad
// upload. Warn instead of failing: the next deploy is what carries the fix,
// and `cloudflare-analytics --check` is the alarm that stays red until the
// switch is back on. A duplicate is different: Pages already injects one, so a
// second tag is a repository mistake that double-counts visitors and fails.
checkBeacon('homepage', home.text);

const comparisonRoute = await get('/comparison', { redirect: 'manual' });
check('comparison route redirects to method section', comparisonRoute.status === 301 && /\/about#method/.test(comparisonRoute.location), 'HTTP ' + comparisonRoute.status);

const vacRoute = await get('/vac-transit', { redirect: 'manual' });
check('vac-transit route redirects to help', vacRoute.status === 301 && /\/help#vac/.test(vacRoute.location), 'HTTP ' + vacRoute.status);

// The weekly coverage dashboard is no longer a page; only the redirect should
// remain, so a bookmark lands on the data status page instead of a 404.
const coverageRoute = await get('/search-coverage', { redirect: 'manual' });
check('retired coverage dashboard redirects to status',
  coverageRoute.status === 301 && /\/status$/.test(coverageRoute.location || ''),
  'HTTP ' + coverageRoute.status + ' -> ' + coverageRoute.location);

const visaEntry = await get('/visa');
check('static tracker entry serves',
  visaEntry.status === 200 && /application number/i.test(visaEntry.text),
  'HTTP ' + visaEntry.status + ', ' + visaEntry.text.length + ' bytes');
checkBeacon('static tracker entry', visaEntry.text, 'noindex duplicate, not the primary entry');

const communityRoute = await get('/community-timelines', { redirect: 'manual' });
check('retired community timelines redirects to wait times',
  communityRoute.status === 301 && /\/wait-times$/.test(communityRoute.location || ''),
  'HTTP ' + communityRoute.status + ' -> ' + communityRoute.location);

const feedbackRoute = await get('/feedback', { redirect: 'manual' });
check('retired feedback page redirects to the contact form',
  feedbackRoute.status === 301 && /\/contact#feedback$/.test(feedbackRoute.location || ''),
  'HTTP ' + feedbackRoute.status + ' -> ' + feedbackRoute.location);

const statusPage = await get('/status');
check('data status page serves', statusPage.status === 200 && /Data status/i.test(statusPage.text), 'HTTP ' + statusPage.status);

const authStatus = await get('/api/auth/me');
check('removed auth route is not served', authStatus.status === 404, 'HTTP ' + authStatus.status);

const workspace = await get('/workspace');
check('removed workspace route is not served', workspace.status === 404, 'HTTP ' + workspace.status);

const missing = await get('/__smoke_missing_page__');
check('unknown route returns the custom 404 body', missing.status === 404 && /Page not found/i.test(missing.text), 'HTTP ' + missing.status + ', ' + missing.text.length + ' bytes');
check('custom 404 does not redirect', !missing.location, missing.location || 'no Location');

const reserved404 = await get('/404.html');
check('reserved 404 path still returns the custom body', reserved404.status === 404 && /Page not found/i.test(reserved404.text), 'HTTP ' + reserved404.status + ', ' + reserved404.text.length + ' bytes');

// A new Pages deployment can be live at one edge and not yet at another, so a
// single read of the marker fails good deploys (the 2322601 run did exactly
// that). Poll the marker for a bounded window before calling it wrong.
let buildInfo = await get('/build-info.json');
if (EXPECT_COMMIT) {
  const deadline = Date.now() + 90_000;
  while ((!buildInfo.json || buildInfo.json.commit !== EXPECT_COMMIT) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 5000));
    buildInfo = await get('/build-info.json');
  }
}
check('build marker serves', buildInfo.status === 200 && buildInfo.json && typeof buildInfo.json.commit === 'string', 'HTTP ' + buildInfo.status);
if (EXPECT_COMMIT) {
  check('build marker matches this commit', buildInfo.json && buildInfo.json.commit === EXPECT_COMMIT, buildInfo.json && buildInfo.json.commit);
}

const manifest = await get('/manifest.json');
check('manifest serves', manifest.status === 200 && manifest.json && Array.isArray(manifest.json.icons) && manifest.json.icons.length > 0, 'HTTP ' + manifest.status);

const sw = await get('/sw.js');
check('service worker serves', sw.status === 200 && /addEventListener/.test(sw.text), 'HTTP ' + sw.status);
check('service worker is JavaScript', sw.type.includes('javascript'), sw.type);
check('service worker has no fetch cache', !/caches\.open|respondWith/.test(sw.text), 'no Cache Storage use');
checkNoStore('service worker', sw);

// /index.html is a 308 onto /, so the redirect itself must carry the policy:
// following it would only re-check the homepage and hide a missing block.
const indexRoute = await get('/index.html', { redirect: 'manual' });
const indexTarget = indexRoute.location ? new URL(indexRoute.location, BASE) : null;
check('index route redirects to the homepage', indexRoute.status === 308 && indexTarget && indexTarget.pathname === '/', 'HTTP ' + indexRoute.status + (indexRoute.location ? ' -> ' + indexTarget.pathname : ''));
checkSharedCache('index route', indexRoute);

const appScript = await get('/scripts/index-sw.js');
check('app script serves', appScript.status === 200, 'HTTP ' + appScript.status);
checkNoStore('app script', appScript);

// A Pages deploy can succeed while serving an older homepage bundle. Keep the
// funnel contract in the post-deploy check so a missing event is a failed
// release, not a week of zeroes discovered later.
const appBundle = await get('/scripts/index-bundle.js');
check('homepage bundle serves', appBundle.status === 200 && appBundle.type.includes('javascript'), 'HTTP ' + appBundle.status + ' ' + appBundle.type);
const requiredFunnelEvents = ['homepage_view', 'search_started', 'application_search', 'search_no_result', 'alert_cta_view', 'watchlist_added', 'alert_prompt_view', 'alert_telegram_link_confirmed'];
const missingFunnelEvents = requiredFunnelEvents.filter((event) => !appBundle.text.includes(event));
check('homepage bundle carries the funnel events', missingFunnelEvents.length === 0,
  missingFunnelEvents.length ? 'missing ' + missingFunnelEvents.join(', ') : requiredFunnelEvents.length + ' events');

const deferredBundle = await get('/scripts/index-deferred.js');
check('deferred bundle serves', deferredBundle.status === 200 && deferredBundle.type.includes('javascript'), 'HTTP ' + deferredBundle.status + ' ' + deferredBundle.type);

// The service worker stores nothing on purpose, so a repeat visit is fast only
// because versioned assets are immutable. Prove both halves of that contract:
// the shared content bundle is referenced, and its URL is cacheable for a year.
const aboutPage = await get('/about');
// Content pages use their own shell, so a snippet pasted into that template
// would duplicate the injected beacon here and nowhere else.
checkBeacon('content page', aboutPage.text);
const sharedBundle = (aboutPage.text.match(/(?:src|href)="(\/scripts\/site-bundle\.js\?v=[a-f0-9]+)"/) || [])[1];
check('content pages load the shared script bundle', Boolean(sharedBundle), sharedBundle || 'not referenced');
if (sharedBundle) {
  const asset = await get(sharedBundle);
  check('shared script bundle serves', asset.status === 200 && asset.type.includes('javascript'), 'HTTP ' + asset.status + ' ' + asset.type);
  check('versioned assets are immutable', /max-age=31536000/.test(asset.cacheControl) && /immutable/.test(asset.cacheControl), asset.cacheControl);
}

const icon = await get('/icon-192.png');
check('manifest icon serves', icon.status === 200 && icon.type.includes('image/png'), 'HTTP ' + icon.status + ' ' + icon.type);

// The month the APIs should answer for follows the deployed page. A pinned
// month starts failing the first post-deploy smoke check after a rollover.
const monthly = await get('/monthly-report');
const monthFromPage = (monthly.text.match(/id="report-month"[^>]*value="(\d{4}-\d{2})"/) || [])[1];
const MONTH = process.env.SMOKE_MONTH || monthFromPage || '2026-11';

const search = await get('/api/search');
check('search API serves', search.status === 200 && search.json && Array.isArray(search.json.modes), 'HTTP ' + search.status);
check('search API is never cached', /no-store/i.test(search.cacheControl), search.cacheControl);

const report = await get('/api/reports/monthly?month=' + encodeURIComponent(MONTH));
check('monthly report API serves', report.status === 200 && report.json && report.json.success === true, 'HTTP ' + report.status);

// The digest endpoints are cron-only. The preview must refuse a request
// without the secret and serve the message when the deploy workflow has it.
const previewPath = '/api/digest/preview?month=' + encodeURIComponent(MONTH);
const previewLocked = await get(previewPath);
check('digest preview API requires the cron secret', previewLocked.status === 401, 'HTTP ' + previewLocked.status);
if (CRON_SECRET) {
  const preview = await get(previewPath, { headers: { 'X-Cron-Secret': CRON_SECRET } });
  check('digest preview API serves', preview.status === 200 && preview.json && preview.json.success === true, 'HTTP ' + preview.status);
} else {
  console.log('SKIP  digest preview body (SMOKE_CRON_SECRET is not set)');
}

const data = await get('/data/data_manifest.json');
check('data manifest serves', data.status === 200 && data.json && Array.isArray(data.json.offices), 'HTTP ' + data.status);
check('data manifest revalidates in the browser and may be edge-cached for 60s',
  data.cacheControl === 'public, max-age=0, must-revalidate' &&
  data.cdnCacheControl === 'public, s-maxage=60, stale-while-revalidate=300' &&
  !data.pragma && !data.expires,
  data.cacheControl + ' / ' + data.cdnCacheControl + (data.pragma ? ' / Pragma=' + data.pragma : '') + (data.expires ? ' / Expires=' + data.expires : ''));

const openData = await get('/data');
check('open data landing page serves', openData.status === 200 && /Reuse and citation/i.test(openData.text) && !/"@type": "Dataset"/.test(openData.text), 'HTTP ' + openData.status);

// The study is the URL the citations point at. It used to 301 to /data#study,
// which put the redirect hop inside its field LCP.
const studyPage = await get('/data-study', { redirect: 'manual' });
check('data study serves at its own URL without a redirect',
  studyPage.status === 200 && /Irish visa approval rates by office/i.test(studyPage.text),
  'HTTP ' + studyPage.status + (studyPage.location ? ' -> ' + studyPage.location : ''));

check('monthly report serves static figures', monthly.status === 200 && /id="summary-cards"/.test(monthly.text) && !/Loading the official files/.test(monthly.text), 'HTTP ' + monthly.status);

const archive = await get('/monthly-report/2026-10');
check('monthly archive serves', archive.status === 200 && /Monthly report archive/i.test(archive.text), 'HTTP ' + archive.status);

console.log('\n' + (failures === 0 ? 'Post-deploy smoke check passed.' : failures + ' post-deploy check(s) failed.') +
  (warnings ? ' ' + warnings + ' warning(s).' : ''));
process.exitCode = failures === 0 ? 0 : 1;
