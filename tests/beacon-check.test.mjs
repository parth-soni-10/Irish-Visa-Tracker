import assert from 'node:assert/strict';
import { test } from 'node:test';

import { beaconPolicy, beaconVerdict, cloudflareBeaconCount, fetchBeacon, hasCloudflareBeacon } from '../tools/qa/beacon-check.mjs';

test('detects the Pages-injected Web Analytics beacon', () => {
  const html = '<script defer src="https://static.cloudflareinsights.com/beacon.min.js" ' +
    'data-cf-beacon=\'{"token":"test"}\'></script>';
  assert.equal(hasCloudflareBeacon(html), true);
});

test('does not treat the CSP allowlist as a beacon', () => {
  const html = '<meta http-equiv="Content-Security-Policy" ' +
    'content="script-src \'self\' https://static.cloudflareinsights.com">';
  assert.equal(hasCloudflareBeacon(html), false);
});

test('handles empty input without throwing', () => {
  assert.equal(hasCloudflareBeacon(''), false);
  assert.equal(hasCloudflareBeacon(null), false);
  assert.equal(hasCloudflareBeacon(undefined), false);
});

test('fetchBeacon reads the live HTML with a cache-busting probe', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response('<script src="https://static.cloudflareinsights.com/beacon.min.js"></script>', {
      status: 200,
      headers: { 'content-type': 'text/html' },
    });
  };
  const present = await fetchBeacon('https://example.test', { fetchImpl });
  assert.equal(present, true);
  assert.match(calls[0].url, /__beacon_check=/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init.headers.accept, 'text/html');
});

test('fetchBeacon fails on a non-OK live response', async () => {
  const fetchImpl = async () => new Response('unavailable', { status: 503 });
  await assert.rejects(() => fetchBeacon('https://example.test', { fetchImpl }), /HTTP 503/);
});

test('counts beacon tags so a doubled injection is visible', () => {
  const one = '<script src="https://static.cloudflareinsights.com/beacon.min.js"></script>';
  assert.equal(cloudflareBeaconCount(one), 1);
  assert.equal(cloudflareBeaconCount(one + one), 2);
  assert.equal(cloudflareBeaconCount(''), 0);
});

test('--check fails when the live beacon is missing or unreadable', () => {
  assert.equal(beaconVerdict({ present: true }).ok, true);

  const missing = beaconVerdict({ present: false, registered: true });
  assert.equal(missing.ok, false);
  assert.match(missing.text, /Beacon: MISSING/);
  assert.match(missing.text, /Metrics -> Web Analytics/);
  assert.match(missing.text, /RUM site is not the cause/);

  // A host with no registered site must not be told the site record is fine.
  const unregistered = beaconVerdict({ present: false, registered: false });
  assert.equal(unregistered.ok, false);
  assert.match(unregistered.text, /no Web Analytics site is registered for this host/);
  assert.doesNotMatch(unregistered.text, /RUM site is not the cause/);

  // Unknown registration makes no claim about the RUM record either way.
  const unknown = beaconVerdict({ present: false });
  assert.doesNotMatch(unknown.text, /RUM site is not the cause/);

  // A probe that cannot read the page clears nothing either.
  const unreadable = beaconVerdict({ error: 'HTTP 503' });
  assert.equal(unreadable.ok, false);
  assert.match(unreadable.text, /Beacon: UNREADABLE.*HTTP 503/);
});

// One rule for the deploy check, its tests and the CLI. A dashboard switch is
// not a repository fault, so a missing beacon warns; a second tag is a
// repository fault, so it fails.
test('the beacon policy warns on missing and fails on duplicate', () => {
  const present = beaconPolicy(1);
  assert.deepEqual({ state: present.state, present: present.present, fatal: present.fatal },
    { state: 'present', present: true, fatal: false });

  const missing = beaconPolicy(0);
  assert.equal(missing.state, 'missing');
  assert.equal(missing.present, false);
  assert.equal(missing.fatal, false);
  assert.match(missing.detail, /MISSING/);

  const duplicate = beaconPolicy(2);
  assert.equal(duplicate.state, 'duplicate');
  assert.equal(duplicate.present, true);
  assert.equal(duplicate.fatal, true);
  assert.match(duplicate.detail, /double-count|2 beacon tags/);

  // A missing count is treated as missing, never as a duplicate or a pass.
  assert.equal(beaconPolicy(undefined).state, 'missing');
});
