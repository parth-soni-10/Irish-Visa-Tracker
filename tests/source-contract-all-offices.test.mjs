import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

// The Beijing guard used to be the only office with a contract test. A source
// contract is only useful if every office is held to it, so this generalises
// the same rule: the declared contract must describe the URL the manifest
// actually points at, and the last probe must have accepted it.

const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const contracts = read('data/source-contracts.json');
const manifest = read('data/data_manifest.json');
const status = read('data/source-contract-status.json');

const OFFICES = ['new-delhi', 'beijing', 'dublin', 'abu-dhabi', 'abuja', 'ankara'];

function extensionOf(value) {
  try {
    const match = /\.([a-z0-9]+)$/i.exec(new URL(String(value)).pathname);
    return match ? `.${match[1].toLowerCase()}` : '';
  } catch {
    return '';
  }
}

const ACCEPT_HINT = (slug) => 'An office source contract is the file type a human reviewed for it; '
  + 'do not edit data/source-contracts.json or data/data_manifest.json by hand. The scraper refuses '
  + 'to ingest a type no accepted contract covers, so a manifest that leads the contract means '
  + 'something outside it changed one of the two files. Review the official file, then accept it '
  + 'with CONTRACT_REVIEWER="name" CONTRACT_REVIEW_REASON="official page reviewed" '
  + `node tools/source-contract-probe.mjs --accept --office ${slug} (see `
  + 'docs/runbooks/source-contracts.md); the next scrape ingests the type the contract accepts.';

/** Message for a served file that no longer matches the accepted extension. */
function transitionMessage(slug, contract, servedFile) {
  const accepted = String(contract.file_extension || '').toLowerCase();
  const served = extensionOf(servedFile);
  if (accepted === served) return undefined;
  return `${slug}: the served file is ${served || '(no extension)'} but the accepted source `
    + `contract is ${accepted || '(no extension)'}. ${ACCEPT_HINT(slug)}`;
}

test('every office contract matches the file the manifest serves', () => {
  for (const slug of OFFICES) {
    const contract = contracts.offices?.[slug];
    assert.ok(contract, `${slug} contract is missing`);
    assert.match(String(contract.file_url || ''), /^https?:\/\//, `${slug} contract needs an http(s) file_url`);
    assert.ok(String(contract.content_type || '').length > 0, `${slug} contract needs a content type`);

    const office = manifest.offices.find((entry) => entry.slug === slug);
    assert.ok(office, `${slug} is missing from the served manifest`);
    assert.ok(String(office.source_file || '').length > 0, `${slug} manifest has no source file`);

    if (contract.file_extension) {
      assert.equal(
        extensionOf(contract.file_url),
        String(contract.file_extension).toLowerCase(),
        `${slug}: the accepted contract's file_url and file_extension disagree, so the baseline was `
          + 'edited or half-accepted. Re-record it with node tools/source-contract-probe.mjs --accept '
          + `--office ${slug} rather than editing the JSON (see docs/runbooks/source-contracts.md).`,
      );
      const accepted = String(contract.file_extension).toLowerCase();
      const served = extensionOf(office.source_file);
      // A contract reviewed after this office's last fetch is a queue, not
      // drift: the scraper refuses a type no accepted contract covers, so the
      // manifest keeps serving the last accepted file until the next scrape
      // ingests the accepted one. A manifest that leads the contract - a file
      // type already served without review - is still a failure.
      assert.ok(
        served === accepted || awaitingScrape(slug, contract, office),
        transitionMessage(slug, contract, office.source_file),
      );
    } else {
      // An office with no file extension publishes an HTML page.
      assert.match(String(contract.content_type), /text\/html/, `${slug} has no extension, so it must be an HTML contract`);
    }
  }
});

/**
 * True when the accepted contract was reviewed after the manifest was last
 * fetched for that office: the review has landed and the scrape that ingests
 * the new type has not run yet.
 */
function awaitingScrape(slug, contract, office) {
  const review = contract && contract.offices && contract.offices[slug];
  const reviewed = Date.parse(String((review && review.reviewed_at) || ''));
  const fetched = Date.parse(String((office && office.fetched_at) || ''));
  return Number.isFinite(reviewed) && Number.isFinite(fetched) && reviewed > fetched;
}

test('a reviewed acceptance is a queue, but a served type that leads it is not', () => {
  // The scraper and the probe write different files hours apart. A contract
  // reviewed after the office's last fetch means the acceptance landed and the
  // next scrape has not run; the other order means the manifest serves a type
  // no review covered, which the assertion above must reject.
  const contract = {
    offices: { beijing: { file_extension: '.pdf', reviewed_at: '2026-12-06T09:00:00.000Z' } },
  };
  assert.equal(awaitingScrape('beijing', contract, { fetched_at: '2026-12-06T06:30:00.000Z' }), true);
  assert.equal(awaitingScrape('beijing', contract, { fetched_at: '2026-12-06T12:00:00.000Z' }), false);
  assert.equal(awaitingScrape('beijing', contract, {}), false, 'without a fetch time the lag cannot be proven');
  assert.equal(awaitingScrape('beijing', { offices: {} }, { fetched_at: '2026-12-06T06:30:00.000Z' }), false);
});

test('the source-contract probe accepted the baseline for all six offices', () => {
  const violations = Array.isArray(status.violations) ? status.violations : [];
  const why = violations.length
    ? ` The last probe recorded: ${violations.join('; ')}. Review the official source, then accept it `
      + 'with CONTRACT_REVIEWER and CONTRACT_REVIEW_REASON set (docs/runbooks/source-contracts.md).'
    : ' Run node tools/source-contract-probe.mjs and accept the baseline after review.';
  assert.equal(status.outcome, 'success', `the source-contract status is "${status.outcome}".${why}`);
  assert.equal(status.baseline_accepted, true, `the probe baseline is not accepted.${why}`);
  assert.deepEqual(status.violations, [], `the probe recorded violations.${why}`);
  assert.deepEqual(status.baseline_missing, [], `these offices have no accepted baseline.${why}`);
});
