import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { verifyManualCorrections } from '../tools/qa/verify-manual-corrections.mjs';

async function fixture(files) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'iv-corrections-'));
  for (const [name, value] of Object.entries(files)) {
    await writeFile(path.join(dir, name), JSON.stringify(value));
  }
  return dir;
}

test('an empty ledger with no manual edits passes', async () => {
  const dir = await fixture({ 'manual-corrections.json': { corrections: [] } });
  try {
    assert.deepEqual(verifyManualCorrections({ dataDir: dir }).errors, []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a malformed ledger entry fails with the field name', async () => {
  const dir = await fixture({
    'manual-corrections.json': {
      corrections: [{ office: 'london', report_date: '4 Dec 2026', source_url: 'ftp://x', reason: '', actor: '', recorded_at: 'soon' }],
    },
  });
  try {
    const { errors } = verifyManualCorrections({ dataDir: dir });
    const text = errors.join('\n');
    assert.match(text, /office must be one of the six offices/);
    assert.match(text, /report_date must be YYYY-MM-DD/);
    assert.match(text, /source_url must be http/);
    assert.match(text, /reason is required/);
    assert.match(text, /actor is required/);
    assert.match(text, /recorded_at must be an ISO timestamp/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a marked manual edit needs a matching ledger entry', async () => {
  const dir = await fixture({
    'manual-corrections.json': { corrections: [] },
    'embassy-new-delhi.json': { office: 'new-delhi', report_date: '2026-12-03', manual_edit: { report_date: '2026-12-03' } },
  });
  try {
    const { errors } = verifyManualCorrections({ dataDir: dir });
    assert.match(errors.join('\n'), /manual_edit needs a ledger entry for new-delhi\|2026-12-03/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
