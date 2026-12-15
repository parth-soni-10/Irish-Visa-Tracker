import assert from 'node:assert/strict';
import { test } from 'node:test';

import { renderStatus, summariseOutreach } from '../tools/data/outreach-status.mjs';

const DATA = {
  checkedOn: '2026-12-05',
  targets: [
    { name: 'UCD', kind: 'university', status: 'not_contacted' },
    { name: 'Solicitor', kind: 'solicitor', status: 'draft', followUpOn: '2026-12-01' },
    { name: 'Forum', kind: 'community', status: 'replied' },
  ],
};

test('outreach status counts tracks and flags a due follow-up', () => {
  const report = summariseOutreach(DATA, '2026-12-05');
  assert.equal(report.total, 3);
  assert.equal(report.byKind.university, 1);
  assert.equal(report.byKind.solicitor, 1);
  assert.equal(report.byKind.community, 1);
  assert.equal(report.byStatus.replied, 1);
  assert.equal(report.due.length, 1);
  assert.deepEqual(report.notContacted, ['UCD']);
  const markdown = renderStatus(report);
  assert.match(markdown, /## By track/);
  assert.match(markdown, /A draft is not a sent email/);
});
