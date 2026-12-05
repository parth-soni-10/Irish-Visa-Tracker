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

const ACCEPT_HINT = (slug) => 'A scrape ingested a different official file type, which is a '
  + 'source-contract transition, not a data bug: do not edit data/source-contracts.json by hand. '
  + 'The daily Source contract probe (source-contract.yml, 07:30 UTC) records the change as '
  + 'contract_violation and opens an issue; it does not accept it for you. After reviewing the new '
  + 'official file, accept it with CONTRACT_REVIEWER="name" CONTRACT_REVIEW_REASON="official page '
  + `reviewed" node tools/source-contract-probe.mjs --accept --office ${slug} (see `
  + 'docs/runbooks/source-contracts.md). The scrape still publishes the observation; only this '
  + 'gate stays red until the contract is reviewed.';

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
      assert.equal(
        extensionOf(office.source_file),
        String(contract.file_extension).toLowerCase(),
        transitionMessage(slug, contract, office.source_file),
      );
    } else {
      // An office with no file extension publishes an HTML page.
      assert.match(String(contract.content_type), /text\/html/, `${slug} has no extension, so it must be an HTML contract`);
    }
  }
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
