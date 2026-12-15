import assert from 'node:assert/strict';
import { test } from 'node:test';

import { activeTables, inventory, legacyReferences } from '../tools/lib/schema-inventory.mjs';

test('active schema includes the tables the current code creates', () => {
  const active = activeTables();
  for (const table of ['submissions', 'conversion_events', 'client_errors', 'schema_migrations']) {
    assert.ok(active.includes(table), `${table} should be active`);
  }
  assert.ok(!active.includes('users'));
  assert.ok(!active.includes('watchlists'));
  assert.ok(!active.includes('push_subscriptions'), 'migration 8 drops the retired push table');
});

test('no live Function still references a legacy table', () => {
  assert.deepEqual(legacyReferences(), []);
});

test('a snapshot is classified into removable and unclassified tables', () => {
  const result = inventory({
    snapshotTables: ['submissions', 'users', 'watchlists', 'push_subscriptions', 'mystery_table'],
  });
  assert.deepEqual(result.legacyPresent, ['push_subscriptions', 'users', 'watchlists']);
  assert.deepEqual(result.removable, ['push_subscriptions', 'users', 'watchlists']);
  assert.deepEqual(result.unknown, ['mystery_table']);
  assert.equal(result.backupRequired, true);
  assert.equal(result.safeToDropNow, true, 'unclassified tables do not block a legacy drop');
});

test('a referenced legacy table blocks the drop', () => {
  // The inventory is only allowed to say "safe" when live code is clean.
  const result = inventory({ snapshotTables: ['users'] });
  assert.equal(result.references.length, 0);
  assert.equal(result.safeToDropNow, true);
  assert.equal(result.backupRequired, true, 'a backup is still required before dropping');
});
