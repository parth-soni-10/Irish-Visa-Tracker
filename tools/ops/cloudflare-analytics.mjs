#!/usr/bin/env node
/**
 * Read Cloudflare Web Analytics (RUM) for the tracker's deployed origin.
 *
 * The GraphQL Analytics API accepts API tokens only, so this needs a token with
 * Account -> Account Analytics -> Read. A Wrangler OAuth login (what
 * `wrangler pages deploy` uses) is not accepted by that endpoint.
 *
 * The token is read from `.dev.vars` (gitignored and in `.assetsignore`) or
 * `CLOUDFLARE_API_TOKEN` in the environment. It is never logged, and no value
 * from the env file is printed.
 *
 *   node tools/ops/cloudflare-analytics.mjs --check
 *   node tools/ops/cloudflare-analytics.mjs --days=7
 *   node tools/ops/cloudflare-analytics.mjs --days=28 --json
 *   node tools/ops/cloudflare-analytics.mjs --days=7 --host=irishvisatracker.com
 *   node tools/ops/cloudflare-analytics.mjs --since=2026-11-29 --by=all --gate
 *   node tools/ops/cloudflare-analytics.mjs --days=28 --by=path,element,interaction
 *   node tools/ops/cloudflare-analytics.mjs --deploy-window --weekly=failed
 *
 * `--since` measures one deploy instead of a window that spans several, a
 * percentile over fewer than MIN_SESSIONS sessions is reported as insufficient
 * data, and `--gate` exits non-zero when a device or path breaks the Good band
 * at p75 or p95. With `--deploy-window`, `--gate` judges the live build's own
 * window instead of a trailing week that also contains the build before it: an
 * unreadable build marker is unknown and fails, a build younger than the RUM
 * lag is unmeasured and skipped, and the bands apply only to sessions the live
 * build served. `--write-field`
 * saves the whole report to perf/field-<until>.json and `--markdown` prints the
 * row shape perf/BASELINE.md uses.
 *
 * `--check` verifies the token, lists the accounts it can read and the Web
 * Analytics sites in them, then exits. It writes nothing.
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { beaconVerdict, fetchBeacon } from '../qa/beacon-check.mjs';
import { siteOrigin } from '../build/site-config.mjs';
import { writeJSONIfChanged } from '../build/write-json.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const API = 'https://api.cloudflare.com/client/v4';
const GRAPHQL = `${API}/graphql`;
const USAGE = [
  'Usage: node tools/ops/cloudflare-analytics.mjs [options]',
  '',
  '  --check                 verify the token, the Web Analytics sites and the live beacon',
  '  --days=7                rolling window length (default 7)',
  '  --since=YYYY-MM-DD      window start; use the deploy date being judged',
  '  --until=YYYY-MM-DD      window end, exclusive (default today)',
  '  --host=host             override the site host',
  '  --site-tag=tag          label the site tag in output',
  '  --by=path,element,interaction,cls,device   breakdown tables',
  '  --gate                  exit 1 when p75 or p95 is not Good per device/path',
  '  --deploy-window         window the live build owns; with --gate it is the gate',
  '  --weekly=passed|failed  the trailing-week gate outcome, to attribute a red run',
  '  --origin=https://...    live origin for --check and /build-info.json (default: the site origin)',
  '  --write-field           write perf/field-<until>.json',
  '  --markdown              print a perf/BASELINE.md table row per device',
  '  --json                  print the whole report as JSON',
].join('\n');

// A p75 over fewer than 50 sessions is set by one visitor, so it is not a
// measurement of the site. Report those rows as insufficient data instead of
// calling them good.
const MIN_SESSIONS = 50;
// Google's Core Web Vitals bands: [good, poor]. Anything above `poor` is Poor.
const THRESHOLDS = {
  lcp_ms: [2500, 4000],
  inp_ms: [200, 500],
  cls: [0.1, 0.25],
  fcp_ms: [1800, 3000],
  ttfb_ms: [800, 1800],
};
const GATED_METRICS = ['lcp_ms', 'inp_ms', 'cls'];
const GATED_PERCENTILES = ['p75', 'p95'];
// Web Analytics publishes final rows 2-3 days behind now, so a window that
// ends today is unmeasured. The weekly gate and the deploy window stop at the
// same lag.
export const RUM_LAG_DAYS = 2;

const utcDay = (value) => new Date(value).toISOString().slice(0, 10);

/**
 * The window the build now in production is responsible for. `builtAt` is the
 * `built_at` of the deployed /build-info.json, so the window starts at the
 * build that is actually live instead of the commit the workflow runs on.
 * Returns null when the marker has no usable build time.
 */
export function deployWindow({ builtAt, commit = '', today = new Date(), lagDays = RUM_LAG_DAYS } = {}) {
  if (!builtAt) return null;
  const built = new Date(builtAt);
  if (Number.isNaN(built.getTime())) return null;
  const since = utcDay(built);
  const horizon = new Date(today.getTime() - lagDays * 86400000).toISOString().slice(0, 10);
  // Never hand back an inverted window: a build younger than the lag has a
  // finished-data horizon before its own deploy date and nothing to judge yet.
  const until = horizon > since ? horizon : since;
  // The gate ends its window at today - lagDays, so the deploy day only has
  // final rows once the horizon is past it: the first judgeable day is
  // deploy + lagDays + 1, not deploy + lagDays.
  const readyOn = new Date(built.getTime() + (lagDays + 1) * 86400000).toISOString().slice(0, 10);
  return {
    since,
    until,
    readyOn,
    commit: String(commit || ''),
    // `since` is inclusive and `until` is where final data stops, so the window
    // is only judgeable once the horizon is past the deploy date.
    finalized: horizon > since,
  };
}

/**
 * Which build owns a red trailing-week gate. `measured` is false when no device
 * row in the deploy window reaches MIN_SESSIONS, so the build is neither blamed
 * nor cleared.
 */
export function deployAttribution({ weeklyFailed, deployFailures = [], measured = false, since = '', commit = '' } = {}) {
  const build = commit
    ? `the build deployed ${since} (${String(commit).slice(0, 7)})`
    : `the build deployed ${since}`;
  if (!weeklyFailed) {
    return {
      verdict: 'green',
      text: `The gated window passed, so no build is at fault; ${build} is reported above for the next comparison.`,
    };
  }
  if (!measured) {
    return {
      verdict: 'not measured',
      text: `The gated window is red, but ${build} has fewer than ${MIN_SESSIONS} sessions of final RUM data, so this build is neither named nor cleared.`,
    };
  }
  if (deployFailures.length) {
    return {
      verdict: 'current build',
      text: `The current build is responsible: ${deployFailures.length} gated row(s) fail inside its own window (${since} onward), not only in the trailing week.`,
    };
  }
  return {
    verdict: 'earlier build',
    text: `The current build is not responsible: every gated row in its own window (${since} onward) is Good, so the red trailing-week rows come from an earlier build or from sessions before ${since}.`,
  };
}

