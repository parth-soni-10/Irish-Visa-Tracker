/**
 * Operator notifications for suggestions and data-error reports.
 *
 *   node --test tests/feedback-notify.test.mjs
 *
 * Pins the three things that can fail silently: the DM body, the daily ceiling
 * (rows keep arriving, messages stop), and the /notify gate (the bot is public,
 * so an ungated command would hand complaint text to any stranger).
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  DAILY_DM_CEILING,
  feedbackMessage,
  notifyFeedback
} from '../functions/feedback-notify.js';
import {
  FEEDBACK_RETENTION_DAYS,
  pruneOldFeedbackRows
} from '../functions/submission-retention.js';
import { handleTelegramWebhook } from '../functions/telegram.js';
import router from '../functions/_router.js';

const WEBHOOK_SECRET = 'hook-secret';
const OPERATOR_CODE = 'operator-code';

/* ------------------------------------------------------------------ fixtures */

function makeDb({ notifyChats = [], rateCounts = () => 1 } = {}) {
  const chats = new Set(notifyChats.map(String));
  const inserts = [];
  const deletes = [];
  let nextId = 77;
  const db = {
    prepare(sql) {
      const statement = {
        sql,
        args: [],
        bind(...args) {
          statement.args = args;
          return statement;
        },
        async run() {
          if (/INSERT INTO submissions/i.test(sql)) {
            inserts.push(statement.args);
            return { success: true, meta: { last_row_id: nextId++ } };
          }
          if (/INSERT INTO feedback_notify_chats/i.test(sql)) {
            chats.add(String(statement.args[0]));
            return { success: true };
          }
          if (/DELETE FROM feedback_notify_chats/i.test(sql)) {
            chats.delete(String(statement.args[0]));
            return { success: true };
          }
          if (/DELETE FROM submissions/i.test(sql)) {
            deletes.push({ sql, args: statement.args });
            return { meta: { changes: 3 } };
          }
          return { success: true };
        },
        async first() {
          if (/SELECT COUNT\(\*\) AS expired_rows FROM submissions/i.test(sql)) return { expired_rows: 3 };
          if (/RETURNING count/i.test(sql)) return { count: rateCounts(statement.args[0]) };
          return null;
        },
        async all() {
          if (/FROM feedback_notify_chats/i.test(sql)) {
            return { results: [...chats].map((chat_id) => ({ chat_id })) };
          }
          return { results: [] };
        }
      };
      return statement;
    },
    batch: async () => []
  };
  return { db, chats, deletes, inserts };
}

function stubTelegram() {
  const original = globalThis.fetch;
  const sent = [];
  globalThis.fetch = async (url, options = {}) => {
    const body = options.body ? JSON.parse(options.body) : {};
    if (String(url).endsWith('/sendMessage')) {
      sent.push(body);
      return new Response(JSON.stringify({ ok: true, result: { message_id: sent.length } }), { status: 200 });
    }
    return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 });
  };
  return {
    sent,
    restore() {
      globalThis.fetch = original;
    }
  };
}

function webhookRequest(chatId, text) {
  return new Request('https://tracker.test/api/telegram/webhook', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Telegram-Bot-Api-Secret-Token': WEBHOOK_SECRET
    },
    body: JSON.stringify({
      update_id: 1,
      message: { message_id: 1, date: 0, chat: { id: chatId, type: 'private' }, text }
    })
  });
}

function telegramEnv(db, extra = {}) {
  return {
    DB: db,
    TELEGRAM_BOT_TOKEN: '123:abc',
    TELEGRAM_WEBHOOK_SECRET: WEBHOOK_SECRET,
    FEEDBACK_NOTIFY_SECRET: OPERATOR_CODE,
    ...extra
  };
}

function suggestionBody(overrides = {}) {
  return new URLSearchParams({
    'form-name': 'suggestions',
    name: 'Test Visitor',
    suggestion: 'Please add a CSV export of the decision rows.',
    ...overrides
  }).toString();
}

function postForm(body, headers = {}) {
  return new Request('https://tracker.test/contact', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
      ...headers
    },
    body
  });
}

/* ------------------------------------------------------------- message body */

