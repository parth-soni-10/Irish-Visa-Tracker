import assert from 'node:assert/strict';
import test from 'node:test';

import { replayAccepted } from '../tools/qa/replay-archive.mjs';

test('current reports must match the published rows', () => {
  assert.deepEqual(
    replayAccepted({ total: 0, currentReport: true, sourceChecksum: 'a', replayChecksum: 'a' }),
    { passed: true, basis: 'published' },
  );
  assert.equal(
    replayAccepted({ total: 1, currentReport: true, sourceChecksum: 'a', replayChecksum: 'a' }).passed,
    false,
  );
});

test('historical reports match their archived checksum, not the current snapshot', () => {
  assert.deepEqual(
    replayAccepted({ total: 44632, currentReport: false, sourceChecksum: 'a', replayChecksum: 'a' }),
    { passed: true, basis: 'archived_checksum' },
  );
  assert.equal(
    replayAccepted({ total: 1, currentReport: false, sourceChecksum: 'a', replayChecksum: 'b' }).passed,
    false,
  );
  assert.equal(
    replayAccepted({ total: 1, currentReport: false, sourceChecksum: '', replayChecksum: 'b' }).passed,
    false,
  );
});