/**
 * The field gate judges the build that is live, not a trailing window that also
 * contains the build before it. A trailing week after a deploy mixes both, so a
 * red row can belong to code that no longer serves anyone; this window starts at
 * the deployed /build-info.json.
 *
 * Unknown fails: without the marker no build can be named, and an unjudged
 * build must not read as a pass. A build younger than the RUM lag, or with
 * fewer than MIN_SESSIONS sessions, is unmeasured rather than good or bad.
 */
export function deployGateOutcome({ available = true, finalized = true, measured = false, failures = 0, since = '', until = '', readyOn = '', commit = '' } = {}) {
  const build = commit ? `${since} (${String(commit).slice(0, 7)})` : since;
  if (!available) {
    return {
      status: 'unknown',
      exitCode: 1,
      text: 'Live-build gate: UNKNOWN — the deployed /build-info.json could not be read, so the build being judged cannot be named. An unknown build fails the gate; restore the marker or gate an explicit --since window.',
    };
  }
  if (!finalized) {
    return {
      status: 'unmeasured',
      exitCode: 0,
      text: `Live-build gate: UNMEASURED — the live build (${build}) has no final RUM rows yet, because Web Analytics publishes final data 2-3 days behind. The first window that can judge it starts ${readyOn || 'later'}; re-run on or after that date.`,
    };
  }
  if (!measured) {
    return {
      status: 'unmeasured',
      exitCode: 0,
      text: `Live-build gate: UNMEASURED — no device row in ${since}${until ? ` to ${until}` : ''} reaches ${MIN_SESSIONS} sessions, so the live build (${build}) is not judged either way.`,
    };
  }
  if (failures > 0) {
    return {
      status: 'fail',
      exitCode: 1,
      text: `Live-build gate: FAIL — ${failures} device/path metric-percentile pair(s) outside the Good band inside the live build's own window (${since} onward).`,
    };
  }
  return {
    status: 'pass',
    exitCode: 0,
    text: `Live-build gate: PASS — every device and path with at least ${MIN_SESSIONS} sessions is Good at p75 and p95 inside the live build's own window (${since} onward).`,
  };
}

/** good | needs-improvement | poor | insufficient | unknown. */
export function metricStatus(metric, value, samples) {
  if (typeof samples === 'number' && samples < MIN_SESSIONS) return 'insufficient';
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'unknown';
  const band = THRESHOLDS[metric];
  if (!band) return 'unknown';
  if (value <= band[0]) return 'good';
  if (value > band[1]) return 'poor';
  return 'needs-improvement';
}

/** Field name for one gated percentile. p75 keeps the original flat key. */
function metricKey(metric, percentile) {
  if (percentile === 'p75') return metric;
  if (metric === 'cls') return `cls_${percentile}`;
  return `${metric.replace(/_ms$/, '')}_${percentile}_ms`;
}

/** Status of one metric at one percentile, with the same sample floor. */
export function metricStatusFor(row, metric, percentile = 'p75') {
  return metricStatus(metric, row[metricKey(metric, percentile)], row.samples);
}

function needsWork(status) {
  return status === 'needs-improvement' || status === 'poor' || status === 'unknown';
}

/**
 * Gate every device aggregate and every path x device row at p75 and p95.
 * Unknown is a failure: a missing tail quantile cannot be called Good.
 *
 * The one exception is INP on a path with no recorded interaction. INP is
 * defined by an interaction; a content page that nobody clicked has no INP
 * observation, so gating it as "unknown" fails a page that could not be slow.
 * `interactionPaths` carries the `path|device` pairs that did record one, and
 * is only supplied when the interaction query succeeded. When it is absent the
 * strict unknown-fails rule applies.
 */
export function gateFailures(deviceRows = [], pathRows = [], { requirePaths = false, interactionPaths = null } = {}) {
  const failures = [];
  const inspect = (row, scope, percentile) => {
    if (!row || row.samples < MIN_SESSIONS) return;
    for (const metric of GATED_METRICS) {
      if (scope === 'path' && metric === 'inp_ms' && interactionPaths &&
          !interactionPaths.has(`${row.path}|${row.device}`)) {
        continue;
      }
      const status = metricStatusFor(row, metric, percentile);
      if (!needsWork(status)) continue;
      failures.push({
        scope,
        ...(scope === 'path' ? { path: row.path, device: row.device } : { device: row.device }),
        metric,
        percentile,
        status,
        value: row[metricKey(metric, percentile)],
        samples: row.samples,
      });
    }
  };
  for (const row of deviceRows) for (const percentile of GATED_PERCENTILES) inspect(row, 'device', percentile);
  for (const row of pathRows) for (const percentile of GATED_PERCENTILES) inspect(row, 'path', percentile);
  if (requirePaths && !pathRows.some((row) => row && row.samples >= MIN_SESSIONS)) {
    failures.push({
      scope: 'path',
      path: '(no path with enough sessions)',
      device: 'all',
      metric: '*',
      percentile: 'p95',
      status: 'unknown',
      value: null,
      samples: 0,
    });
  }
  return failures;
}

/** Local secret files, in precedence order; `.dev.vars` wins over `.env`. */
export function readLocalEnv() {
  const values = {};
  for (const name of ['.dev.vars', '.env']) {
    const file = path.join(ROOT, name);
    if (!fs.existsSync(file)) continue;
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
      if (!match || values[match[1]]) continue;
      let value = match[2].trim();
      if (value.length > 1 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) {
        value = value.slice(1, -1);
      }
      values[match[1]] = value;
    }
  }
  return values;
}

function readArgument(args, name, fallback) {
  const prefix = `--${name}=`;
  const found = args.find((arg) => arg.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
}

async function request(url, token, init = {}) {
  const response = await fetch(url, {
    ...init,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers || {}),
    },
    signal: AbortSignal.timeout(20000),
  });
  const text = await response.text();
  let body = null;
  try { body = JSON.parse(text); } catch { body = null; }
  if (!response.ok || (body && body.success === false)) {
    const detail = body && Array.isArray(body.errors) && body.errors.length
      ? body.errors.map((error) => `${error.code ? `${error.code} ` : ''}${error.message || 'unknown error'}`).join('; ')
      : `HTTP ${response.status}`;
    throw new Error(detail.slice(0, 400));
  }
  return body;
}

