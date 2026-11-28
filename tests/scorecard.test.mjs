import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildScorecard, quarterOf } from '../tools/scorecard.mjs';

test('quarter labels use the UTC calendar quarter', () => {
  assert.equal(quarterOf(new Date('2026-01-01T00:00:00Z')).label, '2026-Q1');
  assert.equal(quarterOf(new Date('2026-11-28T00:00:00Z')).label, '2026-Q4');
});

test('the scorecard reports indexed URLs and leaves absent funnel data unmeasured', () => {
  const { body } = buildScorecard({
    coverage: {
      gsc: {
        priorityUrls: [
          { url: '/', coverageState: 'Submitted and indexed' },
          { url: '/today', coverageState: 'URL is unknown to Google' }
        ],
        sitemaps: [{ path: '/sitemap.xml', errors: 0 }]
      },
      cloudflare: {
        traffic: { humanPageviews: 1000, subpagePageviews: 70 },
        web_vitals: [{ device: 'mobile', lcp_ms: 950, samples: 100 }]
      }
    },
    now: new Date('2026-11-28T00:00:00Z')
  });
  assert.match(body, /1\/2/);
  assert.match(body, /7%/);
  assert.match(body, /950 ms/);
  assert.match(body, /Search start → valid search \| Not measured/);
  assert.match(body, /Adding another content page would not change that/);
});

test('a funnel export produces completion and alert rates', () => {
  const { body } = buildScorecard({
    coverage: { gsc: { priorityUrls: [], sitemaps: [] } },
    funnel: { events: { search_started: 200, application_search: 100, alert_telegram_click: 10 } },
    now: new Date('2026-11-28T00:00:00Z')
  });
  assert.match(body, /50%/);
  assert.match(body, /10%/);
});
