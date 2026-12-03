import assert from 'node:assert/strict';
import { test } from 'node:test';

import { preserveBlockedOffices } from '../tools/source-contract-probe.mjs';

test('accepting a contract carries blocked offices forward', () => {
  const previous = {
    dublin: { sha256: 'old-dublin', rows: 40 },
    london: { sha256: 'old-london', rows: 20 },
  };
  const accepted = {
    london: { sha256: 'new-london', rows: 21 },
  };

  preserveBlockedOffices(accepted, previous, new Set(['dublin', 'new-office']));

  assert.deepEqual(accepted.london, { sha256: 'new-london', rows: 21 });
  assert.deepEqual(accepted.dublin, { sha256: 'old-dublin', rows: 40 });
  assert.equal(accepted['new-office'], undefined);
});
