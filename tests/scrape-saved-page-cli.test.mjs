import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Child-process coverage for the user-facing --saved-page contract. The
 * ingest-level tests cannot see argument parsing or how main writes the
 * manifest after a refusal, so these run the real tool against a scratch data
 * directory via SCRAPE_DATA_DIR.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TOOL = path.join(ROOT, 'tools', 'data/scrape-embassies.mjs');
const CAPTURED_AT = '2026-12-04T10:30:00Z';

// The live Dublin table is a rolling page of its newest ten decisions, so a
// normal saved copy carries ten rows. Fewer than five rows is a page that did
// not render.
const PAGE_ROWS = [
  ['90000001', 'Approved'],
  ['90000002', 'Refused'],
  ['90000003', 'Approved'],
  ['90000004', 'Refused'],
  ['90000005', 'Approved'],
  ['90000006', 'Refused'],
  ['90000007', 'Approved'],
  ['90000008', 'Refused'],
  ['90000009', 'Approved'],
  ['90000010', 'Refused']
];
const page = (rows) =>
  '<html><body><table>' +
  '<tr><td>Application Number</td><td>Application Decision</td></tr>' +
  rows.map(([number, decision]) => `<tr><td>${number}</td><td>${decision}</td></tr>`).join('') +
  '</table></body></html>';
const PAGE = page(PAGE_ROWS);
const SHORT_PAGE = page(PAGE_ROWS.slice(0, 1));
const COLLAPSED_PAGE = page(PAGE_ROWS.slice(0, 3));

function fixture(html = PAGE, previousRows = 1) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'irish-visa-saved-page-cli-'));
  const data = path.join(dir, 'data');
  fs.mkdirSync(path.join(data, 'reports'), { recursive: true });
  const previousDecisions = Array.from({ length: previousRows }, (_, index) => ({
    date: '2026-11-30',
    number: String(11111111 + index),
    decision: index % 2 === 0 ? 'Approved' : 'Refused',
    embassy: 'dublin',
    date_basis: 'fetched',
  }));
  fs.writeFileSync(
    path.join(data, 'embassy-dublin.json'),
    JSON.stringify({
      decisions: previousDecisions,
      report_date: '2026-11-30',
      fetched_at: '2026-11-30T10:19:00.000Z',
      data_status: 'official'
    })
  );
  fs.writeFileSync(
    path.join(data, 'data_manifest.json'),
    JSON.stringify({
      generated_at: '2026-11-30T10:19:00.000Z',
      offices: [{
        slug: 'dublin',
        name: 'Dublin',
        source_url: 'https://www.irishimmigration.ie/visa-decisions/',
        report_date: '2026-11-30',
        fetched_at: '2026-11-30T10:19:00.000Z',
        status: 'official'
      }]
    })
  );
  fs.writeFileSync(path.join(data, 'reports', 'index.json'), JSON.stringify({ offices: {} }));
  const file = path.join(dir, 'visa-decisions.html');
  fs.writeFileSync(file, html);
  return { dir, data, file };
}

function run(state, args) {
  return spawnSync(process.execPath, [TOOL, ...args], {
    cwd: ROOT,
    env: { ...process.env, SCRAPE_DATA_DIR: state.data },
    encoding: 'utf8'
  });
}

const read = (state, name) =>
  fs.readFileSync(path.join(state.data, name), 'utf8');

test('--saved-page without an office fails before writing anything', () => {
  const state = fixture();
  try {
    const before = read(state, 'data_manifest.json');
    const result = run(state, ['--saved-page', state.file, '--captured-at', CAPTURED_AT]);

    assert.equal(result.status, 1);
    assert.match(result.stderr, /needs --office/);
    assert.equal(read(state, 'data_manifest.json'), before);
  } finally {
    fs.rmSync(state.dir, { recursive: true, force: true });
  }
});

test('a challenge page fails without marking Dublin unavailable', () => {
  const state = fixture('<html><head><title>Just a moment...</title></head><body></body></html>');
  try {
    const manifestBefore = read(state, 'data_manifest.json');
    const snapshotBefore = read(state, 'embassy-dublin.json');
    const result = run(state, [
      '--office', 'dublin',
      '--saved-page', state.file,
      '--captured-at', CAPTURED_AT
    ]);

    assert.equal(result.status, 1);
    assert.equal(read(state, 'data_manifest.json'), manifestBefore, 'published health is untouched');
    assert.equal(read(state, 'embassy-dublin.json'), snapshotBefore, 'the snapshot is untouched');
  } finally {
    fs.rmSync(state.dir, { recursive: true, force: true });
  }
});