test('a suggestion DM names the sender and quotes the message (+4 more)', async () => {
  await (async () => {
    const text = feedbackMessage({
      formName: 'suggestions',
      fields: { name: 'Amy', email: 'amy@example.com', suggestion: 'Add a CSV export.' },
      rowId: 142,
      at: new Date('2026-11-30T10:42:00Z')
    });
    assert.match(text, /^New suggestion #142/);
    assert.match(text, /From: Amy/);
    assert.match(text, /Reply to: amy@example\.com/);
    assert.match(text, /2026-11-30 10:42 UTC/);
    assert.match(text, /Add a CSV export\./);
  })();

  await (async () => {
    const text = feedbackMessage({
      formName: 'suggestions',
      fields: { name: 'Amy', suggestion: 'No address given.' }
    });
    assert.doesNotMatch(text, /Reply to:/);
    assert.match(text, /^New suggestion\n/);
  })();

  await (async () => {
    const text = feedbackMessage({
      formName: 'corrections',
      fields: {
        name: 'Reporter',
        office: 'new-delhi',
        report_date: '2026-11-10',
        issue: 'wrong_decision',
        details: 'This row shows Approved in the official file.'
      }
    });
    assert.match(text, /^New data-error report/);
    assert.match(text, /Report: new-delhi · 2026-11-10/);
    assert.match(text, /Issue: wrong_decision/);
  })();

  await (async () => {
    const complaint = feedbackMessage({
      formName: 'feedback',
      fields: { topic: 'complaint', name: 'Amy', message: 'The status page is stale.' }
    });
    assert.match(complaint, /^New complaint/);
    assert.match(complaint, /The status page is stale\./);

    const suggestion = feedbackMessage({
      formName: 'feedback',
      fields: { topic: 'suggestion', name: 'Amy', message: 'Add a filter.' }
    });
    assert.match(suggestion, /^New suggestion\n/);
  })();

  await (async () => {
    const text = feedbackMessage({
      formName: 'suggestions',
      fields: { name: 'Amy', suggestion: 'x'.repeat(4000) }
    });
    assert.ok(text.length < 1400, 'long messages are clipped for Telegram');
    assert.match(text, /…/);
  })();
});

/* -------------------------------------------------------------- retention */

test('week-old suggestions and corrections are deleted; timelines are not', async () => {
  assert.equal(FEEDBACK_RETENTION_DAYS, 7);
  const { db, deletes } = makeDb();
  const pruned = await pruneOldFeedbackRows(telegramEnv(db));

  assert.deepEqual(pruned, { found: 3, deleted: 3, ok: true });
  assert.equal(deletes.length, 1);
  assert.match(deletes[0].sql, /DELETE FROM submissions/i);
  assert.match(deletes[0].sql, /'suggestions', 'corrections', 'feedback'/);
  assert.doesNotMatch(deletes[0].sql, /timelines/i);
  assert.deepEqual(deletes[0].args, ['-7 days']);
});

test('a form retention delete with no count, or a short delete, is not ok', async () => {
  const dbWith = (run) => ({
    prepare(sql) {
      return {
        sql,
        bind() { return this; },
        async first() { return { expired_rows: 3 }; },
        async run() { return run(sql); }
      };
    }
  });

  assert.deepEqual(
    await pruneOldFeedbackRows({ DB: dbWith(() => ({ success: true })) }),
    { found: 3, deleted: null, ok: false }
  );
  assert.deepEqual(
    await pruneOldFeedbackRows({ DB: dbWith(() => ({ meta: { changes: 0 } })) }),
    { found: 3, deleted: 0, ok: false }
  );
});

/* ---------------------------------------------------------------- ceiling */

test('the daily ceiling stops DMs but not the stored row (+2 more)', async () => {
  await (async () => {
    const { db } = makeDb({ notifyChats: ['123456789'] });
    const stub = stubTelegram();
    try {
      const result = await notifyFeedback(telegramEnv(db), {
        formName: 'suggestions',
        fields: { name: 'Amy', suggestion: 'Add CSV.' },
        rowId: 1
      });
      assert.equal(result.sent, 1);
      assert.equal(stub.sent.length, 1);
      assert.equal(stub.sent[0].chat_id, '123456789');
      assert.match(stub.sent[0].text, /New suggestion #1/);
    } finally {
      stub.restore();
    }
  })();

  await (async () => {
    const { db } = makeDb({ notifyChats: ['123456789'], rateCounts: () => DAILY_DM_CEILING + 1 });
    const stub = stubTelegram();
    try {
      const result = await notifyFeedback(telegramEnv(db), {
        formName: 'suggestions',
        fields: { name: 'Amy', suggestion: 'Add CSV.' }
      });
      assert.equal(result.skipped, 'ceiling');
      assert.equal(stub.sent.length, 0);
    } finally {
      stub.restore();
    }
  })();

  await (async () => {
    const { db } = makeDb({ notifyChats: [] });
    const stub = stubTelegram();
    try {
      const result = await notifyFeedback(telegramEnv(db), {
        formName: 'corrections',
        fields: { name: 'Reporter', details: 'Wrong row.' }
      });
      assert.equal(result.skipped, 'no-recipients');
      assert.equal(stub.sent.length, 0);
    } finally {
      stub.restore();
    }
  })();
});

/* ------------------------------------------------------------ /notify gate */

test('/notify only subscribes a chat that sends the operator code (+3 more)', async () => {
  await (async () => {
    const { db, chats } = makeDb();
    const stub = stubTelegram();
    try {
      await handleTelegramWebhook(webhookRequest('123456789', '/notify opencode-guess'), telegramEnv(db));
      assert.equal(chats.size, 0);
      assert.match(stub.sent.at(-1).text, /operator code/);
    } finally {
      stub.restore();
    }
  })();

  await (async () => {
    const { db, chats } = makeDb();
    const stub = stubTelegram();
    try {
      await handleTelegramWebhook(webhookRequest('123456789', '/notify ' + OPERATOR_CODE), telegramEnv(db));
      assert.deepEqual([...chats], ['123456789']);
      assert.match(stub.sent.at(-1).text, /Form notifications on/);
    } finally {
      stub.restore();
    }
  })();

  await (async () => {
    const { db, chats } = makeDb({ notifyChats: ['123456789'] });
    const stub = stubTelegram();
    try {
      await handleTelegramWebhook(webhookRequest('123456789', '/notify off'), telegramEnv(db));
      assert.equal(chats.size, 0);
      assert.match(stub.sent.at(-1).text, /are off/);
    } finally {
      stub.restore();
    }
  })();

  await (async () => {
    const { db, chats } = makeDb();
    const stub = stubTelegram();
    try {
      await handleTelegramWebhook(
        webhookRequest('123456789', '/notify anything'),
        telegramEnv(db, { FEEDBACK_NOTIFY_SECRET: '' })
      );
      assert.equal(chats.size, 0);
      assert.match(stub.sent.at(-1).text, /not configured/);
    } finally {
      stub.restore();
    }
  })();
});

/* --------------------------------------------------------- the form route */

test('a stored suggestion sends one DM; abuse is capped; bad input never sends (+4 more)', async () => {
  await (async () => {
    const { db, inserts, deletes } = makeDb({ notifyChats: ['123456789'] });
    const stub = stubTelegram();
    try {
      const response = await router.fetch(postForm(suggestionBody()), telegramEnv(db));
      assert.equal(response.status, 200);
      assert.equal(inserts.length, 1);
      assert.equal(deletes.length, 0, 'a submission must not run the retention prune');
      assert.equal(inserts[0][0], 'suggestions');
      assert.equal(JSON.parse(inserts[0][1]).name, 'Test Visitor');
      assert.equal(stub.sent.length, 1);
      assert.match(stub.sent[0].text, /New suggestion #77/);
      assert.match(stub.sent[0].text, /CSV export/);
    } finally {
      stub.restore();
    }
  })();

  await (async () => {
    const { db, inserts } = makeDb({
      notifyChats: ['123456789'],
      rateCounts: (bucket) => (bucket === 'form' ? 4 : 1)
    });
    const stub = stubTelegram();
    try {
      const response = await router.fetch(
        postForm(suggestionBody(), { 'CF-Connecting-IP': '203.0.113.9' }),
        telegramEnv(db)
      );
      assert.equal(response.status, 429);
      assert.ok(Number(response.headers.get('Retry-After')) > 0);
      assert.equal(inserts.length, 0);
      assert.equal(stub.sent.length, 0);
    } finally {
      stub.restore();
    }
  })();

  await (async () => {
    const { db, inserts } = makeDb({ notifyChats: ['123456789'] });
    const stub = stubTelegram();
    try {
      const response = await router.fetch(
        postForm(suggestionBody({ email: 'not-an-address' })),
        telegramEnv(db)
      );
      assert.equal(response.status, 400);
      assert.equal(inserts.length, 0);
      assert.equal(stub.sent.length, 0);
    } finally {
      stub.restore();
    }
  })();

  await (async () => {
    const { db, inserts } = makeDb({ notifyChats: ['123456789'] });
    const stub = stubTelegram();
    try {
      const response = await router.fetch(
        postForm(suggestionBody({ 'bot-field': 'http://spam.example' })),
        telegramEnv(db)
      );
      assert.equal(response.status, 200);
      assert.equal(inserts.length, 0);
      assert.equal(stub.sent.length, 0);
    } finally {
      stub.restore();
    }
  })();

  await (async () => {
    const { db, inserts, deletes } = makeDb({ notifyChats: ['123456789'] });
    const stub = stubTelegram();
    try {
      const response = await router.fetch(
        postForm(new URLSearchParams({
          'form-name': 'feedback',
          topic: 'complaint',
          name: 'Test Visitor',
          email: 'visitor@example.com',
          message: 'The office list is stale.'
        }).toString()),
        telegramEnv(db)
      );
      assert.equal(response.status, 200);
      assert.equal(inserts[0][0], 'feedback');
      assert.equal(JSON.parse(inserts[0][1]).topic, 'complaint');
      assert.equal(deletes.length, 0, 'a submission must not run the retention prune');
      assert.equal(stub.sent.length, 1);
      assert.match(stub.sent[0].text, /^New complaint #\d+/);
      assert.match(stub.sent[0].text, /Reply to: visitor@example\.com/);
      assert.match(stub.sent[0].text, /The office list is stale\./);
    } finally {
      stub.restore();
    }
  })();

  await (async () => {
    const { db, inserts } = makeDb({ notifyChats: ['123456789'] });
    const stub = stubTelegram();
    try {
      const response = await router.fetch(
        postForm(new URLSearchParams({
          'form-name': 'feedback',
          topic: 'rant',
          name: 'Test Visitor',
          message: 'No type given.'
        }).toString()),
        telegramEnv(db)
      );
      assert.equal(response.status, 400);
      assert.equal(inserts.length, 0);
      assert.equal(stub.sent.length, 0);
    } finally {
      stub.restore();
    }
  })();
});
