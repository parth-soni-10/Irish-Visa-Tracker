/**
 * Decision alert runner.
 *
 *   node --test tests/alerts-run.test.mjs
 *
 * The runner is the only hourly job that mutates subscription state, so these
 * tests pin its contract: bad secrets are rejected, an unconfigured deployment
 * reports a clean 503 instead of throwing, and a configured run returns the
 * documented counters. A missing import used to throw a ReferenceError here,
 * which the router turned into an opaque 500 on every scheduled run.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import { buildDigestMessage, dueForDigest, handleAlertsRun, shouldSendDigest } from "../functions/_lib/http/alerts-run.js";

const ROOT = new URL("../", import.meta.url);
const SECRET = "test-cron-secret";

function stubDB(rows = []) {
  return {
    prepare() {
      const statement = {
        bind: () => statement,
        all: async () => ({ results: rows }),
        run: async () => ({ success: true }),
        first: async () => null,
      };
      return statement;
    },
  };
}

function pagedDB(rows = []) {
  return {
    prepare(sql) {
      const statement = {
        args: [],
        bind(...args) {
          statement.args = args;
          return statement;
        },
        async all() {
          if (/FROM telegram_subscriptions s/i.test(sql)) {
            const [limit, offset] = statement.args.map(Number);
            return { results: rows.slice(offset, offset + limit) };
          }
          if (/PRAGMA table_info/i.test(sql)) {
            return {
              results: [
                { name: 'immediate' },
                { name: 'digest_hour' },
                { name: 'digest_timezone' },
                { name: 'digest_started_at' }
              ]
            };
          }
          return { results: [] };
        },
        run: async () => ({ success: true }),
        first: async () => null,
      };
      return statement;
    },
  };
}

/** Serve data/*.json from disk so the runner never touches the network. */
function stubFetch() {
  const original = globalThis.fetch;
  globalThis.fetch = async (input) => {
    // The loader asks for root-relative asset paths, so resolve them against a
    // synthetic origin instead of requiring an absolute URL.
    const target = typeof input === "string" ? input : (input && input.url) || String(input);
    const url = new URL(target, "https://tracker.test");
    try {
      const body = await readFile(new URL("." + url.pathname, ROOT), "utf8");
      return new Response(body, { status: 200, headers: { "content-type": "application/json" } });
    } catch {
      return new Response("not found", { status: 404 });
    }
  };
  return () => {
    globalThis.fetch = original;
  };
}

function runRequest(secret = SECRET) {
  return new Request("https://tracker.test/api/alerts/run", {
    method: "POST",
    headers: { "X-Cron-Secret": secret },
  });
}

test("rejects a wrong cron secret (+2 more)", async () => {
  await (async () => {
  const response = await handleAlertsRun(runRequest("nope"), {
    ALERTS_CRON_SECRET: SECRET,
    DB: stubDB(),
  });
  assert.equal(response.status, 401);
})();
  await (async () => {
  const response = await handleAlertsRun(runRequest(), {
    ALERTS_CRON_SECRET: SECRET,
    DB: stubDB(),
  });
  assert.equal(response.status, 503);
  assert.match(await response.text(), /No alert delivery channel/);
})();
  await (async () => {
  const now = Date.parse("2026-11-17T12:00:00Z");
  assert.equal(dueForDigest(null, "off", now), false);
  assert.equal(dueForDigest(null, "daily", now), true);
  assert.equal(dueForDigest("2026-11-17T01:00:00Z", "daily", now), false);
  assert.equal(dueForDigest("2026-11-16T01:00:00Z", "daily", now), true);
  assert.equal(dueForDigest("2026-11-17T01:00:00Z", "weekly", now), false);
  assert.equal(dueForDigest("2026-11-10T12:00:00Z", "weekly", now), true);
})();
});

test("a query-string cron secret is rejected", async () => {
  const response = await handleAlertsRun(
    new Request('https://tracker.test/api/alerts/run?secret=' + encodeURIComponent(SECRET), { method: 'POST' }),
    { ALERTS_CRON_SECRET: SECRET, DB: stubDB() }
  );
  assert.equal(response.status, 401);
});