async function graphql(token, query, variables) {
  const body = await request(GRAPHQL, token, { method: 'POST', body: JSON.stringify({ query, variables }) });
  if (body && Array.isArray(body.errors) && body.errors.length) {
    throw new Error(body.errors.map((error) => error.message || 'GraphQL error').join('; ').slice(0, 400));
  }
  return body;
}

async function listAccounts(token) {
  const body = await request(`${API}/accounts`, token);
  return (body && body.result) || [];
}

async function listRumSites(token, accountId) {
  // No local catch: --check must fail when the token cannot read the Web
  // Analytics surface, instead of printing "0 site(s)" and passing.
  const body = await request(`${API}/accounts/${accountId}/rum/site_info/list?per_page=50`, token);
  return (body && body.result) || [];
}

function hostOfSite(site) {
  const rule = site && Array.isArray(site.rules) ? site.rules.find((entry) => entry && entry.host) : null;
  const value = String((site && site.host) || (rule && rule.host) || '');
  // The list endpoint reports the host as an anchored regex, e.g.
  // "(irishvisaupdatetracker.pages.dev)$".
  return value.replace(/^\(/, '').replace(/\)?\$$/, '').replace(/^\^/, '');
}

const PROBE_QUERY = `query Probe($account: String!, $since: Time!, $until: Time!) {
  viewer {
    accounts(filter: { accountTag: $account }) {
      rumPageloadEventsAdaptiveGroups(limit: 1, filter: { datetime_geq: $since, datetime_lt: $until }) { count }
    }
  }
}`;

function groupsOf(body) {
  const accounts = body && body.data && body.data.viewer ? body.data.viewer.accounts : null;
  const account = Array.isArray(accounts) ? accounts[0] : null;
  return (account && account.rumPageloadEventsAdaptiveGroups) || [];
}

async function probeBeacon(origin, registered = null) {
  try {
    return beaconVerdict({ present: await fetchBeacon(origin), registered });
  } catch (error) {
    return beaconVerdict({ error: (error && error.message) || String(error) });
  }
}

async function runCheck(token, envAccountId, origin = siteOrigin()) {
  const verify = await request(`${API}/user/tokens/verify`, token);
  const status = verify && verify.result ? verify.result.status : 'unknown';
  console.log(`Token: ${status === 'active' ? 'active' : status}`);
  if (status !== 'active') {
    console.error('The token is not active. Create a new one; Cloudflare does not re-show a token value.');
    return false;
  }

  // An account-scoped token cannot list accounts, so the configured id is used
  // directly; listing accounts is only the discovery fallback.
  const accounts = envAccountId ? [{ id: envAccountId, name: 'configured' }] : await listAccounts(token);
  if (!accounts.length) {
    console.error('Set CLOUDFLARE_ACCOUNT_ID: an account-scoped token cannot list accounts.');
    return false;
  }

  const untilDate = new Date().toISOString().slice(0, 10);
  const sinceDate = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const originHost = (() => {
    try { return new URL(origin).host; } catch { return ''; }
  })();
  // null = no site list was readable, so the cause cannot be blamed on the rule.
  let registered = null;
  let ok = true;
  for (const account of accounts) {
    console.log(`Account: ${account.name || 'unnamed'} ${account.id}`);
    console.log('  Permitted: Account Analytics: Read (RUM datasets) + Account Settings: Read (Web Analytics site API)');

    // Web Analytics site management endpoint: proves the Web Analytics surface,
    // not just the GraphQL RUM dataset.
    try {
      const sites = await listRumSites(token, account.id);
      if (originHost) registered = sites.some((site) => hostOfSite(site) === originHost);
      console.log(`  Web Analytics sites: ${sites.length} site(s)`);
      for (const site of sites) {
        // auto_install is printed for diagnostics only. It is off on every Page
        // site in this account, including the ones that do serve the beacon, so
        // it is not the switch that decides Pages injection.
        console.log(`    host=${hostOfSite(site) || 'unknown'} site_tag=${site.site_tag || 'unknown'} auto_install=${site && site.auto_install === true ? 'on' : 'off'}`);
      }
      if (!sites.length) {
        console.log('    No Web Analytics site is registered (dashboard -> Web Analytics -> Add a site).');
      }
    } catch (error) {
      console.error(`  Web Analytics sites: FAILED (${error.message})`);
      ok = false;
    }

    try {
      const body = await graphql(token, PROBE_QUERY, {
        account: account.id,
        since: `${sinceDate}T00:00:00Z`,
        until: `${untilDate}T00:00:00Z`,
      });
      console.log(`  RUM query: OK (${groupsOf(body).length} daily group(s) in the last day)`);
    } catch (error) {
      console.error(`  RUM query: FAILED (${error.message})`);
      ok = false;
    }
  }

  // The live page, not the site list, is what proves injection is working.
  const verdict = await probeBeacon(origin, registered);
  console.log(`\n${verdict.text}`);
  if (!verdict.ok) ok = false;
  return ok;
}

function printTable(title, headers, rows) {
  console.log(`\n${title}`);
  console.log('-'.repeat(title.length));
  if (!rows.length) {
    console.log('No rows.');
    return;
  }
  const widths = headers.map((header, index) => Math.max(header.length, ...rows.map((row) => String(row[index]).length)));
  const line = (cells) => cells.map((cell, index) => String(cell).padStart(widths[index])).join('  ');
  console.log(line(headers));
  for (const row of rows) console.log(line(row));
}

const PAGE_QUERY = `query Pageviews($account: String!, $host: String!, $since: Time!, $until: Time!) {
  viewer {
    accounts(filter: { accountTag: $account }) {
      rumPageloadEventsAdaptiveGroups(
        limit: 100
        filter: { datetime_geq: $since, datetime_lt: $until, requestHost: $host }
        orderBy: [date_ASC]
      ) {
        count
        sum { visits }
        dimensions { date }
      }
    }
  }
}`;

const TOP_PAGES_QUERY = `query TopPages($account: String!, $host: String!, $since: Time!, $until: Time!) {
  viewer {
    accounts(filter: { accountTag: $account }) {
      rumPageloadEventsAdaptiveGroups(
        limit: 15
        filter: { datetime_geq: $since, datetime_lt: $until, requestHost: $host }
        orderBy: [count_DESC]
      ) {
        count
        sum { visits }
        dimensions { requestPath }
      }
    }
  }
}`;

