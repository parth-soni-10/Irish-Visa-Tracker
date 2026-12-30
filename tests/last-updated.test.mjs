import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import {
  contentForOffices,
  contentHash,
  nextStampState,
  readStampState,
} from '../tools/lib/last-updated.mjs';

function sampleOffices() {
  return [
    {
      slug: 'new-delhi',
      report_date: '2026-12-10',
      official_data_through: '2026-12-10',
      observed_data_through: '2026-12-11',
      decisions: 2,
      approved: 1,
      refused: 1,
      rows: [
        ['2026-12-10', '48850812', 'Approved'],
        ['2026-12-09', '48850811', 'Refused'],
      ],
    },
    {
      slug: 'dublin',
      report_date: '2026-12-09',
      official_data_through: '2026-12-09',
      observed_data_through: '2026-12-09',
      decisions: 10,
      approved: 2,
      refused: 8,
      rows: [
        { date: '2026-12-09', number: '60055312', decision: 'Approved' },
        { date: '2026-12-08', number: '60055311', decision: 'Refused' },
      ],
    },
  ];
}

const STATIC_NOW = '2026-12-12T09:00:00.000Z';
const OLD_CHECKED = '2026-12-11T08:46:26.910Z';

function oldState() {
  const content = contentForOffices(sampleOffices());
  return {
    content_hash: contentHash(content),
    report: content.report,
    checked: OLD_CHECKED,
  };
}

test('an unchanged report keeps its last-updated stamp', () => {
  const offices = sampleOffices();
  // A new run can reverse an export without changing a single decision.
  offices.forEach((office) => office.rows.reverse());

  const next = nextStampState(oldState(), contentForOffices(offices), STATIC_NOW);

  assert.equal(next.report, '2026-12-10');
  assert.equal(next.content_hash, oldState().content_hash);
  assert.equal(next.checked, OLD_CHECKED);
});

test('a changed figure moves the last-updated stamp', () => {
  const offices = sampleOffices();
  offices[1].decisions = 11;
  offices[1].rows.push({ date: '2026-12-10', number: '60055313', decision: 'Approved' });

  const next = nextStampState(oldState(), contentForOffices(offices), STATIC_NOW);

  assert.notEqual(next.content_hash, oldState().content_hash);
  assert.equal(next.report, '2026-12-10');
  assert.equal(next.checked, STATIC_NOW);
});

test('the built and source home, office and data pages carry the content-hash stamp, not a run time', () => {
  const state = readStampState();
  assert.ok(state, 'data/last-updated.json must exist');
  const stamp = /<p class="iv-stamp"[^>]*>[\s\S]*?<time datetime="([^"]+)">[\s\S]*?checked <time datetime="([^"]+)"/i;
  const pages = [
    'index.html',
    'data.html',
    'data-study.html',
    'new-delhi-visa-decisions.html',
    'beijing-visa-decisions.html',
    'abu-dhabi-visa-decisions.html',
    'abuja-visa-decisions.html',
    'ankara-visa-decisions.html',
    'dublin-visa-decisions.html',
  ];
  for (const file of pages) {
    for (const root of ['.pages-dist', '.']) {
      const page = fs.readFileSync(path.join(root, file), 'utf8');
      const match = stamp.exec(page);
      assert.ok(match, `${root}/${file} must carry the shared stamp`);
      assert.equal(match[1], state.report, `${root}/${file}: stamp report date is stale`);
      assert.equal(match[2], state.checked, `${root}/${file}: stamp checked time is stale`);
    }
  }
});
