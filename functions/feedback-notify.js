/**
 * Operator notifications for the forms a person writes by hand: suggestions,
 * complaints and data-error reports.
 *
 * A suggestion or a data-error report is stored in D1 whether or not delivery
 * works: a submission must not fail because Telegram is unavailable. The DM is
 * a pointer to the stored row, not a second copy of record, and it goes to the
 * operator's private chat rather than the public channel.
 *
 * Timeline rows are deliberately excluded. They are structured, public by
 * design and synced nightly, so a message per row would be noise.
 *
 * Retention is not this module's job. Rows are pruned by the scheduled
 * retention endpoint alone (see submission-retention.js); a submission must not
 * also spend a D1 write on a cleanup that only the schedule can bound.
 */

import { checkRateLimit } from './rate-limit.js';
import { sendTelegram } from './telegram.js';

export const NOTIFIABLE_FORMS = new Set(['suggestions', 'corrections', 'feedback']);

/** At most this many DMs a day. Rows keep arriving past it; only messages stop. */
export const DAILY_DM_CEILING = 50;

const LABELS = {
  suggestions: 'New suggestion',
  corrections: 'New data-error report',
  feedback: 'New suggestion'
};

const MESSAGE_FIELD = {
  suggestions: 'suggestion',
  corrections: 'details',
  feedback: 'message'
};

const MAX_QUOTED = 1200;

function clip(value, max) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (text.length <= max) return text;
  return text.slice(0, max - 1).trimEnd() + '\u2026';
}

function utcStamp(at) {
  return at.toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
}

/** The DM body. Pure, so the wording is testable without Telegram or D1.
 *
 *  formName is gated by NOTIFIABLE_FORMS, and the router requires a name and a
 *  message on both forms (plus office, date and issue on corrections), so there
 *  is no missing value to fall back to. */
export function feedbackMessage({ formName, fields = {}, rowId = null, at = new Date() }) {
  // The /feedback page asks which type it is; the older suggestions form is a
  // suggestion by construction.
  const complaint = formName === 'feedback' && fields.topic === 'complaint';
  const lines = [complaint ? 'New complaint' : LABELS[formName]];
  if (rowId) lines[0] += ' #' + rowId;
  lines.push('From: ' + clip(fields.name, 120));
  if (fields.email) lines.push('Reply to: ' + clip(fields.email, 200));
  if (formName === 'corrections') {
    const where = [fields.office, fields.report_date].filter(Boolean).join(' \u00b7 ');
    if (where) lines.push('Report: ' + where);
    if (fields.issue) lines.push('Issue: ' + clip(fields.issue, 60));
  }
  lines.push(utcStamp(at));
  lines.push('');
  lines.push(clip(fields[MESSAGE_FIELD[formName]], MAX_QUOTED));
  return lines.join('\n');
}

const CREATE_NOTIFY_TABLE = `CREATE TABLE IF NOT EXISTS feedback_notify_chats (
  chat_id TEXT PRIMARY KEY,
  added_at TEXT NOT NULL DEFAULT (datetime('now'))
)`;

// The bot's schema also declares this table, but a deployment that has never
// received a webhook update has not run it yet, and the form handler must not
// depend on the operator having talked to the bot first.
let notifyTableReady = false;

async function notifyChats(env) {
  if (!notifyTableReady) {
    await env.DB.prepare(CREATE_NOTIFY_TABLE).run().catch(() => {});
    notifyTableReady = true;
  }
  const rows = await env.DB.prepare('SELECT chat_id FROM feedback_notify_chats').all();
  return ((rows && rows.results) || [])
    .map((row) => String((row && row.chat_id) || '').trim())
    .filter(Boolean);
}

/**
 * Send one DM per stored suggestion or correction.
 *
 * Never throws: the caller has already committed the row and must not turn a
 * delivery problem into a failed submission.
 *
 * @returns {Promise<{sent:number, skipped:string|null, errors?:string[]}>}
 */
export async function notifyFeedback(env, payload = {}) {
  if (!env || !env.DB) return { sent: 0, skipped: 'no-database' };

  let chats = [];
  try {
    chats = await notifyChats(env);
  } catch (error) {
    console.error('feedback notification recipients failed:', error);
    return { sent: 0, skipped: 'no-recipients' };
  }
  if (!chats.length) return { sent: 0, skipped: 'no-recipients' };

  // The ceiling is shared by every entry, not per chat: 50 rows a day is the
  // budget for the whole form. The counter is the same durable store the API
  // uses, so isolates cannot each spend their own 50.
  const budget = await checkRateLimit(env, {
    bucket: 'feedback_dm',
    subject: 'day',
    limit: DAILY_DM_CEILING,
    windowSeconds: 86400
  });
  if (!budget.allowed) {
    console.warn('feedback notification ceiling reached', { limit: DAILY_DM_CEILING });
    return { sent: 0, skipped: 'ceiling' };
  }

  const text = feedbackMessage(payload);
  let sent = 0;
  const errors = [];
  for (const chatId of chats) {
    const result = await sendTelegram(env, chatId, text);
    if (result.sent) sent += 1;
    else errors.push(result.error);
  }
  return { sent, skipped: null, errors };
}
