/**
 * Telegram channel announcements for new official files.
 *
 *   node --test tests/telegram-broadcast.test.mjs
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildAnnouncement, handleTelegramBroadcast, isAnnouncementKnown } from '../functions/_lib/telegram/telegram-broadcast.js';

const entry = {
  office_name: 'New Delhi',
  report_date: '2026-11-16',
  decisions: 43152,
  approved: 36357,
  refused: 6795,
  added: 120,
  removed: 2,
  corrections: 1,
  source_file: 'https://example.test/new-delhi.csv'
};

test("announcement names the office, report facts and official source (+2 more)", async () => {
  await (async () => {
  const message = buildAnnouncement(entry, 'https://tracker.test/');
  assert.match(message, /New official file — New Delhi/);
  assert.match(message, /16 November 2026/);
  assert.match(message, /43,152 decisions/);
  assert.match(message, /Added since previous report: 120/);
  assert.match(message, /Official file: https:\/\/example\.test\/new-delhi\.csv/);
  assert.match(message, /Tracker: https:\/\/tracker\.test\/status#office-coverage/);
})();
  await (async () => {
  const response = await handleTelegramBroadcast(
    new Request('https://tracker.test/api/telegram/broadcast', {
      method: 'POST',
      headers: { 'X-Cron-Secret': 'wrong' }
    }),
    { ALERTS_CRON_SECRET: 'right', DB: {} }
  );
  assert.equal(response.status, 401);
})();
  await (async () => {
  const response = await handleTelegramBroadcast(
    new Request('https://tracker.test/api/telegram/broadcast', {
      method: 'POST',
      headers: { 'X-Cron-Secret': 'right' }
    }),
    {
      ALERTS_CRON_SECRET: 'right',
      TELEGRAM_BOT_TOKEN: '123:abc',
      DB: {}
    }
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.skipped, 'telegram_channel_not_configured');
  assert.equal(body.sent, 0);
})();
});

test('a query-string cron secret is rejected', async () => {
  const response = await handleTelegramBroadcast(
    new Request('https://tracker.test/api/telegram/broadcast?secret=right', { method: 'POST' }),
    { ALERTS_CRON_SECRET: 'right', DB: {} }
  );
  assert.equal(response.status, 401);
});

test('a page-only snapshot is announced as an official page', () => {
  const message = buildAnnouncement({
    office_name: 'Dublin',
    report_date: '2026-11-30',
    decisions: 4848,
    approved: 2985,
    refused: 1863,
    source_file: '',
    source_page: 'https://www.irishimmigration.ie/visa-decisions/'
  }, 'https://tracker.test');
  assert.match(message, /New official snapshot — Dublin/);
  assert.match(message, /Official page: https:\/\/www\.irishimmigration\.ie\/visa-decisions\//);
  assert.doesNotMatch(message, /Official file:/);
});

test('a legacy dated page id still counts as the announced snapshot', () => {
  const announced = new Set(['dublin:2026-11-30:bcefedf1']);
  assert.equal(
    isAnnouncementKnown(
      { id: 'dublin:bcefedf1', office: 'dublin', checksum: 'bcefedf1', source_file: '' },
      announced
    ),
    true
  );
  assert.equal(
    isAnnouncementKnown(
      { id: 'dublin:other', office: 'dublin', checksum: 'other', source_file: '' },
      announced
    ),
    false
  );
  assert.equal(
    isAnnouncementKnown(
      { id: 'new-delhi:x', office: 'new-delhi', checksum: 'bcefedf1', source_file: 'https://example.test/file.ods' },
      announced
    ),
    false,
    'a file entry must match its own id only'
  );
});