test("preferred hour and timezone gate the digest window (+2 more)", async () => {
  await (async () => {
  const lastSent = "2026-11-16T09:00:00Z";
  const dublinEarly = Date.parse("2026-11-17T08:30:00Z");
  const dublinOnTime = Date.parse("2026-11-17T09:00:00Z");
  assert.equal(
    dueForDigest(lastSent, "daily", dublinEarly, { hour: 9, timeZone: "Europe/Dublin" }),
    false,
    "08:30 in Dublin is before the preferred 09:00 hour"
  );
  assert.equal(
    dueForDigest(lastSent, "daily", dublinOnTime, { hour: 9, timeZone: "Europe/Dublin" }),
    true
  );

  // 13:00 UTC is 08:00 in New York during standard time.
  assert.equal(
    dueForDigest(lastSent, "daily", Date.parse("2026-11-17T13:00:00Z"), { hour: 9, timeZone: "America/New_York" }),
    false
  );
  assert.equal(
    dueForDigest(lastSent, "daily", Date.parse("2026-11-17T14:00:00Z"), { hour: 9, timeZone: "America/New_York" }),
    true
  );

  // Dublin is UTC+1 in July, so 08:00 UTC is 09:00 local and 07:30 UTC is 08:30.
  assert.equal(
    dueForDigest("2026-07-06T08:00:00Z", "daily", Date.parse("2026-07-07T07:30:00Z"), { hour: 9, timeZone: "Europe/Dublin" }),
    false
  );
  assert.equal(
    dueForDigest("2026-07-06T08:00:00Z", "daily", Date.parse("2026-07-07T08:00:00Z"), { hour: 9, timeZone: "Europe/Dublin" }),
    true
  );

  assert.equal(
    dueForDigest(null, "daily", Date.parse("2026-11-17T08:00:00Z"), { hour: 9, timeZone: "UTC" }),
    false,
    "a new digest waits for the preferred hour"
  );
  assert.equal(
    dueForDigest(null, "daily", Date.parse("2026-11-17T09:00:00Z"), { hour: 9, timeZone: "UTC" }),
    true
  );
})();
  await (async () => {
  assert.equal(shouldSendDigest("daily", 0), false);
  assert.equal(shouldSendDigest("daily", 1), true);
  assert.equal(shouldSendDigest("weekly", 0), true);
  assert.equal(shouldSendDigest("weekly", 2), true);
  assert.equal(shouldSendDigest("off", 1), false);
})();
  await (async () => {
  const message = buildDigestMessage([
    { application_number: "12345678", embassy: "new-delhi", decision: { decision: "Approved", date: "2026-11-16", report_date: "2026-11-16" } },
    { application_number: "87654321", embassy: "new-delhi", decision: null },
    { application_number: "11112222", embassy: "beijing", decision: null }
  ], { baseUrl: "https://tracker.test", now: new Date("2026-11-17T12:00:00Z") });
  assert.match(message, /3 tracked applications · 1 new decision/);
  assert.match(message, /New Delhi:/);
  assert.match(message, /12345678 — Approved/);
  assert.match(message, /No change for 1 other application/);
  assert.match(message, /No change for 1 other application: 87654321/);
  assert.match(message, /Beijing: no change \(1 application: 11112222\)/);
})();
});

test("a digest with no changes states that explicitly (+2 more)", async () => {
  await (async () => {
  const message = buildDigestMessage([
    { application_number: "12345678", embassy: "new-delhi", decision: null },
    { application_number: "87654321", embassy: "beijing", decision: null }
  ], { baseUrl: "https://tracker.test", now: new Date("2026-11-17T12:00:00Z") });
  assert.match(message, /2 tracked applications · 0 new decisions/);
  assert.match(message, /No new published decisions for your linked applications\./);
  assert.match(message, /New Delhi: no change \(1 application: 12345678\)/);
  assert.match(message, /Beijing: no change \(1 application: 87654321\)/);
})();
  await (async () => {
  const restore = stubFetch();
  try {
    const response = await handleAlertsRun(runRequest(), {
      ALERTS_CRON_SECRET: SECRET,
      DB: stubDB(),
      TELEGRAM_BOT_TOKEN: "123456:test-token",
    });
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.ok, true);
    assert.equal(body.checked, 0);
    assert.equal(body.sent, 0);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
  } finally {
    restore();
  }
})();
  await (async () => {
  const rows = Array.from({ length: 501 }, (_, index) => ({
    id: index + 1,
    chat_id: "123456789",
    application_number: "900000" + String(index).padStart(3, "0"),
    embassy: "new-delhi",
    last_alert_sent: null,
    immediate: 1,
    digest_frequency: "off",
    last_digest_sent: null,
    digest_started_at: null,
    digest_hour: 9,
    digest_timezone: "UTC",
  }));
  const restore = stubFetch();
  try {
    const response = await handleAlertsRun(runRequest(), {
      ALERTS_CRON_SECRET: SECRET,
      DB: pagedDB(rows),
      TELEGRAM_BOT_TOKEN: "123456:test-token",
    });
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.telegram_checked, 501);
    assert.equal(body.checked, 501);
  } finally {
    restore();
  }
})();
});

