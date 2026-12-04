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
        `${slug} contract extension should match its file URL`,
      );
      assert.equal(
        extensionOf(office.source_file),
        String(contract.file_extension).toLowerCase(),
        `${slug} manifest file should match the accepted contract`,
      );
    } else {
      // An office with no file extension publishes an HTML page.
      assert.match(String(contract.content_type), /text\/html/, `${slug} has no extension, so it must be an HTML contract`);
    }
  }
});

test('the source-contract probe accepted the baseline for all six offices', () => {
  assert.equal(status.outcome, 'success');
  assert.equal(status.baseline_accepted, true);
  assert.deepEqual(status.violations, []);
  assert.deepEqual(status.baseline_missing, []);
});
