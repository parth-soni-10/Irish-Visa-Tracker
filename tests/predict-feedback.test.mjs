import assert from 'node:assert/strict';
import { test } from 'node:test';

import { onRequestGet, onRequestPost } from '../functions/api/predict-feedback.js';

function calibrationDB() {
  return {
    prepare(sql) {
      const statement = {
        bind() { return statement; },
        async run() { return { success: true }; },
        async first() {
          if (/COUNT\(\*\) AS samples/.test(sql)) {
            return {
              samples: 0,
              baseline_mae: null,
              within_14_day_share: null,
              first_at: null,
              last_at: null
            };
          }
          return null;
        }
      };
      return statement;
    }
  };
}

test('retired calibration POST returns 410 and stores nothing', async () => {
  const response = await onRequestPost({
    request: new Request('https://tracker.test/api/predict/feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        embassy: 'new-delhi',
        visa_type: 'visit',
        application_date: '2026-01-01',
        decision_date: '2026-02-01'
      })
    }),
    env: { DB: calibrationDB() }
  });
  assert.equal(response.status, 410);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  const body = await response.json();
  assert.match(body.error, /Calibration feedback is closed/);
  assert.match(body.error, /\/accuracy/);
});

test('calibration GET still reports the published gate', async () => {
  const response = await onRequestGet({ env: { DB: calibrationDB() } });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.equal(body.calibration.samples, 0);
  assert.equal(body.calibration.meets_minimum_samples, false);
  assert.equal(body.calibration.available, true);
});