const COUNTRY_QUERY = `query Countries($account: String!, $host: String!, $since: Time!, $until: Time!) {
  viewer {
    accounts(filter: { accountTag: $account }) {
      rumPageloadEventsAdaptiveGroups(
        limit: 10
        filter: { datetime_geq: $since, datetime_lt: $until, requestHost: $host }
        orderBy: [count_DESC]
      ) {
        count
        sum { visits }
        dimensions { countryName }
      }
    }
  }
}`;

// Homepage pageviews mostly track direct and repeat visits, so growth is read
// from human pageviews on every other path. `bot: 0` is the only server-side
// filter the RUM dataset offers; Web Analytics cannot exclude an IP address.
const PATH_MIX_QUERY = `query PathMix($account: String!, $host: String!, $since: Time!, $until: Time!) {
  viewer {
    accounts(filter: { accountTag: $account }) {
      rumPageloadEventsAdaptiveGroups(
        limit: 1000
        filter: { datetime_geq: $since, datetime_lt: $until, requestHost: $host, bot: 0 }
        orderBy: [count_DESC]
      ) {
        count
        dimensions { requestPath }
      }
    }
  }
}`;

const WEB_VITALS_QUERY = `query WebVitals($account: String!, $host: String!, $since: Time!, $until: Time!) {
  viewer {
    accounts(filter: { accountTag: $account }) {
      rumWebVitalsEventsAdaptiveGroups(
        limit: 10
        filter: { datetime_geq: $since, datetime_lt: $until, requestHost: $host, bot: 0 }
        orderBy: [count_DESC]
      ) {
        count
        dimensions { deviceType }
        quantiles {
          largestContentfulPaintP75
          largestContentfulPaintP95
          largestContentfulPaintP99
          interactionToNextPaintP75
          interactionToNextPaintP95
          interactionToNextPaintP99
          cumulativeLayoutShiftP75
          cumulativeLayoutShiftP95
          cumulativeLayoutShiftP99
          firstContentfulPaintP75
          firstContentfulPaintP95
          firstContentfulPaintP99
          timeToFirstByteP75
          timeToFirstByteP95
          timeToFirstByteP99
        }
      }
    }
  }
}`;

// Breakdown queries are optional. A dataset that does not expose one of these
// dimensions fails only its own table; the device report above must stay usable.
const PATH_VITALS_QUERY = `query PathVitals($account: String!, $host: String!, $since: Time!, $until: Time!) {
  viewer {
    accounts(filter: { accountTag: $account }) {
      rumWebVitalsEventsAdaptiveGroups(
        limit: 200
        filter: { datetime_geq: $since, datetime_lt: $until, requestHost: $host, bot: 0 }
        orderBy: [count_DESC]
      ) {
        count
        dimensions { requestPath deviceType }
        quantiles {
          largestContentfulPaintP75
          largestContentfulPaintP95
          largestContentfulPaintP99
          interactionToNextPaintP75
          interactionToNextPaintP95
          interactionToNextPaintP99
          cumulativeLayoutShiftP75
          cumulativeLayoutShiftP95
          cumulativeLayoutShiftP99
        }
      }
    }
  }
}`;

const LCP_ELEMENT_QUERY = `query LcpElements($account: String!, $host: String!, $since: Time!, $until: Time!) {
  viewer {
    accounts(filter: { accountTag: $account }) {
      rumWebVitalsEventsAdaptiveGroups(
        limit: 100
        filter: { datetime_geq: $since, datetime_lt: $until, requestHost: $host, bot: 0 }
        orderBy: [count_DESC]
      ) {
        count
        dimensions { largestContentfulPaintElement deviceType }
        quantiles {
          largestContentfulPaintP75
          largestContentfulPaintP95
          largestContentfulPaintP99
        }
      }
    }
  }
}`;

// CLS has its own culprit element dimension. Without it a field CLS tail says a
// page moved but not what moved, which is the difference between a fix and a
// guess.
const CLS_ELEMENT_QUERY = `query ClsElements($account: String!, $host: String!, $since: Time!, $until: Time!) {
  viewer {
    accounts(filter: { accountTag: $account }) {
      rumWebVitalsEventsAdaptiveGroups(
        limit: 100
        filter: { datetime_geq: $since, datetime_lt: $until, requestHost: $host, bot: 0 }
        orderBy: [count_DESC]
      ) {
        count
        dimensions { cumulativeLayoutShiftElement deviceType }
        quantiles {
          cumulativeLayoutShiftP75
          cumulativeLayoutShiftP95
          cumulativeLayoutShiftP99
        }
      }
    }
  }
}`;

/** Rows for the CLS culprit table, from the same groups shape as the others. */
export function clsElementRows(groups = []) {
  return (Array.isArray(groups) ? groups : []).map((group) => {
    const quantiles = group.quantiles || {};
    return {
      element: group.dimensions ? group.dimensions.cumulativeLayoutShiftElement || 'unknown' : 'unknown',
      device: group.dimensions ? group.dimensions.deviceType || 'unknown' : 'unknown',
      samples: group.count || 0,
      cls: clsOf(quantiles.cumulativeLayoutShiftP75),
      cls_p95: clsOf(quantiles.cumulativeLayoutShiftP95),
      cls_p99: clsOf(quantiles.cumulativeLayoutShiftP99),
    };
  });
}

const INP_INTERACTION_QUERY = `query InpInteractions($account: String!, $host: String!, $since: Time!, $until: Time!) {
  viewer {
    accounts(filter: { accountTag: $account }) {
      rumWebVitalsEventsAdaptiveGroups(
        limit: 200
        filter: { datetime_geq: $since, datetime_lt: $until, requestHost: $host, bot: 0 }
        orderBy: [count_DESC]
      ) {
        count
        dimensions { interactionToNextPaintName deviceType requestPath }
        quantiles {
          interactionToNextPaintP75
          interactionToNextPaintP95
          interactionToNextPaintP99
        }
      }
    }
  }
}`;

/** Web vitals P75 values arrive in microseconds; -1 means "no sample". */
function microToMs(value) {
  return typeof value === 'number' && value > 0 ? Math.round(value / 100) / 10 : null;
}

function clsOf(value) {
  return typeof value === 'number' && value >= 0 ? Math.round(value * 1000) / 1000 : null;
}