test('a saved page of the newest table page is accepted without shrinking the archive', () => {
  // The live table is a rolling page of its newest ten decisions against 120
  // stored rows. That is the normal shape of the source, not a broken capture:
  // the ten become the current list and every stored row stays in the archive.
  const state = fixture(PAGE, 120);
  try {
    const result = run(state, [
      '--office', 'dublin',
      '--saved-page', state.file,
      '--captured-at', CAPTURED_AT
    ]);

    assert.equal(result.status, 0, result.stderr);
    const office = JSON.parse(read(state, 'data_manifest.json')).offices[0];
    assert.equal(office.report_date, '2026-12-04');
    assert.equal(office.decisions, 10);
    const stored = JSON.parse(read(state, 'embassy-dublin.json'));
    assert.equal(stored.decisions.length, 130, 'the 120 stored rows are kept');
    assert.equal(
      stored.decisions.filter((row) => row.date === '2026-12-04').length,
      10,
      'the captured rows are dated by the capture',
    );
    assert.match(stored.note, /newest 10 rows; the tracker keeps 120 stored decisions/);
  } finally {
    fs.rmSync(state.dir, { recursive: true, force: true });
  }
});

test('a saved page that did not render is refused instead of shrinking the report', () => {
  const state = fixture(SHORT_PAGE, 120);
  try {
    const manifestBefore = read(state, 'data_manifest.json');
    const snapshotBefore = read(state, 'embassy-dublin.json');
    const result = run(state, [
      '--office', 'dublin',
      '--saved-page', state.file,
      '--captured-at', CAPTURED_AT
    ]);

    assert.equal(result.status, 1);
    assert.match(result.stderr, /returned 1 decision rows/);
    assert.equal(read(state, 'data_manifest.json'), manifestBefore, 'published health is untouched');
    assert.equal(read(state, 'embassy-dublin.json'), snapshotBefore, 'the snapshot is untouched');
    assert.equal(
      fs.existsSync(path.join(state.data, 'source-artifacts', 'dublin')),
      false,
      'a refused capture is not archived for the replay check',
    );
  } finally {
    fs.rmSync(state.dir, { recursive: true, force: true });
  }
});

test('--allow-smaller-capture accepts a table that really did collapse', () => {
  const state = fixture(COLLAPSED_PAGE, 120);
  try {
    const result = run(state, [
      '--office', 'dublin',
      '--saved-page', state.file,
      '--captured-at', CAPTURED_AT,
      '--allow-smaller-capture'
    ]);

    assert.equal(result.status, 0, result.stderr);
    const office = JSON.parse(read(state, 'data_manifest.json')).offices[0];
    assert.equal(office.report_date, '2026-12-04');
    assert.equal(office.decisions, 3);
    const stored = JSON.parse(read(state, 'embassy-dublin.json'));
    assert.equal(stored.decisions.length, 123, 'the stored archive is still kept');
  } finally {
    fs.rmSync(state.dir, { recursive: true, force: true });
  }
});

test('--allow-smaller-capture is accepted for a live read', () => {
  // The shrink guard covers every HTML snapshot, not just a saved page, so the
  // override has to be usable on a live run too. An unknown office fails before
  // any request, which is enough to prove the flag passes argument validation.
  const state = fixture();
  try {
    const result = run(state, ['--office', 'nowhere', '--allow-smaller-capture']);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Unknown office/);
    assert.doesNotMatch(result.stderr, /only applies with --saved-page/);
  } finally {
    fs.rmSync(state.dir, { recursive: true, force: true });
  }
});

test('a retry of the same saved page exits 0 and leaves the snapshot byte-identical', () => {
  const state = fixture();
  try {
    const args = ['--office', 'dublin', '--saved-page', state.file, '--captured-at', CAPTURED_AT];
    const first = run(state, args);
    assert.equal(first.status, 0, first.stderr);

    const snapshot = read(state, 'embassy-dublin.json');
    const manifest = JSON.parse(read(state, 'data_manifest.json'));
    assert.equal(manifest.offices.length, 1, 'a single-office run keeps the office in the manifest');
    assert.equal(manifest.offices[0].status, 'official');
    assert.equal(manifest.offices[0].capture_mode, 'saved-page');

    const second = run(state, args);
    assert.equal(second.status, 0, second.stderr);
    assert.match(second.stderr, /keeping the snapshot/);
    assert.equal(read(state, 'embassy-dublin.json'), snapshot);
    assert.equal(JSON.parse(read(state, 'data_manifest.json')).offices[0].status, 'official');
  } finally {
    fs.rmSync(state.dir, { recursive: true, force: true });
  }
});
