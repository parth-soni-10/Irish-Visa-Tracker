import assert from 'node:assert/strict';
import { test } from 'node:test';

import { evaluateFunnel, formatFunnelAlert } from '../tools/funnel-alert.mjs';

test('a quiet funnel window is a skip, not an alert', () => {
  const result = evaluateFunnel({ health: { eventTotal: 0, sessionCoverage: 0, flags: [] } });
  assert.equal(result.alert, false);
  assert.equal(result.reason, 'no-events');
  assert.equal(formatFunnelAlert(result), '');
});

test('events without a homepage view fail the runtime check', () => {
  const result = evaluateFunnel({
    health: {
      eventTotal: 50,
      sessionCoverage: 90,
      eventsPerSession: 3,
      flags: ['homepage_view is zero while other events exist']
    }
  });
  assert.equal(result.alert, true);
  assert.match(formatFunnelAlert(result), /homepage_view is zero/);
});

test('low page-session coverage is ignored below the event threshold', () => {
  const result = evaluateFunnel({
    health: { eventTotal: 1, sessionCoverage: 0, eventsPerSession: 1, flags: [] }
  });
  assert.equal(result.alert, false);
  assert.equal(result.reason, 'healthy');
  assert.equal(formatFunnelAlert(result), '');
});

test('old events do not create a coverage alarm before new client events exist', () => {
  const result = evaluateFunnel({
    health: {
      eventTotal: 120,
      clientEvents: 4,
      coverageMeetsMinimum: false,
      sessionCoverage: 0,
      eventsPerSession: 15,
      flags: []
    }
  });
  assert.equal(result.alert, false);
  assert.equal(result.reason, 'healthy');
});

test('low page-session coverage fails once there is enough volume', () => {
  const result = evaluateFunnel({
    health: { eventTotal: 100, sessionCoverage: 25, eventsPerSession: 5, flags: [] }
  });
  assert.equal(result.alert, true);
  assert.match(result.flags.join(' '), /below 50%/);
});

test('a healthy funnel window has no alert text', () => {
  const result = evaluateFunnel({
    health: { eventTotal: 100, sessionCoverage: 82.5, eventsPerSession: 3.2, flags: [] }
  });
  assert.equal(result.alert, false);
  assert.equal(result.reason, 'healthy');
  assert.equal(formatFunnelAlert(result), '');
});
