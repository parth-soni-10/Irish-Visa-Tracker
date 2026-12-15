import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { buildIndexNowUrls, collectIndexNowFingerprints, eligibleDecisionDates } from '../tools/search/indexnow.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));

test('an older duplicate snapshot is not submitted as a report or date URL', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'indexnow-duplicates-'));
  try {
    await fs.mkdir(path.join(root, 'data', 'reports'), { recursive: true });
    const snapshot = {
      decisions: 20,
      approved: 10,
      refused: 10,
      source_file: 'https://example.test/dublin-2026-11-30.pdf',
    };
    await fs.writeFile(path.join(root, 'data', 'reports', 'index.json'), JSON.stringify({
      offices: {
        dublin: [
          { ...snapshot, report_date: '2026-11-30' },
          { ...snapshot, report_date: '2026-11-23', source_file: 'https://example.test/dublin-2026-11-23.pdf' },
          { ...snapshot, report_date: '2026-11-16' },
        ],
      },
    }));

    const submitted = new Set(buildIndexNowUrls(root, 'https://example.test'));
    assert.ok(submitted.has('https://example.test/reports/dublin/2026-11-30'));
    assert.ok(submitted.has('https://example.test/reports/dublin/2026-11-23'));
    assert.ok(!submitted.has('https://example.test/reports/dublin/2026-11-16'));
    assert.ok(!submitted.has('https://example.test/decisions/2026-11-16'));
    assert.deepEqual(eligibleDecisionDates(root), ['2026-11-30', '2026-11-23']);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('every IndexNow URL still maps to a built page', () => {
  const urls = buildIndexNowUrls();
  const { missing } = collectIndexNowFingerprints(urls, path.join(ROOT, '.pages-dist'));
  assert.deepEqual(missing, [], 'IndexNow must not submit a URL the build no longer emits');
});