test("does not alert for an existing decision already stored as the link baseline (+2 more)", async () => {
  await (async () => {
  const rows = [{
    id: 1,
    chat_id: "123456789",
    application_number: "85444062",
    embassy: "new-delhi",
    last_alert_sent: "2026-11-16",
    immediate: 1,
    digest_frequency: "off",
    last_digest_sent: null,
    digest_started_at: null,
    digest_hour: 9,
    digest_timezone: "UTC",
  }];
  const restore = stubFetch();
  try {
    const response = await handleAlertsRun(runRequest(), {
      ALERTS_CRON_SECRET: SECRET,
      DB: pagedDB(rows),
      TELEGRAM_BOT_TOKEN: "123456:test-token",
    });
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.telegram_checked, 1);
    assert.equal(body.telegram_sent, 0);
    assert.equal(body.sent, 0);
  } finally {
    restore();
  }
})();
  await (async () => {
  const rows = [{
    id: 1,
    chat_id: "123456789",
    application_number: "85444062",
    embassy: "new-delhi",
    last_alert_sent: "2026-11-16",
    immediate: 1,
    digest_frequency: "weekly",
    last_digest_sent: null,
    digest_started_at: "2026-11-01T00:00:00.000Z",
    digest_hour: 9,
    digest_timezone: "UTC",
  }];
  const restore = stubFetch();
  try {
    const response = await handleAlertsRun(runRequest(), {
      ALERTS_CRON_SECRET: SECRET,
      DB: pagedDB(rows),
      TELEGRAM_BOT_TOKEN: "123456:test-token",
    });
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.digest_checked, 0);
    assert.equal(body.digest_sent, 0);
  } finally {
    restore();
  }
})();
  await (async () => {
  const row = {
    id: 1,
    chat_id: "123456789",
    application_number: "85444062",
    embassy: "new-delhi",
    last_alert_sent: null,
    immediate: 1,
    digest_frequency: "off",
    last_digest_sent: null,
    digest_started_at: null,
    digest_hour: 9,
    digest_timezone: "UTC",
  };
  const events = [];
  const updates = [];
  const db = {
    prepare(sql) {
      const statement = {
        args: [],
        bind(...args) { statement.args = args; return statement; },
        async all() {
          if (/FROM telegram_subscriptions s/i.test(sql)) return { results: [row] };
          if (/PRAGMA table_info/i.test(sql)) {
            return { results: [{ name: 'immediate' }, { name: 'digest_hour' }, { name: 'digest_timezone' }, { name: 'digest_started_at' }, { name: 'first_alert_sent' }] };
          }
          return { results: [] };
        },
        async first() { return null; },
        async run() {
          if (/INSERT INTO conversion_events/.test(sql)) events.push(statement.args);
          if (/UPDATE telegram_subscriptions SET active = 0 WHERE id = \?/.test(sql)) updates.push(statement.args);
          return { success: true };
        },
      };
      return statement;
    },
  };
  const restore = stubFetch();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = new URL(typeof input === "string" ? input : input.url, "https://tracker.test");
    if (url.hostname === "api.telegram.org") {
      return new Response(JSON.stringify({ ok: false, description: "Forbidden: bot was blocked by the user" }), { status: 403 });
    }
    return originalFetch(input);
  };
  try {
    const response = await handleAlertsRun(runRequest(), {
      ALERTS_CRON_SECRET: SECRET,
      DB: db,
      TELEGRAM_BOT_TOKEN: "123456:test-token",
    });
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.failed, 1);
    assert.deepEqual(events[0], ['alert_delivery_failed', 'telegram', null, null, 'new-delhi', null]);
    assert.deepEqual(updates[0], [1]);
  } finally {
    globalThis.fetch = originalFetch;
    restore();
  }
})();
});
