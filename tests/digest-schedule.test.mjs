/**
 * Digest schedule safety.
 *
 *   node --test tests/digest-schedule.test.mjs
 *
 * The digest workflow runs from its monthly cron, a next-day retry and every
 * scrape run, so the endpoint must announce a month at most once. Without this
 * guard a fallback trigger would post the monthly report again.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { handleReports } from '../functions/_lib/content/reports.js';

/** D1 stand-in: `announced` lists the months already in digest_broadcasts. */
function stubDB({ announced = [] } = {}) {
  return {
    prepare(sql) {
      const statement = {
        bind: () => statement,
        all: async () => ({ results: [] }),
        first: async () => (String(sql).includes('digest_broadcasts') && announced.length
          ? { month: announced[0] }
          : null),
        run: async () => ({ success: true })
      };
      return statement;
    }
  };
}

function previewRequest(secret) {
  const options = { method: 'GET' };
  if (secret !== undefined) options.headers = { 'X-Cron-Secret': secret };
  return new Request('https://tracker.test/api/digest/preview?month=2026-10', options);
}

function sendRequest(secret) {
  return new Request('https://tracker.test/api/digest/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Cron-Secret': secret },
    body: JSON.stringify({ month: '2026-10' })
  });
}

test("digest preview rejects a missing or wrong cron secret", async () => {
  await (async () => {
  const response = await handleReports(previewRequest(), {
    DB: stubDB(),
    SCRAPER_CRON_SECRET: 'right'
  });
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error, 'Unauthorized');
})();
  await (async () => {
  const response = await handleReports(previewRequest('wrong'), {
    DB: stubDB(),
    SCRAPER_CRON_SECRET: 'right'
  });
  assert.equal(response.status, 401);
})();
});

test("digest rejects a wrong cron secret (+2 more)", async () => {
  await (async () => {
  const response = await handleReports(sendRequest('wrong'), {
    DB: stubDB(),
    SCRAPER_CRON_SECRET: 'right'
  });
  assert.equal(response.status, 401);
})();
  await (async () => {
  const response = await handleReports(sendRequest('secret'), {
    DB: stubDB(),
    SCRAPER_CRON_SECRET: 'secret'
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.success, true);
  assert.equal(body.sent, 0);
  assert.equal(body.skipped, 'telegram_channel_not_configured');
})();
  await (async () => {
  const response = await handleReports(sendRequest('secret'), {
    DB: stubDB({ announced: ['2026-10'] }),
    SCRAPER_CRON_SECRET: 'secret',
    TELEGRAM_BOT_TOKEN: 'bot-token',
    TELEGRAM_CHANNEL_ID: '-1001234567890'
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.success, true);
  assert.equal(body.sent, 0);
  assert.equal(body.skipped, 'already_sent_this_month');
})();
});

test('a query-string cron secret is rejected by preview and send', async () => {
  const preview = await handleReports(
    new Request('https://tracker.test/api/digest/preview?month=2026-10&secret=right', { method: 'GET' }),
    { DB: stubDB(), SCRAPER_CRON_SECRET: 'right' }
  );
  assert.equal(preview.status, 401);
  const send = await handleReports(
    new Request('https://tracker.test/api/digest/send?secret=right', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ month: '2026-10' })
    }),
    { DB: stubDB(), SCRAPER_CRON_SECRET: 'right' }
  );
  assert.equal(send.status, 401);
});

test("digest accepts the alerts cron secret when the scraper secret is unset (+1 more)", async () => {
  await (async () => {
  const response = await handleReports(previewRequest('alerts-only'), {
    DB: stubDB(),
    ALERTS_CRON_SECRET: 'alerts-only'
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).success, true);
})();
  await (async () => {
  const response = await handleReports(sendRequest('alerts-only'), {
    DB: stubDB(),
    ALERTS_CRON_SECRET: 'alerts-only'
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.success, true);
  assert.equal(body.skipped, 'telegram_channel_not_configured');
})();
  await (async () => {
  const db = {
    prepare(sql) {
      const statement = {
        bind: () => statement,
        all: async () => /FROM conversion_events/.test(String(sql))
          ? {
              results: [
                { event: 'application_search', device: 'mobile', n: 4 },
                { event: 'application_search', device: 'desktop', n: 2 },
                { event: 'alert_cta_view', device: 'mobile', n: 1 }
              ]
            }
          : { results: [] },
        first: async () => null,
        run: async () => ({ success: true })
      };
      return statement;
    }
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response('not found', { status: 404 });
  try {
    const response = await handleReports(previewRequest('secret'), {
      DB: db,
      SCRAPER_CRON_SECRET: 'secret',
      APP_BASE_URL: 'https://tracker.test'
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.success, true);
    // The funnel summary data stays available to callers; only the digest
    // message stops rendering the "Alert funnel" line.
    assert.equal(body.funnel.text, 'searches 6 (4/2), alert views 1 (1/0)');
    assert.equal(body.text.includes('Alert funnel'), false);
    assert.ok(body.text.endsWith('Full report: https://tracker.test/monthly-report?month=2026-10'));
  } finally {
    globalThis.fetch = originalFetch;
  }
})();
});
