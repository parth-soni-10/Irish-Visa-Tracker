import assert from 'node:assert/strict';
import { test } from 'node:test';

import { mapRows, suggestPage } from '../tools/query-page-map.mjs';

test('office and country queries map to the responsible office page', () => {
  assert.equal(suggestPage('new delhi visa decision').page, '/new-delhi-visa-decisions');
  assert.equal(suggestPage('Nigeria visa approval').page, '/abuja-visa-decisions');
  assert.equal(suggestPage('Beijing Ireland visa').page, '/beijing-visa-decisions');
});

test('specific intent wins over a generic office page', () => {
  assert.equal(suggestPage('stamp 1G processing time').page, '/stamp-1g-processing-dates');
  assert.equal(suggestPage('which Irish visa office processed my application').page, '/find-my-office');
  assert.equal(suggestPage('Irish visa decision today').page, '/irish-visa-decisions-today');
  assert.equal(suggestPage('Ireland vfs tracking').page, '/vfs-tracking');
  assert.equal(suggestPage('Ireland data status last updated').page, '/status');
});

test('unrecognised queries stay on the homepage', () => {
  assert.deepEqual(suggestPage('ireland visa'), { page: '/', reason: 'General tracker intent' });
});

test('the map keeps the Search Console metrics and groups by suggested page', () => {
  const rows = mapRows([
    { query: 'new delhi visa decision', clicks: 2, impressions: 100, ctr: 2, position: 8 },
    { query: 'stamp 1G processing time', clicks: 1, impressions: 50, ctr: 2, position: 6 }
  ]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].suggestedPage, '/new-delhi-visa-decisions');
  assert.equal(rows[1].suggestedPage, '/stamp-1g-processing-dates');
  assert.equal(rows[0].impressions, 100);
});
