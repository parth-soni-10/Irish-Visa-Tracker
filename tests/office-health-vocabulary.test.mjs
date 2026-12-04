import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { officeHealth } from '../shared/office-health.js';

// One health vocabulary: "was the source read?" (operational) and "is the
// report overdue?" (publication) are separate facts. This guards the wording
// that used to call Abuja "down" on one surface and "official + overdue" on
// another.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('Abuja is operationally healthy while its weekly report is overdue', () => {
  const manifest = JSON.parse(read('data/data_manifest.json'));
  const freshness = JSON.parse(read('data/freshness.json'));
  const office = manifest.offices.find((entry) => entry.slug === 'abuja');
  const fresh = freshness.offices.find((entry) => entry.slug === 'abuja');

  const health = officeHealth({
    ...office,
    snapshot: false,
    status: fresh.status,
    last_success_at: fresh.last_success_at || office.fetched_at,
    checked_at: fresh.checked_at || fresh.last_success_at || office.fetched_at,
  });

  assert.equal(health.operational, 'healthy', 'a successful read must not be called down');
  assert.equal(health.publication, 'overdue', 'a late weekly report is overdue, not down');
  assert.notEqual(health.operational, health.publication);
});

test('the funnel freshness uses the shared vocabulary, not age alone', () => {
  const admin = read('functions/admin-api.js');
  assert.match(admin, /officeHealth\(\{ \.\.\.office/);
  assert.doesNotMatch(
    admin,
    /status:\s*ageDays == null \? 'down' : ageDays <= 2 \? 'healthy'/,
    'the funnel must not classify publication age as operational down',
  );
});
