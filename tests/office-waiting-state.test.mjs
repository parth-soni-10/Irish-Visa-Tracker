import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { longDate } from '../tools/data/freshness.mjs';
import { officeWaitingStateHTML } from '../tools/build/freshness-ui.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => readFile(path.join(ROOT, file), 'utf8');

test('the waiting line states the last real date and links the official source', () => {
  assert.equal(officeWaitingStateHTML({
    name: 'Ankara',
    reportDate: '2026-12-13',
    overdue: false,
    sourceUrl: 'https://www.ireland.ie/en/turkiye/ankara/services/visas/weekly-decision-report/',
  }), '');

  const html = officeWaitingStateHTML({
    name: 'Ankara',
    reportDate: '2026-12-13',
    overdue: true,
    sourceUrl: 'https://www.ireland.ie/en/turkiye/ankara/services/visas/weekly-decision-report/',
  });
  assert.match(html, /the official Ankara file has not been updated since 13 December 2026/);
  assert.match(html, /The last real date is 13 December 2026\./);
  assert.match(html, /href="https:\/\/www\.ireland\.ie\/en\/turkiye\/ankara\/services\/visas\/weekly-decision-report\/"/);
  assert.match(html, /official Ankara page/);
  assert.doesNotMatch(html, /%|expected|estimate/i);
});

test('late offices show the waiting line and other offices do not', async () => {
  const freshness = JSON.parse(await read('data/freshness.json'));
  const manifest = JSON.parse(await read('data/data_manifest.json'));
  const overdue = freshness.offices.filter((office) => office.overdue);
  assert.ok(overdue.length > 0, 'expected at least one late office in freshness.json');

  for (const office of freshness.offices) {
    const html = await read(`${office.slug}-visa-decisions.html`);
    const block = html.match(new RegExp(`<div data-office-waiting="${office.slug}">([\\s\\S]*?)<\\/div>`))?.[1] || '';
    if (!office.overdue) {
      assert.equal(block.trim(), '', `${office.slug}: non-late office shows a waiting line`);
      continue;
    }
    const date = longDate(office.report_date);
    const record = manifest.offices.find((item) => item.slug === office.slug);
    assert.ok(record?.source_url, `${office.slug}: manifest has no official source URL`);
    assert.ok(block.includes(`the official ${office.name} file has not been updated since ${date}`), `${office.slug}: waiting line lacks the last real date`);
    assert.ok(block.includes(`The last real date is ${date}.`), `${office.slug}: waiting line does not show the last real date`);
    assert.ok(block.includes(`href="${record.source_url}"`), `${office.slug}: waiting line does not link the official source`);
    assert.doesNotMatch(block, /%/, `${office.slug}: waiting line shows a percentage`);
  }
});
