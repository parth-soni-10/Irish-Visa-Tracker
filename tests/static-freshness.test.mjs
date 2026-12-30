import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { injectStaticFreshness, staticFreshnessBannerHTML } from '../tools/build/deploy-pages.mjs';

/**
 * The banner is rendered into index.html at build time, so it has to produce
 * exactly the markup the hydrated shell produces. These fixtures pin the shape:
 * if the browser template changes, this is the reminder that the static copy
 * must change with it or the later banner becomes a larger LCP candidate.
 */
function office(overrides) {
  return {
    slug: 'abu-dhabi',
    name: 'Abu Dhabi',
    status: 'official',
    report_date: '2026-11-20',
    due_at: '2026-11-27',
    decisions: 232,
    stale: false,
    overdue: false,
    age_label: '9 days old',
    ...overrides,
  };
}

test("no issue means no banner in the served HTML (+2 more)", async () => {
  await (async () => {
  const result = staticFreshnessBannerHTML({ offices: [office({})] });
  assert.equal(result.html, '');
  assert.deepEqual(result.offices, []);
})();
  await (async () => {
  const result = staticFreshnessBannerHTML({
    offices: [office({ overdue: true })],
  });
  assert.deepEqual(result.offices, ['abu-dhabi']);
  assert.match(result.html, /class="site-freshness"/);
  assert.match(result.html, /Some search results may be incomplete\./);
  assert.match(result.html,
    /The Abu Dhabi report is overdue \(expected since 27 November 2026\)\. The latest official report is 20 November 2026\. A decision published after that may not appear in a search yet\./);
  assert.match(result.html, /href="\/abu-dhabi-visa-decisions"/);
  assert.match(result.html, /href="\/status"/);
})();
    await (async () => {
    const result = staticFreshnessBannerHTML({
      offices: [
        office({ slug: 'abuja', name: 'Abuja <office>', status: 'error' }),
        office({ slug: 'ankara', name: 'Ankara', stale: true, overdue: false }),
      ],
    });
    assert.deepEqual(result.offices, ['abuja', 'ankara']);
    assert.match(result.html, /The Abuja &lt;office&gt; source was unavailable at the last check\./);
    assert.match(result.html, /The latest Ankara report is 9 days old\./);
    assert.ok(!result.html.includes('<office>'), 'office names are escaped');
  })();
  await (async () => {
    const result = staticFreshnessBannerHTML({
      offices: [office({ slug: 'beijing', name: 'Beijing', status: 'partial', attention: true })],
    });
    assert.deepEqual(result.offices, ['beijing']);
    assert.match(result.html, /The latest Beijing report needs attention\./);
    assert.match(result.html, /The latest official report is 20 November 2026\./);
  })();
});

test('the banner is written between the markers in the built homepage', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ivt-static-freshness-'));
  try {
    fs.mkdirSync(path.join(root, 'data'), { recursive: true });
    fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
    fs.writeFileSync(path.join(root, 'data', 'data_manifest.json'), JSON.stringify({
      generated_at: '2026-11-29T06:00:00Z',
      offices: [{
        slug: 'abu-dhabi', name: 'Abu Dhabi', report_date: '2026-11-01',
        decisions: 232, status: 'official',
      }],
    }));
    const page = '<main id="visa-dash"><h1>Check</h1>' +
      '<!-- static-freshness:start --><!-- static-freshness:end --></main>';
    fs.writeFileSync(path.join(root, 'dist', 'index.html'), page);

    const result = injectStaticFreshness({ assetsRootDir: root, distDir: path.join(root, 'dist') });
    assert.equal(result.written, true);
    assert.deepEqual(result.offices, ['abu-dhabi']);

    const html = fs.readFileSync(path.join(root, 'dist', 'index.html'), 'utf8');
    assert.match(html, /<!-- static-freshness:start --><div class="site-freshness"/);
    assert.match(html, /<!-- static-freshness:end -->/);
    assert.match(html, /The Abu Dhabi report is overdue \(expected since 8 November 2026\)/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