/** All percentile fields for one quantiles object; missing ones become null. */
function vitalsFields(quantiles = {}) {
  const q = quantiles || {};
  return {
    lcp_ms: microToMs(q.largestContentfulPaintP75),
    lcp_p95_ms: microToMs(q.largestContentfulPaintP95),
    lcp_p99_ms: microToMs(q.largestContentfulPaintP99),
    inp_ms: microToMs(q.interactionToNextPaintP75),
    inp_p95_ms: microToMs(q.interactionToNextPaintP95),
    inp_p99_ms: microToMs(q.interactionToNextPaintP99),
    cls: clsOf(q.cumulativeLayoutShiftP75),
    cls_p95: clsOf(q.cumulativeLayoutShiftP95),
    cls_p99: clsOf(q.cumulativeLayoutShiftP99),
    fcp_ms: microToMs(q.firstContentfulPaintP75),
    fcp_p95_ms: microToMs(q.firstContentfulPaintP95),
    fcp_p99_ms: microToMs(q.firstContentfulPaintP99),
    ttfb_ms: microToMs(q.timeToFirstByteP75),
    ttfb_p95_ms: microToMs(q.timeToFirstByteP95),
    ttfb_p99_ms: microToMs(q.timeToFirstByteP99),
  };
}

function statusMap(row, percentile) {
  return Object.fromEntries(GATED_METRICS.map((metric) =>
    [metric, metricStatusFor(row, metric, percentile)]));
}

function webVitalsOf(body) {
  const accounts = body && body.data && body.data.viewer ? body.data.viewer.accounts : null;
  const account = Array.isArray(accounts) ? accounts[0] : null;
  return (account && account.rumWebVitalsEventsAdaptiveGroups) || [];
}

/**
 * Build the RUM report without printing it, so the weekly coverage snapshot can
 * reuse the same queries. The account is resolved from the token when only the
 * token is configured.
 */
export async function buildReport(token, accountId, host, days, options = {}) {
  let account = accountId;
  if (!account) {
    const accounts = await listAccounts(token);
    if (accounts.length !== 1) {
      throw new Error(`CLOUDFLARE_ACCOUNT_ID is required: the token can read ${accounts.length} account(s).`);
    }
    account = accounts[0].id;
  }
  // A 28-day window can span several deploys. `--since=<deploy date>` measures
  // the build being judged instead of a mixture of old and new code.
  //
  // The default end is today at midnight, which is right for a rolling window
  // of completed days but makes `--since=<today>` an empty interval: a deploy
  // judged on its own day used to report "no rows". With an explicit --since
  // and no --until, end the window at the current instant instead.
  const now = new Date();
  const until = options.until || (options.since ? now.toISOString() : now.toISOString().slice(0, 10));
  const since = options.since || new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
  const untilDay = until.slice(0, 10);
  const windowDays = Math.max(1, Math.round(
    (Date.parse(`${untilDay}T00:00:00Z`) - Date.parse(`${since}T00:00:00Z`)) / 86400000));
  const variables = {
    account,
    host,
    since: `${since}T00:00:00Z`,
    until: until.includes('T') ? until : `${until}T00:00:00Z`,
  };
  const by = String(options.by || 'device').split(',').map((value) => value.trim()).filter(Boolean);
  const wants = (kind) => by.includes(kind) || by.includes('all');
  const wantsPath = wants('path') || Boolean(options.gate);
  // A gated run needs the interaction breakdown even when the report did not
  // ask for it, because a path with no interaction has no INP to gate.
  const wantsInteraction = wants('interaction') || Boolean(options.gate);

  const [dailyBody, pagesBody, countryBody, vitalsBody, mixBody] = await Promise.all([
    graphql(token, PAGE_QUERY, variables),
    graphql(token, TOP_PAGES_QUERY, variables),
    graphql(token, COUNTRY_QUERY, variables),
    // Vitals are only recorded for browsers that report them; a missing or
    // empty dataset must not fail the traffic report.
    graphql(token, WEB_VITALS_QUERY, variables).catch(() => null),
    graphql(token, PATH_MIX_QUERY, variables).catch(() => null),
  ]);

  // Element-level detail is what makes the numbers actionable: it names the
  // LCP element and the interaction behind a slow INP. Each query is optional,
  // so an account whose dataset lacks a dimension still gets the device report.
  const breakdowns = { path: null, element: null, interaction: null, cls: null };
  if (wantsPath) {
    const body = await graphql(token, PATH_VITALS_QUERY, variables).catch(() => null);
    breakdowns.path = body ? webVitalsOf(body).map((group) => {
      const quantiles = group.quantiles || {};
      const row = {
        path: group.dimensions ? group.dimensions.requestPath || '/' : '/',
        device: group.dimensions ? group.dimensions.deviceType || 'unknown' : 'unknown',
        samples: group.count || 0,
        ...vitalsFields(quantiles),
      };
      row.status = statusMap(row, 'p75');
      row.status_p95 = statusMap(row, 'p95');
      return row;
    }) : null;
  }
  if (wants('element')) {
    const body = await graphql(token, LCP_ELEMENT_QUERY, variables).catch(() => null);
    breakdowns.element = body ? webVitalsOf(body).map((group) => ({
      element: group.dimensions ? group.dimensions.largestContentfulPaintElement || 'unknown' : 'unknown',
      device: group.dimensions ? group.dimensions.deviceType || 'unknown' : 'unknown',
      samples: group.count || 0,
      lcp_ms: microToMs((group.quantiles || {}).largestContentfulPaintP75),
      lcp_p95_ms: microToMs((group.quantiles || {}).largestContentfulPaintP95),
      lcp_p99_ms: microToMs((group.quantiles || {}).largestContentfulPaintP99),
    })) : null;
  }
  if (wants('cls')) {
    const body = await graphql(token, CLS_ELEMENT_QUERY, variables).catch(() => null);
    breakdowns.cls = body ? clsElementRows(webVitalsOf(body)) : null;
  }
  if (wantsInteraction) {
    const body = await graphql(token, INP_INTERACTION_QUERY, variables).catch(() => null);
    breakdowns.interaction = body ? webVitalsOf(body).map((group) => ({
      path: group.dimensions ? group.dimensions.requestPath || '/' : '/',
      interaction: group.dimensions ? group.dimensions.interactionToNextPaintName || 'unknown' : 'unknown',
      device: group.dimensions ? group.dimensions.deviceType || 'unknown' : 'unknown',
      samples: group.count || 0,
      inp_ms: microToMs((group.quantiles || {}).interactionToNextPaintP75),
      inp_p95_ms: microToMs((group.quantiles || {}).interactionToNextPaintP95),
      inp_p99_ms: microToMs((group.quantiles || {}).interactionToNextPaintP99),
    })) : null;
  }

  const daily = groupsOf(dailyBody).map((group) => ({
    date: group.dimensions ? group.dimensions.date : '',
    pageviews: group.count || 0,
    visits: group.sum ? group.sum.visits || 0 : 0,
  }));
  const topPages = groupsOf(pagesBody).map((group) => ({
    path: group.dimensions ? group.dimensions.requestPath || '/' : '/',
    pageviews: group.count || 0,
    visits: group.sum ? group.sum.visits || 0 : 0,
  }));
  const countries = groupsOf(countryBody).map((group) => ({
    country: group.dimensions ? group.dimensions.countryName || 'unknown' : 'unknown',
    pageviews: group.count || 0,
  }));
  const pathMix = groupsOf(mixBody).map((group) => ({
    path: group.dimensions ? group.dimensions.requestPath || '/' : '/',
    pageviews: group.count || 0,
  }));
  const humanPageviews = pathMix.reduce((sum, row) => sum + row.pageviews, 0);
  const homepagePageviews = pathMix
    .filter((row) => row.path === '/')
    .reduce((sum, row) => sum + row.pageviews, 0);
  const totalPageviews = daily.reduce((sum, row) => sum + row.pageviews, 0);
  const traffic = mixBody ? {
    humanPageviews,
    botPageviews: Math.max(0, totalPageviews - humanPageviews),
    homepagePageviews,
    subpagePageviews: Math.max(0, humanPageviews - homepagePageviews),
  } : null;

  const webVitals = webVitalsOf(vitalsBody).map((group) => {
    const quantiles = group.quantiles || {};
    const samples = group.count || 0;
    const row = {
      device: group.dimensions ? group.dimensions.deviceType || 'unknown' : 'unknown',
      samples,
      ...vitalsFields(quantiles),
    };
    row.status = statusMap(row, 'p75');
    row.status_p95 = statusMap(row, 'p95');
    return row;
  });

  const interactionPaths = breakdowns.interaction
    ? new Set(breakdowns.interaction.map((row) => `${row.path}|${row.device}`))
    : null;
  const failures = gateFailures(webVitals, breakdowns.path || [], {
    requirePaths: Boolean(options.gate),
    interactionPaths,
  });
  const pathsChecked = new Set((breakdowns.path || [])
    .filter((row) => row.samples >= MIN_SESSIONS)
    .map((row) => row.path)).size;

  return {
    host,
    account_id: account,
    window: { since, until, days: windowDays },
    totals: {
      pageviews: totalPageviews,
      visits: daily.reduce((sum, row) => sum + row.visits, 0),
    },
    traffic,
    daily,
    topPages,
    countries,
    webVitals,
    breakdowns,
    gate: {
      ok: failures.length === 0,
      min_sessions: MIN_SESSIONS,
      metrics: GATED_METRICS,
      percentiles: GATED_PERCENTILES,
      paths_checked: pathsChecked,
      thresholds: Object.fromEntries(GATED_METRICS.map((metric) => [metric, THRESHOLDS[metric]])),
      failures,
    },
  };
}

