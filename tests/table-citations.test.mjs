import assert from 'node:assert/strict';
import { test } from 'node:test';

import { addTableCitations } from '../tools/build/table-citations.mjs';

test('every data table gets one citation snippet', () => {
  const html = [
    '<main>',
    '<table class="office-table stack-table"><tr><td>1</td></tr></table>',
    '<p>Between tables.</p>',
    '<table class="compare-table source-table"><tr><td>2</td></tr></table>',
    '</main>',
  ].join('\n');
  const first = addTableCitations(html);
  assert.equal(first.changed, 2);
  assert.equal((first.html.match(/class="table-cite"/g) || []).length, 2);
  assert.match(first.html, /Parth Soni/);
  assert.match(first.html, /\/data\.<\/p>/);

  const second = addTableCitations(first.html);
  assert.equal(second.changed, 0, 'a second build must not stack citations');
  assert.equal((second.html.match(/class="table-cite"/g) || []).length, 2);
});

test('a table that is not a data table is left alone', () => {
  const html = '<table class="layout"><tr><td>x</td></tr></table>';
  assert.equal(addTableCitations(html).changed, 0);
});
