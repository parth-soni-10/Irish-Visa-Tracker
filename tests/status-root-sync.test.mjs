import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { syncStatusPage } from '../tools/ops/status-sync.mjs';
import { checkedStamp } from '../tools/data/freshness.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));

test('the build syncs the committed status page', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.match(pkg.scripts.build, /tools\/ops\/status-sync\.mjs/);
});

test('the committed root status page carries the same office values as freshness.json', () => {
  const html = fs.readFileSync(path.join(ROOT, 'status.html'), 'utf8');
  const freshness = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'freshness.json'), 'utf8'));

  for (const office of freshness.offices) {
    assert.ok(html.includes(`data-freshness-slug="${office.slug}"`), `${office.slug} row`);
    assert.ok(html.includes(`datetime="${office.report_date}"`), `${office.slug} report date`);
    assert.ok(html.includes(office.last_success_label), `${office.slug} last success`);
    assert.ok(html.includes(office.last_attempt_label), `${office.slug} last attempt`);
  }

  const abuja = freshness.offices.find((office) => office.slug === 'abuja');
  if (abuja.overdue) {
    assert.match(html, /Abuja[\s\S]*Report overdue/);
  }
  const dublin = freshness.offices.find((office) => office.slug === 'dublin');
  if (dublin.status === 'error') {
    assert.match(html, /Dublin[\s\S]*Source unavailable/);
  }
});

test('the built status page renders the streams from the data directory', () => {
  // The stream block is filled from loadStreamFreshness, which reads a data
  // directory. Pointed at the repository root it finds no rows, so every stream
  // loses its verified read and Stamp 1G renders as "No successful check" while
  // the monitor passes on the same data.
  const built = path.join(ROOT, '.pages-dist', 'status.html');
  assert.ok(fs.existsSync(built), 'run npm run build first');
  const html = fs.readFileSync(built, 'utf8');
  const block = (html.match(/<!-- reliability-streams:start -->([\s\S]*?)<!-- reliability-streams:end -->/) || [])[1];
  assert.ok(block, 'the built page carries the streams block');
  const freshness = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'stream-freshness.json'), 'utf8'));
  const stamp1g = freshness.streams.find((stream) => stream.id === 'stamp-1g');
  assert.ok(stamp1g && stamp1g.last_verified_at, 'precondition: the recorded stream has a verified read');
  assert.doesNotMatch(block, /no successful observation on record/);
  const label = checkedStamp(stamp1g.last_verified_at);
  assert.ok(label && block.includes(label), `the block shows the recorded read (${label})`);
});

const TEMPLATE = [
  '<link rel="stylesheet" href="/pages.css">',
  '<tbody data-latest-reports><tr><td>old row</td></tr></tbody>',
  '<time id="latest-reports-generated" datetime="2026-01-01T00:00:00.000Z">old time</time>',
  '<!-- freshness-history:start -->old history<!-- freshness-history:end -->',
  '<!-- freshness-footer:start -->old footer<!-- freshness-footer:end -->',
  '<!-- reliability-streams:start -->old streams<!-- reliability-streams:end -->',
  '<footer>canonical footer</footer>',
].join('\n');

function tempPair(built, template = TEMPLATE) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'status-sync-'));
  const dist = path.join(dir, 'dist.html');
  const target = path.join(dir, 'status.html');
  fs.writeFileSync(dist, built);
  fs.writeFileSync(target, template);
  return { dist, target, dir };
}

test('the sync copies only the generated regions of the built page', () => {
  const built = TEMPLATE
    .replace('old row', 'new row')
    .replace('old time', 'new time')
    .replace('old history', 'new history')
    .replace('old footer', 'new footer')
    .replace('old streams', 'new streams')
    // Build-only chrome that must never reach the source template.
    .replace('/pages.css', '/pages.css?v=abcdef12')
    .replace('<footer>canonical footer</footer>', '<footer>canonical footer</footer>\n<script src="/scripts/bundle.js?v=abcdef12"></script>');
  const { dist, target } = tempPair(built);

  const result = syncStatusPage({ dist, target });
  const written = fs.readFileSync(target, 'utf8');

  assert.equal(result.synced, true);
  assert.match(written, /new row/);
  assert.match(written, /new time/);
  assert.match(written, /new history/);
  assert.match(written, /new footer/);
  assert.match(written, /new streams/);
  assert.equal(written.includes('?v=abcdef12'), false);
  assert.equal(written.includes('scripts/bundle.js'), false);
  assert.match(written, /<link rel="stylesheet" href="\/pages.css">/);
  assert.match(written, /<footer>canonical footer<\/footer>/);
});

test('a rebuilt timestamp alone does not rewrite the committed page', () => {
  const built = TEMPLATE.replace('old time', 'new time');
  const { dist, target } = tempPair(built, TEMPLATE);

  const result = syncStatusPage({ dist, target });

  assert.deepEqual(result, { synced: false, reason: 'already-current', regions: ['table generated time'] });
  assert.equal(fs.readFileSync(target, 'utf8'), TEMPLATE);
});

test('a page missing a generated region is left alone', () => {
  const built = TEMPLATE.replace(/<!-- reliability-streams:start -->[\s\S]*?<!-- reliability-streams:end -->/, '');
  const { dist, target } = tempPair(built);

  const result = syncStatusPage({ dist, target });

  assert.equal(result.synced, false);
  assert.match(result.reason, /missing-/);
  assert.equal(fs.readFileSync(target, 'utf8'), TEMPLATE);
});