// The snapshot name is a file name, so it must be portable: a colon is
// illegal on Windows and actions/upload-artifact rejects a path that contains
// one, which reddened a run whose gate had passed. A --since-only window ends
// at an ISO timestamp, so the name uses dashes and the report keeps the exact
// window in its body.
export function fieldSnapshotName(until, label = '') {
  return `field${label ? `-${label}` : ''}-${String(until || 'window').replace(/:/g, '-')}.json`;
}

function writeFieldSnapshot(report, label = '') {
  const directory = path.join(ROOT, 'perf');
  fs.mkdirSync(directory, { recursive: true });
  const file = path.join(directory, fieldSnapshotName(report.window.until, label));
  writeJSONIfChanged(file, report);
  return file;
}

/** The row shape perf/BASELINE.md already uses, one row per device. */
function markdownRows(report) {
  const stamp = `${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`;
  const commit = (process.env.GITHUB_SHA || '').slice(0, 7) || '-';
  const value = (row, metric, unit = '') => (row[metric] == null ? '-' : `${row[metric]}${unit}`);
  return report.webVitals.map((row) =>
    `| ${stamp} | field-${String(row.device).toLowerCase()} | ${commit} | - | - | - | - | - | ` +
    `${value(row, 'lcp_ms', ' ms')} | ${value(row, 'lcp_p95_ms', ' ms')} | ` +
    `${value(row, 'cls')} | ${value(row, 'cls_p95')} | ` +
    `${value(row, 'inp_ms', ' ms')} | ${value(row, 'inp_p95_ms', ' ms')} |`);
}

function printGateFailures(failures) {
  for (const failure of failures) {
    const where = failure.scope === 'path' ? `${failure.path} (${failure.device})` : failure.device;
    console.log(`  ${where} ${failure.metric} ${failure.percentile} = ${failure.value} (${failure.status}, n=${failure.samples})`);
  }
}

function verdictOf(row) {
  if (row.samples < MIN_SESSIONS) return `insufficient data (n<${MIN_SESSIONS})`;
  const statuses = [...GATED_METRICS.map((metric) => row.status[metric]),
    ...GATED_METRICS.map((metric) => (row.status_p95 ? row.status_p95[metric] : 'unknown'))];
  if (statuses.includes('poor')) return 'poor';
  if (statuses.includes('needs-improvement')) return 'needs improvement';
  if (statuses.includes('unknown')) return 'unknown';
  return 'good';
}

/**
 * The window the live build owns: with --gate it is the field gate, without it
 * a report for the deploy that is live. A build younger than the RUM lag has no
 * final rows, so it is unmeasured rather than judged, and an unreadable build
 * marker fails a gated run instead of reading as a pass.
 */
async function runDeployWindow(token, accountId, host, args, options) {
  const gated = Boolean(options.gate);
  const origin = readArgument(args, 'origin', '') || `https://${host}`;
  const unavailable = (detail) => {
    console.log(`Deploy window: unavailable — ${detail}`);
    if (!gated) {
      console.log('Without a deploy date no build is named or cleared.');
      return;
    }
    const outcome = deployGateOutcome({ available: false });
    console.log(`\n${outcome.text}`);
    process.exitCode = outcome.exitCode;
  };
  let marker = null;
  try {
    const response = await fetch(`${origin}/build-info.json`, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    marker = await response.json();
  } catch (error) {
    unavailable(`could not read ${origin}/build-info.json (${(error && error.message) || error}).`);
    return;
  }
  const window = deployWindow({ builtAt: marker && marker.built_at, commit: marker && marker.commit });
  if (!window) {
    unavailable(`${origin}/build-info.json has no usable built_at.`);
    return;
  }
  const weeklyFailed = readArgument(args, 'weekly', '') === 'failed';
  console.log(`Deployed build: ${window.commit ? window.commit.slice(0, 7) : '(commit unknown)'} built ${marker.built_at}`);
  if (!window.finalized) {
    console.log(`Deploy window: not final yet — the build was deployed ${window.since} and Web Analytics final data runs 2-3 days behind.`);
    console.log(`The earliest window that can judge this build starts ${window.readyOn}; re-run on or after that date.`);
    if (!gated) {
      console.log(`\nAttribution: ${deployAttribution({ weeklyFailed, measured: false, since: window.since, commit: window.commit }).text}`);
      return;
    }
    const outcome = deployGateOutcome({ finalized: false, since: window.since, readyOn: window.readyOn, commit: window.commit });
    console.log(`\n${outcome.text}`);
    process.exitCode = outcome.exitCode;
    return;
  }
  // A gated run needs the path and interaction rows, which buildReport only
  // fetches for --gate; the verdict is printed here so an unmeasured build is
  // never reported as a PASS.
  const report = await runReport(token, accountId, host, 7, false, {
    ...options,
    since: window.since,
    until: window.until,
    gate: gated,
    deferGate: gated,
    snapshotLabel: 'deploy',
  });
  const measured = report.webVitals.some((row) => row.samples >= MIN_SESSIONS);
  if (!gated) {
    const attribution = deployAttribution({
      weeklyFailed,
      measured,
      deployFailures: report.gate.failures,
      since: window.since,
      commit: window.commit,
    });
    console.log(`\nAttribution: ${attribution.text}`);
    return;
  }
  const outcome = deployGateOutcome({
    finalized: true,
    measured,
    failures: measured ? report.gate.failures.length : 0,
    since: window.since,
    until: window.until,
    commit: window.commit,
  });
  console.log(`\n${outcome.text}`);
  if (measured && report.gate.failures.length) printGateFailures(report.gate.failures);
  process.exitCode = outcome.exitCode;
}

async function runReport(token, accountId, host, days, asJson, options = {}) {
  const report = await buildReport(token, accountId, host, days, options);
  const fieldFile = options.writeField ? writeFieldSnapshot(report, options.snapshotLabel) : null;
  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
    if (fieldFile) console.error(`Field snapshot: ${path.relative(ROOT, fieldFile)}`);
    return report;
  }
  const { daily, topPages, countries, webVitals, traffic, breakdowns, gate } = report;
  const { since, until } = report.window;
  const totalPageviews = report.totals.pageviews;

  console.log(`Cloudflare Web Analytics: ${host}, ${since} to ${until} (${report.window.days} day(s))`);
  console.log(`Totals: ${report.totals.pageviews.toLocaleString('en-IE')} pageviews, ${report.totals.visits.toLocaleString('en-IE')} visits`);
  if (traffic) {
    const share = (part, whole) => (whole ? `${((part / whole) * 100).toFixed(1)}%` : '0.0%');
    console.log(`\nHuman vs bot traffic (pageviews)`);
    console.log('-'.repeat(30));
    console.log(`human ${traffic.humanPageviews} (${share(traffic.humanPageviews, totalPageviews)} of all)`);
    console.log(`  homepage /   ${traffic.homepagePageviews} (${share(traffic.homepagePageviews, traffic.humanPageviews)} of human)`);
    console.log(`  subpages     ${traffic.subpagePageviews} (${share(traffic.subpagePageviews, traffic.humanPageviews)} of human)`);
    console.log(`bot   ${traffic.botPageviews} (${share(traffic.botPageviews, totalPageviews)} of all)`);
    console.log('Read growth on subpage human pageviews: the homepage is mostly direct and repeat traffic.');
  }
  printTable('Daily pageviews', ['date', 'pageviews', 'visits'], daily.map((row) => [row.date, row.pageviews, row.visits]));
  printTable('Top pages', ['path', 'pageviews', 'visits'], topPages.map((row) => [row.path, row.pageviews, row.visits]));
  printTable('Top countries', ['country', 'pageviews'], countries.map((row) => [row.country, row.pageviews]));
  const vitals = (value, unit = '') => (value == null ? 'n/a' : `${value}${unit}`);
  printTable(
    'Core Web Vitals (p75 / p95 / p99, human traffic)',
    ['device', 'samples', 'LCP p75', 'LCP p95', 'LCP p99', 'INP p75', 'INP p95', 'INP p99',
      'CLS p75', 'CLS p95', 'CLS p99', 'FCP p75', 'TTFB p75', 'verdict'],
    webVitals.map((row) => [row.device, row.samples,
      vitals(row.lcp_ms, ' ms'), vitals(row.lcp_p95_ms, ' ms'), vitals(row.lcp_p99_ms, ' ms'),
      vitals(row.inp_ms, ' ms'), vitals(row.inp_p95_ms, ' ms'), vitals(row.inp_p99_ms, ' ms'),
      vitals(row.cls), vitals(row.cls_p95), vitals(row.cls_p99),
      vitals(row.fcp_ms, ' ms'), vitals(row.ttfb_ms, ' ms'), verdictOf(row)]),
  );
  if (webVitals.length) {
    console.log('Google "good" thresholds: LCP <= 2500 ms, INP <= 200 ms, CLS <= 0.1 (FCP <= 1800 ms, TTFB <= 800 ms).');
    console.log(`A percentile over fewer than ${MIN_SESSIONS} sessions is marked insufficient data and is not gated.`);
    console.log('The gate requires both p75 and p95 to be Good, per device and per path.');
  }

  if (breakdowns.path) {
    printTable('By path (p75 / p95)',
      ['path', 'device', 'samples', 'LCP p75', 'LCP p95', 'INP p75', 'INP p95', 'CLS p75', 'CLS p95'],
      breakdowns.path.slice(0, 30).map((row) => [row.path, row.device, row.samples,
        vitals(row.lcp_ms, ' ms'), vitals(row.lcp_p95_ms, ' ms'),
        vitals(row.inp_ms, ' ms'), vitals(row.inp_p95_ms, ' ms'),
        vitals(row.cls), vitals(row.cls_p95)]));
  } else if ((options.by || '').includes('path')) {
    console.log('\nBy path: unavailable for this dataset.');
  }
  if (breakdowns.element) {
    printTable('LCP element (p75 / p95 / p99)',
      ['element', 'device', 'samples', 'LCP p75', 'LCP p95', 'LCP p99'],
      breakdowns.element.slice(0, 20).map((row) => [row.element, row.device, row.samples,
        vitals(row.lcp_ms, ' ms'), vitals(row.lcp_p95_ms, ' ms'), vitals(row.lcp_p99_ms, ' ms')]));
  } else if ((options.by || '').includes('element')) {
    console.log('\nLCP element: unavailable for this dataset.');
  }
  if (breakdowns.cls) {
    printTable('CLS element (p75 / p95 / p99)',
      ['element', 'device', 'samples', 'CLS p75', 'CLS p95', 'CLS p99'],
      breakdowns.cls.slice(0, 20).map((row) => [row.element, row.device, row.samples,
        vitals(row.cls), vitals(row.cls_p95), vitals(row.cls_p99)]));
  } else if ((options.by || '').includes('cls')) {
    console.log('\nCLS element: unavailable for this dataset.');
  }
  if (breakdowns.interaction) {
    printTable('INP interaction (p75 / p95 / p99)',
      ['interaction', 'path', 'device', 'samples', 'INP p75', 'INP p95', 'INP p99'],
      breakdowns.interaction.slice(0, 20).map((row) => [row.interaction, row.path, row.device, row.samples,
        vitals(row.inp_ms, ' ms'), vitals(row.inp_p95_ms, ' ms'), vitals(row.inp_p99_ms, ' ms')]));
  } else if ((options.by || '').includes('interaction')) {
    console.log('\nINP interaction: unavailable for this dataset.');
  }

  if (options.gate && !options.deferGate) {
    if (gate.failures.length) {
      console.log(`\nField gate: FAIL — ${gate.failures.length} device/path metric-percentile pair(s) outside the Good band.`);
      printGateFailures(gate.failures);
    } else {
      console.log(`\nField gate: PASS — every device and path with at least ${MIN_SESSIONS} sessions is Good at p75 and p95.`);
    }
  } else if (gate.failures.length) {
    // A report-only window must not borrow the gate's FAIL/PASS words: the
    // trailing-week window is the only gate.
    console.log(`\n${gate.failures.length} device/path metric-percentile pair(s) are outside the Good band in this window (not gated).`);
    printGateFailures(gate.failures);
  }
  if (options.markdown) {
    console.log('\nperf/BASELINE.md rows');
    for (const row of markdownRows(report)) console.log(row);
  }
  if (fieldFile) console.log(`\nField snapshot: ${path.relative(ROOT, fieldFile)}`);
  if (!daily.length) {
    console.log('\nNo rows. Either the host has no traffic in this window, or Web Analytics is not enabled for it:');
    console.log(`add ${host} under Cloudflare dashboard -> Web Analytics -> Add a site, redeploy, and re-run after a day of traffic.`);
  }
  return report;
}

export function isAuthorizationError(message) {
  return /not authorized|unauthori[sz]ed|authentication|permission|forbidden|HTTP 40[13]|10000/i.test(String(message || ''));
}

// A credential problem is a broken gate, not a pass. A token that is present
// but cannot read the dataset used to skip the gate with exit 0, so an expired
// or under-scoped secret looked exactly like a healthy deploy. It now fails the
// read, and the message names the scope instead of calling it unmeasured.
export function readErrorOutcome(error) {
  const message = String((error && error.message) || error || '');
  const auth = isAuthorizationError(message);
  return {
    auth,
    skipped: false,
    exitCode: 1,
    summary: auth
      ? 'The token is present but cannot read Account Analytics for this account; a credential error fails the gate.'
      : 'The Cloudflare analytics query failed.',
  };
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    console.log(USAGE);
    return;
  }
  const env = readLocalEnv();
  const token = String(process.env.CLOUDFLARE_API_TOKEN || env.CLOUDFLARE_API_TOKEN || '').trim();
  const accountId = String(process.env.CLOUDFLARE_ACCOUNT_ID || env.CLOUDFLARE_ACCOUNT_ID || '').trim();
  if (!token) {
    console.error('CLOUDFLARE_API_TOKEN is not set. Put it in .dev.vars (gitignored) with:');
    console.error('  CLOUDFLARE_API_TOKEN=<token with Account -> Account Analytics -> Read>');
    console.error('  CLOUDFLARE_ACCOUNT_ID=<32-character account id>');
    process.exitCode = 1;
    return;
  }

  if (args.includes('--check')) {
    // --host is the report flag; --check honours it too so a peer origin can be
    // probed with the same flag the report prints.
    const host = readArgument(args, 'host', '');
    const origin = readArgument(args, 'origin', '') ||
      (host ? (/^https?:\/\//i.test(host) ? host : `https://${host}`) : siteOrigin());
    const ok = await runCheck(token, accountId, origin);
    if (!ok) process.exitCode = 1;
    return;
  }

  if (!accountId) {
    const accounts = await listAccounts(token);
    if (accounts.length !== 1) {
      console.error(`CLOUDFLARE_ACCOUNT_ID is required: the token can read ${accounts.length} account(s).`);
      process.exitCode = 1;
      return;
    }
  }
  const resolvedAccount = accountId || (await listAccounts(token))[0].id;
  const days = Math.max(1, Math.min(90, Number(readArgument(args, 'days', '7')) || 7));
  const configuredHost = readArgument(args, 'host', '');
  const host = configuredHost || new URL(siteOrigin()).host;
  const siteTag = readArgument(args, 'site-tag', '');
  const target = siteTag ? `${host} (site_tag ${siteTag})` : host;
  const since = readArgument(args, 'since', '');
  const until = readArgument(args, 'until', '');
  for (const [name, value] of [['--since', since], ['--until', until]]) {
    if (value && !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      console.error(`${name} must be a date in YYYY-MM-DD form.`);
      process.exitCode = 1;
      return;
    }
  }
  const options = {
    since: since || undefined,
    until: until || undefined,
    by: readArgument(args, 'by', 'device'),
    gate: args.includes('--gate'),
    writeField: args.includes('--write-field'),
    markdown: args.includes('--markdown'),
  };

  try {
    if (args.includes('--deploy-window')) {
      await runDeployWindow(token, resolvedAccount, host, args, options);
      return;
    }
    const report = await runReport(token, resolvedAccount, host, days, args.includes('--json'), options);
    if (args.includes('--gate') && !report.daily.length) {
      console.error('\nField gate skipped: no RUM rows in the selected window.');
      console.error('Web Analytics reports final data with a 2-3 day lag; a same-day window is unmeasured, not a regression.');
      return;
    }
    if (args.includes('--gate') && !report.gate.ok) {
      console.error(`\nGate failed: ${report.gate.failures.length} device/path metric-percentile pair(s) outside the Good band.`);
      process.exitCode = 1;
    }
  } catch (error) {
    const outcome = readErrorOutcome(error);
    console.error(`Cloudflare analytics query failed for ${target}: ${(error && error.message) || error}`);
    console.error(outcome.summary);
    if (outcome.auth) {
      console.error('Check that CLOUDFLARE_API_TOKEN has Account -> Account Analytics -> Read and that CLOUDFLARE_ACCOUNT_ID is the right account.');
    }
    process.exitCode = outcome.exitCode;
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) await main();
