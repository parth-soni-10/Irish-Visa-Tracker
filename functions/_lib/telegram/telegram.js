/**
 * Telegram decision alerts.
 *
 * Telegram needs no sending domain and no business verification: a bot created
 * with BotFather can message anyone who presses Start. Subscriptions are
 * anonymous and linked through a single-use token so the site never asks a
 * visitor for a chat id.
 *
 * Chats can choose a consolidated daily or weekly digest. Immediate alerts are
 * the default; in digest mode every linked application is grouped, with
 * `/immediate <number>` available for one application that should still arrive
 * as soon as it is published.
 */

import { ensureSchema } from '../data/db-schema.js';
import { loadReportData } from '../data/report-data.js';
import { recordConversionEvent } from '../http/events.js';
import { MAX_JSON_BODY_BYTES, readJsonBody } from '../http/_json-body.js';
import { claimKey, claimSucceeded, releaseKey } from '../data/idempotency.js';
import {
  DEFAULT_BASE_URL,
  buildDigestMessage,
  describeDigest,
  digestTimeZone,
  findDecision,
  formatDigestHour,
  isValidApplicationNumber,
  normalizeApplicationNumber,
  normalizeDigestHour,
  normalizeDigestTimeZone,
  parseDigestHour,
  shouldSend,
  shouldSendDigest
} from './digest.js';
import { OFFICE_NAMES, OFFICE_SLUGS } from '../../../shared/offices.js';

const API_BASE = 'https://api.telegram.org/bot';
const LINK_TTL_MS = 15 * 60 * 1000;
const MAX_TEXT = 4000;
const DIGEST_FREQUENCIES = new Set(['off', 'daily', 'weekly']);

// The six official offices and the JSON envelope every Telegram route answers
// with. Both live here because nothing else in the Pages Functions uses them.
const EMBASSIES = new Set(OFFICE_SLUGS);


function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

// One getMe per worker isolate is enough; the username never changes.
let cachedUsername = null;

const HELP_TEXT = [
  'Irish Visa Decision Tracker',
  '',
  'Open the tracker, enter your application number and press “Get alerts on Telegram”, then press Start here.',
  '',
  '/status - list linked applications and their alert mode',
  '/digest daily [hour timezone] - one grouped update a day, only when something changes',
  '/digest weekly [hour timezone] - one weekly summary, including “no change”',
  '/digest status - show your frequency, delivery hour, timezone and last actual delivery',
  '/digest preview - show what the next digest would contain; changes nothing',
  '/digest off - back to immediate alerts',
  'Example: /digest daily 8 Europe/Dublin',
  '/immediate 12345678 - keep one application immediate while the chat is in digest mode',
  '/digest 12345678 - put one application back into digest mode',
  '/remove 12345678 - stop alerts for one linked application',
  '/office new-delhi - one message when that office publishes a new file, even if your number is not in it',
  '/office off new-delhi - stop updates for that office',
  '/stop - turn off every Telegram alert for this chat',
  '/notify <code> - get a message in this chat for each suggestion, complaint and data-error report',
  '/notify off - stop those form messages'
].join('\n');

export function isTelegramConfigured(env) {
  return Boolean(env && String(env.TELEGRAM_BOT_TOKEN || '').trim());
}

export async function ensureTelegramSchema(env) {
  if (!env || !env.DB) throw new Error('Database not configured');
  // The tables, the index and every later column are declared in migration 6.
  // Running the ledger here keeps a deployment that has never received a bot
  // update safe; ensureSchema caches the pass per isolate.
  await ensureSchema(env.DB);
}

function cleanChatId(value) {
  const id = String(value == null ? '' : value).trim();
  return /^-?\d{5,20}$/.test(id) ? id : '';
}

function cleanChannelTarget(value) {
  const id = String(value == null ? '' : value).trim();
  return /^-?\d{5,20}$/.test(id) || /^@[A-Za-z0-9_]{3,64}$/.test(id) ? id : '';
}

async function telegramApi(env, method, payload) {
  const token = String(env.TELEGRAM_BOT_TOKEN || '').trim();
  if (!token) throw new Error('Telegram bot token is not configured');
  const response = await fetch(API_BASE + token + '/' + method, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload || {}),
    signal: AbortSignal.timeout(10000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.ok === false) {
    // Never include the request URL: it contains the bot token.
    throw new Error(
      'Telegram ' + method + ' failed (' + response.status + '): ' +
        String(data.description || '').slice(0, 160)
    );
  }
  return data;
}

export async function sendTelegram(env, chatId, body) {
  if (!isTelegramConfigured(env)) {
    return { sent: 0, error: 'Telegram delivery is not configured' };
  }
  const id = cleanChatId(chatId);
  if (!id) return { sent: 0, error: 'A numeric Telegram chat id is required' };
  const text = String(body || '').trim().slice(0, MAX_TEXT);
  if (!text) return { sent: 0, error: 'Message body is empty' };
  try {
    const data = await telegramApi(env, 'sendMessage', {
      chat_id: id,
      text,
      disable_web_page_preview: true
    });
    return { sent: 1, message_id: (data.result && data.result.message_id) || null };
  } catch (error) {
    return { sent: 0, error: String(error.message || error).slice(0, 200) };
  }
}

/** Public channel posts use the same Bot API but accept a numeric id or @handle. */
export async function sendTelegramChannel(env, channelId, body) {
  if (!isTelegramConfigured(env)) {
    return { sent: 0, error: 'Telegram delivery is not configured' };
  }
  const id = cleanChannelTarget(channelId);
  if (!id) return { sent: 0, error: 'A numeric channel id or @channel handle is required' };
  const text = String(body || '').trim().slice(0, MAX_TEXT);
  if (!text) return { sent: 0, error: 'Message body is empty' };
  try {
    const data = await telegramApi(env, 'sendMessage', {
      chat_id: id,
      text,
      disable_web_page_preview: true
    });
    return { sent: 1, message_id: (data.result && data.result.message_id) || null };
  } catch (error) {
    return { sent: 0, error: String(error.message || error).slice(0, 200) };
  }
}

async function reply(env, chatId, text) {
  await sendTelegram(env, chatId, text);
}

async function botUsername(env) {
  const configured = String(env.TELEGRAM_BOT_USERNAME || '').replace(/^@/, '').trim();
  if (configured) return configured;
  if (cachedUsername) return cachedUsername;
  const data = await telegramApi(env, 'getMe', {});
  cachedUsername = (data.result && data.result.username) || null;
  return cachedUsername;
}

/** The public bot handle for site deep links, or '' when alerts are off. */
export async function telegramBotUsername(env) {
  if (!isTelegramConfigured(env)) return '';
  let timer = null;
  try {
    // /api/config must not wait on a slow Telegram API; the link simply stays
    // hidden when the handle cannot be resolved quickly.
    const username = await Promise.race([
      botUsername(env),
      new Promise((resolve) => { timer = setTimeout(() => resolve(''), 2500); })
    ]);
    return /^[A-Za-z0-9_]{3,64}$/.test(String(username || '')) ? String(username) : '';
  } catch (error) {
    console.warn('Telegram bot username lookup failed:', error.message);
    return '';
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function chatPreferences(env, chatId) {
  try {
    return await env.DB.prepare(
      'SELECT digest_frequency, last_digest_sent, digest_started_at, digest_hour, digest_timezone FROM telegram_preferences WHERE chat_id = ?'
    ).bind(chatId).first();
  } catch {
    return null;
  }
}

function preferenceParts(preference) {
  const frequency = preference && DIGEST_FREQUENCIES.has(preference.digest_frequency)
    ? preference.digest_frequency : 'off';
  return {
    frequency,
    hour: normalizeDigestHour(preference && preference.digest_hour),
    timeZone: digestTimeZone(preference && preference.digest_timezone),
    lastSent: preference && preference.last_digest_sent ? String(preference.last_digest_sent) : null,
    startedAt: preference && preference.digest_started_at ? String(preference.digest_started_at) : null
  };
}

function digestStatus(frequency, hour, timeZone) {
  return describeDigest(frequency, hour, timeZone);
}

function formatDigestSentAt(value) {
  if (!value) return 'not sent yet';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat('en-IE', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'UTC'
  }).format(date) + ' UTC';
}

function digestStatusMessage(preference, linkedCount) {
  const { frequency, hour, timeZone, lastSent } = preferenceParts(preference);
  const lines = [];
  if (frequency === 'off') {
    lines.push('Digest: off — immediate alerts are on for linked applications.');
    lines.push('Preferred delivery hour when enabled: ' + formatDigestHour(hour) + ' ' + timeZone + '.');
  } else {
    lines.push('Digest: ' + digestStatus(frequency, hour, timeZone) + '.');
    lines.push('Last digest: ' + (lastSent ? formatDigestSentAt(lastSent) : 'not sent yet') + '.');
  }
  lines.push('Linked applications: ' + linkedCount + '.');
  lines.push('Telegram-only: browser watchlist entries stay on the device and are not included.');
  lines.push('Send /digest preview to see the next message without changing the schedule.');
  return lines.join('\n');
}

async function chatDigestRows(env, chatId) {
  const result = await env.DB.prepare(
    'SELECT application_number, embassy, last_alert_sent, COALESCE(immediate, 1) AS immediate FROM telegram_subscriptions WHERE chat_id = ? AND active = 1 ORDER BY created_at'
  ).bind(chatId).all();
  return (result && result.results) || [];
}

async function buildDigestPreview(env, request, chatId, preference) {
  const allRows = await chatDigestRows(env, chatId);
  if (!allRows.length) {
    return 'No applications linked. Open the tracker and press “Get alerts on Telegram”.';
  }
  const rows = allRows.filter((row) => Number(row.immediate) === 0);
  if (!rows.length) {
    return 'All linked applications are set to immediate alerts, so there is no digest to preview. Use /digest daily or /digest weekly to put the chat in digest mode.';
  }

  const { frequency, timeZone } = preferenceParts(preference);
  if (frequency === 'off') {
    return 'Digest is off, so there is no scheduled digest to preview. Send /digest daily or /digest weekly to enable one.';
  }

  let report;
  try {
    report = await loadReportData(env, request);
  } catch (error) {
    console.error('Telegram digest preview data failed:', error.message);
    return 'Could not build a digest preview right now. Try again later.';
  }

  const states = rows.map((row) => {
    const decision = findDecision(report.rows, row.application_number, row.embassy);
    return {
      ...row,
      decision: decision && shouldSend(row.last_alert_sent, decision.date) ? decision : null
    };
  });
  const changedCount = states.filter((state) => state.decision).length;
  if (!shouldSendDigest(frequency, changedCount)) {
    return 'Digest preview — nothing was sent and the schedule is unchanged.\n\n' +
      'The next scheduled daily digest would be skipped because there are no new published decisions.';
  }
  return 'Digest preview — nothing was sent and the schedule is unchanged.\n\n' +
    buildDigestMessage(states, {
      baseUrl: env.APP_BASE_URL || DEFAULT_BASE_URL,
      timeZone
    });
}

async function currentReportDate(env, request, office) {
  try {
    const report = await loadReportData(env, request);
    const entry = (report.offices || []).find((item) => item.slug === office);
    return entry && entry.report_date ? String(entry.report_date).slice(0, 10) : null;
  } catch (error) {
    console.warn('Telegram office baseline lookup failed:', error.message);
    return new Date().toISOString().slice(0, 10);
  }
}

async function currentDecisionDate(env, request, applicationNumber, embassy) {
  try {
    const report = await loadReportData(env, request);
    const decision = findDecision(report.rows, applicationNumber, embassy);
    return decision && decision.date ? String(decision.date).slice(0, 10) : null;
  } catch (error) {
    console.warn('Telegram link baseline lookup failed:', error.message);
    // If the current report cannot be read, use today as a conservative
    // baseline: never alert an existing decision merely because the lookup
    // failed while the link was being created.
    return new Date().toISOString().slice(0, 10);
  }
}

/**
 * Create a 15-minute, single-use deep link for one application. The bot's
 * /start handler consumes the token and records the chat id, so the browser
 * never sees or supplies a chat id.
 */
export async function handleTelegramStart(request, env) {
  if (!env.DB) return json({ error: 'Database not configured' }, 503);
  const parsedBody = await readJsonBody(request);
  if (parsedBody.tooLarge) return json({ error: `Body must be at most ${MAX_JSON_BODY_BYTES} bytes` }, 413);
  if (parsedBody.invalid) return json({ error: 'Malformed body' }, 400);
  const body = parsedBody.body;
  if (!body || typeof body !== 'object') return json({ error: 'Malformed body' }, 400);
  const applicationNumber = normalizeApplicationNumber(body.application_number);
  const embassy = String(body.embassy || '').trim();
  if (!isValidApplicationNumber(applicationNumber)) {
    return json({ error: 'application_number must contain 6 to 12 digits; IRL, spaces and dashes are optional' }, 400);
  }
  if (!EMBASSIES.has(embassy)) return json({ error: 'Invalid embassy' }, 400);
  if (!isTelegramConfigured(env)) {
    return json({ error: 'Telegram alerts are not configured on this deployment' }, 503);
  }

  let username = null;
  try {
    username = await botUsername(env);
  } catch (error) {
    console.error('Telegram getMe failed:', error.message);
  }
  if (!username || !/^[A-Za-z0-9_]{3,64}$/.test(username)) {
    return json({ error: 'Telegram bot username is unavailable' }, 503);
  }

  await ensureTelegramSchema(env);
  let token = crypto.randomUUID();
  let expiresAt = new Date(Date.now() + LINK_TTL_MS).toISOString();
  await env.DB.prepare("DELETE FROM telegram_links WHERE datetime(expires_at) <= datetime('now')").run().catch(() => {});
  // Reuse an unexpired, unlinked token for the same application and office.
  // The insert is a single conditional statement, so two double-clicked start
  // requests cannot create two pending rows: the second sees the first row.
  const inserted = await env.DB.prepare(`
    INSERT INTO telegram_links (token, application_number, embassy, expires_at)
    SELECT ?, ?, ?, ?
    WHERE NOT EXISTS (
      SELECT 1 FROM telegram_links
      WHERE application_number = ? AND embassy = ?
        AND linked_at IS NULL AND datetime(expires_at) > datetime('now')
    )
  `).bind(token, applicationNumber, embassy, expiresAt, applicationNumber, embassy).run();
  if (!claimSucceeded(inserted)) {
    const existing = await env.DB.prepare(`
      SELECT token, expires_at FROM telegram_links
      WHERE application_number = ? AND embassy = ?
        AND linked_at IS NULL AND datetime(expires_at) > datetime('now')
      ORDER BY created_at DESC, rowid DESC LIMIT 1
    `).bind(applicationNumber, embassy).first();
    if (existing && existing.token && existing.expires_at) {
      token = existing.token;
      expiresAt = existing.expires_at;
    } else {
      await env.DB.prepare(
        'INSERT INTO telegram_links (token, application_number, embassy, expires_at) VALUES (?, ?, ?, ?)'
      ).bind(token, applicationNumber, embassy, expiresAt).run();
    }
  }

  return json({
    ok: true,
    url: 'https://t.me/' + username + '?start=' + token,
    token,
    expires_at: expiresAt
  });
}

/** Read-only status for the browser that created the link token. It never
 *  returns the application number, chat id or any Telegram identity. */
export async function handleTelegramLinkStatus(request, env) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return json({ error: 'Method not allowed' }, 405);
  }
  if (!env.DB) return json({ error: 'Database not configured' }, 503);
  const token = new URL(request.url).searchParams.get('token') || '';
  if (!/^[0-9a-f-]{36}$/i.test(token)) return json({ status: 'unknown' });
  try {
    const link = await env.DB.prepare(
      'SELECT linked_at, expires_at FROM telegram_links WHERE token = ?'
    ).bind(token).first();
    if (!link) return json({ status: 'unknown' });
    if (link.linked_at) return json({ status: 'linked' });
    if (new Date(link.expires_at).getTime() <= Date.now()) return json({ status: 'expired' });
    return json({ status: 'pending' });
  } catch (error) {
    console.warn('Telegram link status failed:', error.message);
    return json({ status: 'unknown' });
  }
}

/**
 * Telegram webhook. Always answer 200 for updates we ignore so Telegram does
 * not retry them; only a bad secret is rejected.
 */
export async function handleTelegramWebhook(request, env) {
  if (!env.DB) return json({ error: 'Database not configured' }, 503);
  const secret = String(env.TELEGRAM_WEBHOOK_SECRET || '').trim();
  // Fail closed: without a secret there is no way to tell Telegram from an
  // arbitrary caller, so refuse every update instead of trusting the body.
  if (!secret) {
    console.error('Telegram webhook rejected: TELEGRAM_WEBHOOK_SECRET is not configured');
    return json({ error: 'Telegram webhook is not configured' }, 503);
  }
  if (request.headers.get('X-Telegram-Bot-Api-Secret-Token') !== secret) {
    return json({ error: 'Unauthorized' }, 401);
  }

  const parsedUpdate = await readJsonBody(request);
  if (parsedUpdate.tooLarge) return json({ error: 'Body too large' }, 413);
  // A malformed update is acknowledged and dropped: Telegram retries otherwise.
  const update = parsedUpdate.body || {};
  const message = update && update.message;
  const chatId = message && message.chat ? message.chat.id : null;
  const text = String((message && message.text) || '').trim();
  if (!chatId || !text) return json({ ok: true });

  const id = String(chatId);
  const parts = text.split(/\s+/);
  const command = parts[0].toLowerCase().split('@')[0];
  const argument = parts[1] || '';
  await ensureTelegramSchema(env);

  // Telegram retries an update until it gets a 2xx response, and a timeout can
  // deliver the same update_id twice at once. Claim the update id before any
  // side effect so a retry is acknowledged without a second reply or write.
  const rawUpdateId = update && update.update_id;
  const updateId = Number.isSafeInteger(rawUpdateId) && rawUpdateId >= 0 ? rawUpdateId : null;
  let claimedUpdate = false;
  if (updateId !== null) {
    try {
      claimedUpdate = await claimKey(env, 'telegram_update', String(updateId));
    } catch (error) {
      console.error('Telegram update claim failed:', error.message);
      return json({ error: 'Database unavailable' }, 503);
    }
    if (!claimedUpdate) return json({ ok: true, duplicate: true });
  }
  try {
    return await processTelegramUpdate(request, env, id, parts, command, argument);
  } catch (error) {
    // A failed attempt did not complete, so allow Telegram's retry to run it.
    if (claimedUpdate) await releaseKey(env, 'telegram_update', String(updateId));
    throw error;
  }
}

async function processTelegramUpdate(request, env, id, parts, command, argument) {
  if (command === '/start') {
    if (!argument) {
      await reply(env, id, HELP_TEXT);
      return json({ ok: true });
    }
    // Deep link from a site button: t.me/<bot>?start=office_new-delhi
    if (argument.indexOf('office_') === 0) {
      const office = argument.slice('office_'.length).toLowerCase();
      if (!EMBASSIES.has(office)) {
        await reply(env, id, 'That office link is not recognised. Use /office new-delhi, /office beijing, /office dublin, /office abu-dhabi, /office abuja or /office ankara.');
        return json({ ok: true });
      }
      const baseline = await currentReportDate(env, request, office);
      await env.DB.prepare(`
        INSERT INTO office_subscriptions (chat_id, office, last_report_date)
        VALUES (?, ?, ?)
        ON CONFLICT(chat_id, office) DO UPDATE SET
          last_report_date = COALESCE(office_subscriptions.last_report_date, excluded.last_report_date)
      `).bind(id, office, baseline).run();
      await reply(
        env,
        id,
        'Office updates on for ' + OFFICE_NAMES[office] + '.\n' +
          'You will get one message each time that office publishes a new decisions file.\n' +
          'Send /office off ' + office + ' to stop these updates.'
      );
      return json({ ok: true });
    }
    const link = await env.DB.prepare(
      "SELECT application_number, embassy FROM telegram_links WHERE token = ? AND datetime(expires_at) > datetime('now') AND linked_at IS NULL"
    ).bind(argument).first();
    if (!link) {
      await reply(env, id, 'That link is invalid or has expired. Open the tracker and press “Get alerts on Telegram” again.');
      return json({ ok: true });
    }
    const linkedNumber = normalizeApplicationNumber(link.application_number);
    if (!isValidApplicationNumber(linkedNumber)) {
      await reply(env, id, 'That link contains an invalid application number. Open the tracker and press “Get alerts on Telegram” again.');
      return json({ ok: true });
    }
    // Consume the one-time token atomically. Two chats or two retries that
    // both selected the unlinked row above cannot both link to it.
    const linkClaim = await env.DB.prepare(
      "UPDATE telegram_links SET linked_at = datetime('now') WHERE token = ? AND datetime(expires_at) > datetime('now') AND linked_at IS NULL"
    ).bind(argument).run();
    if (!claimSucceeded(linkClaim)) {
      await reply(env, id, 'That link is invalid or has expired. Open the tracker and press "Get alerts on Telegram" again.');
      return json({ ok: true });
    }
    const preference = await chatPreferences(env, id);
    const current = preferenceParts(preference);
    const frequency = current.frequency;
    const immediate = frequency === 'off' ? 1 : 0;
    // A number that is already in the current official file must not alert on
    // the next hourly pass. Store the published decision date as the baseline;
    // only a later decision will pass shouldSend(). Existing subscriptions keep
    // their own last_alert_sent on the ON CONFLICT path.
    const baseline = await currentDecisionDate(env, request, linkedNumber, link.embassy);
    await env.DB.prepare(`
      INSERT INTO telegram_subscriptions (chat_id, application_number, embassy, active, immediate, last_alert_sent)
      VALUES (?, ?, ?, 1, ?, ?)
      ON CONFLICT(chat_id, application_number, embassy) DO UPDATE SET active = 1, immediate = excluded.immediate
    `).bind(id, linkedNumber, link.embassy, immediate, baseline).run();
    await recordConversionEvent(env, 'alert_telegram_linked', {
      source: 'telegram',
      office: link.embassy
    });
    await reply(
      env,
      id,
      'Alerts enabled for ' + linkedNumber + ' (' + link.embassy + ').\n' +
        'This chat uses ' + digestStatus(frequency, current.hour, current.timeZone) + '.\n' +
        'Only decisions published after this link was created will alert.\n' +
        'Send /status to see every linked application.'
    );
    return json({ ok: true });
  }

  if (command === '/office') {
    const action = String(argument || '').toLowerCase();
    const rest = parts[2] ? String(parts[2]).toLowerCase() : '';

    if (action === 'off') {
      if (!EMBASSIES.has(rest)) {
        await reply(env, id, 'Use /office off followed by an office, for example:\n/office off new-delhi');
        return json({ ok: true });
      }
      await env.DB.prepare('DELETE FROM office_subscriptions WHERE chat_id = ? AND office = ?')
        .bind(id, rest).run();
      await reply(env, id, 'Office updates off for ' + OFFICE_NAMES[rest] + '.');
      return json({ ok: true });
    }

    if (!action || action === 'list') {
      const rows = (await env.DB.prepare(
        'SELECT office, last_report_date FROM office_subscriptions WHERE chat_id = ? ORDER BY office'
      ).bind(id).all()).results || [];
      await reply(
        env,
        id,
        rows.length
          ? 'Office updates:\n' + rows.map((row) =>
              '- ' + (OFFICE_NAMES[row.office] || row.office) +
              (row.last_report_date ? ' (last file ' + row.last_report_date + ')' : '')
            ).join('\n') +
            '\n\nAdd: /office new-delhi\nStop one: /office off new-delhi'
          : 'No office updates. Send /office new-delhi to be told when that office publishes a new decisions file, even if your application number is not in it.'
      );
      return json({ ok: true });
    }

    if (!EMBASSIES.has(action)) {
      await reply(env, id, 'Choose an office: new-delhi, beijing, dublin, abu-dhabi, abuja or ankara.\nExample: /office new-delhi');
      return json({ ok: true });
    }
    const baseline = await currentReportDate(env, request, action);
    await env.DB.prepare(`
      INSERT INTO office_subscriptions (chat_id, office, last_report_date)
      VALUES (?, ?, ?)
      ON CONFLICT(chat_id, office) DO UPDATE SET
        last_report_date = COALESCE(office_subscriptions.last_report_date, excluded.last_report_date)
    `).bind(id, action, baseline).run();
    await reply(
      env,
      id,
      'Office updates on for ' + OFFICE_NAMES[action] + '.\n' +
        'You will get one message each time that office publishes a new decisions file' +
        (baseline ? '; the current file is ' + baseline + '.' : '.') + '\n' +
        'Send /office off ' + action + ' to stop these updates.'
    );
    return json({ ok: true });
  }

  if (command === '/digest') {
    const action = String(argument || '').toLowerCase();

    if (action === 'status') {
      const preference = await chatPreferences(env, id);
      const linked = await chatDigestRows(env, id);
      await reply(env, id, digestStatusMessage(preference, linked.length));
      return json({ ok: true });
    }

    if (action === 'preview') {
      const preference = await chatPreferences(env, id);
      await reply(env, id, await buildDigestPreview(env, request, id, preference));
      return json({ ok: true });
    }

    // /digest <number> returns one linked application to digest mode without
    // resetting the chat's other per-application choices.
    const numberInput = parts.slice(1).join(' ');
    if (!DIGEST_FREQUENCIES.has(action) && action !== 'status' && action !== 'preview' &&
        isValidApplicationNumber(numberInput)) {
      const number = normalizeApplicationNumber(numberInput);
      const current = preferenceParts(await chatPreferences(env, id));
      if (current.frequency === 'off') {
        await reply(env, id, 'Digest is off. Send /digest daily or /digest weekly first, then /digest ' + number + ' to return one application to digest mode.');
        return json({ ok: true });
      }
      const linked = await env.DB.prepare(
        'SELECT 1 AS linked FROM telegram_subscriptions WHERE chat_id = ? AND application_number = ? AND active = 1'
      ).bind(id, number).first();
      if (!linked) {
        await reply(env, id, 'No active alert is linked to ' + number + '. Use /status to see your linked applications.');
        return json({ ok: true });
      }
      await env.DB.prepare(
        'UPDATE telegram_subscriptions SET immediate = 0 WHERE chat_id = ? AND application_number = ? AND active = 1'
      ).bind(id, number).run();
      await reply(env, id, 'Digest mode enabled for ' + number + '. Other linked applications keep their current mode.');
      return json({ ok: true });
    }

    if (!DIGEST_FREQUENCIES.has(action)) {
      await reply(
        env,
        id,
        'Choose a digest frequency or option for applications linked to this chat:\n' +
          '/digest daily [hour timezone]\n' +
          '/digest weekly [hour timezone]\n' +
          '/digest status\n' +
          '/digest preview\n' +
          '/digest off\n' +
          '/digest <number> - return one linked application to digest mode\n' +
          '/remove <number> - stop one linked application\n' +
          'Example: /digest daily 8 Europe/Dublin'
      );
      return json({ ok: true });
    }

    const current = preferenceParts(await chatPreferences(env, id));
    let hour = current.hour;
    let timeZone = current.timeZone;
    if (parts[2]) {
      const parsedHour = parseDigestHour(parts[2]);
      if (parsedHour === null) {
        await reply(env, id, 'Use a delivery hour from 0 to 23, for example:\n/digest daily 8 Europe/Dublin');
        return json({ ok: true });
      }
      hour = parsedHour;
    }
    if (parts[3]) {
      const parsedZone = normalizeDigestTimeZone(parts[3]);
      if (!parsedZone) {
        await reply(env, id, 'That timezone is not recognized. Use an IANA name such as Europe/Dublin or America/New_York.');
        return json({ ok: true });
      }
      timeZone = parsedZone;
    }
    if (parts[4]) {
      await reply(env, id, 'Use /digest daily 8 Europe/Dublin or /digest weekly 18:00 America/New_York.');
      return json({ ok: true });
    }

    const frequency = action;
    const now = new Date().toISOString();
    if (frequency === 'off') {
      await env.DB.prepare(`
        INSERT INTO telegram_preferences (chat_id, digest_frequency, last_digest_sent, digest_started_at, digest_hour, digest_timezone, updated_at)
        VALUES (?, 'off', NULL, NULL, ?, ?, datetime('now'))
        ON CONFLICT(chat_id) DO UPDATE SET
          digest_frequency = 'off',
          last_digest_sent = NULL,
          digest_started_at = NULL,
          digest_hour = excluded.digest_hour,
          digest_timezone = excluded.digest_timezone,
          updated_at = datetime('now')
      `).bind(id, hour, timeZone).run();
    } else {
      await env.DB.prepare(`
        INSERT INTO telegram_preferences (chat_id, digest_frequency, digest_started_at, digest_hour, digest_timezone, updated_at)
        VALUES (?, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(chat_id) DO UPDATE SET
          digest_frequency = excluded.digest_frequency,
          digest_started_at = excluded.digest_started_at,
          digest_hour = excluded.digest_hour,
          digest_timezone = excluded.digest_timezone,
          updated_at = datetime('now')
      `).bind(id, frequency, now, hour, timeZone).run();
    }
    await env.DB.prepare('UPDATE telegram_subscriptions SET immediate = ? WHERE chat_id = ?')
      .bind(frequency === 'off' ? 1 : 0, id).run();
    await reply(
      env,
      id,
      frequency === 'off'
        ? 'Digest off. Each linked application will send immediately when its decision is published.\n' +
          'Preferred delivery hour kept for later: ' + formatDigestHour(hour) + ' ' + timeZone + '.'
        : 'Digest on: ' + digestStatus(frequency, hour, timeZone) + '.\n' +
          'Only applications linked to this chat are included; browser watchlist entries stay on the device.\n' +
          'Immediate alerts are off for this chat. Use /immediate 12345678 to keep one application immediate, or /digest 12345678 to return one to the digest.\n' +
          (frequency === 'daily'
            ? 'Daily digests are sent only when something changes.'
            : 'Weekly digests include a no-change summary.')
    );
    return json({ ok: true });
  }

  if (command === '/immediate') {
    const number = normalizeApplicationNumber(parts.slice(1).join(' '));
    if (!isValidApplicationNumber(number)) {
      await reply(env, id, 'Use /immediate followed by a 6-12 digit application number, for example:\n/immediate 12345678');
      return json({ ok: true });
    }
    const linked = await env.DB.prepare(
      'SELECT 1 AS linked FROM telegram_subscriptions WHERE chat_id = ? AND application_number = ? AND active = 1'
    ).bind(id, number).first();
    if (!linked) {
      await reply(env, id, 'No active alert is linked to ' + number + '. Use /status to see your linked applications.');
      return json({ ok: true });
    }
    await env.DB.prepare(
      'UPDATE telegram_subscriptions SET immediate = 1 WHERE chat_id = ? AND application_number = ? AND active = 1'
    ).bind(id, number).run();
    await reply(
      env,
      id,
      'Immediate alerts enabled for ' + number + '. Other linked applications stay in the digest.'
    );
    return json({ ok: true });
  }

  if (command === '/remove') {
    const number = normalizeApplicationNumber(parts.slice(1).join(' '));
    if (!isValidApplicationNumber(number)) {
      await reply(env, id, 'Use /remove followed by a 6-12 digit application number, for example:\n/remove 12345678');
      return json({ ok: true });
    }
    const linked = await env.DB.prepare(
      'SELECT 1 AS linked FROM telegram_subscriptions WHERE chat_id = ? AND application_number = ? AND active = 1'
    ).bind(id, number).first();
    if (!linked) {
      await reply(env, id, 'No active alert is linked to ' + number + '. Use /status to see your linked applications.');
      return json({ ok: true });
    }
    await env.DB.prepare(
      'UPDATE telegram_subscriptions SET active = 0 WHERE chat_id = ? AND application_number = ? AND active = 1'
    ).bind(id, number).run();
    await reply(env, id, 'Alerts removed for ' + number + '. Other linked applications are unchanged.');
    return json({ ok: true });
  }

  if (command === '/notify') {
    if (String(argument).toLowerCase() === 'off') {
      await env.DB.prepare('DELETE FROM feedback_notify_chats WHERE chat_id = ?')
        .bind(id).run().catch(() => {});
      await reply(env, id, 'Form notifications are off for this chat.');
      return json({ ok: true });
    }
    // The bot is public, so the command is gated on a secret the operator sets.
    // Without it any visitor could subscribe to other people's complaints.
    const code = String(env.FEEDBACK_NOTIFY_SECRET || '').trim();
    if (!code) {
      await reply(env, id, 'Form notifications are not configured on this deployment.');
      return json({ ok: true });
    }
    if (argument !== code) {
      await reply(env, id, 'Send /notify with the operator code to get one message here for each suggestion, complaint and data-error report. /notify off stops them.');
      return json({ ok: true });
    }
    await env.DB.prepare('INSERT INTO feedback_notify_chats (chat_id) VALUES (?) ON CONFLICT(chat_id) DO NOTHING')
      .bind(id).run();
    await reply(env, id, 'Form notifications on: this chat gets one message for each suggestion, complaint and data-error report. /notify off to stop.');
    return json({ ok: true });
  }

  if (command === '/stop') {
    await env.DB.prepare('UPDATE telegram_subscriptions SET active = 0 WHERE chat_id = ?').bind(id).run();
    await env.DB.prepare('DELETE FROM office_subscriptions WHERE chat_id = ?').bind(id).run().catch(() => {});
    await env.DB.prepare("UPDATE telegram_preferences SET digest_frequency = 'off', last_digest_sent = NULL, digest_started_at = NULL WHERE chat_id = ?")
      .bind(id).run().catch(() => {});
    await reply(env, id, 'Telegram alerts are off for this chat.');
    return json({ ok: true });
  }

  if (command === '/status') {
    const rows = (await env.DB.prepare(
      'SELECT application_number, embassy, COALESCE(immediate, 1) AS immediate FROM telegram_subscriptions WHERE chat_id = ? AND active = 1 ORDER BY created_at'
    ).bind(id).all()).results || [];
    const offices = (await env.DB.prepare(
      'SELECT office, last_report_date FROM office_subscriptions WHERE chat_id = ? ORDER BY office'
    ).bind(id).all().catch(() => ({ results: [] }))).results || [];
    const preference = await chatPreferences(env, id);
    const current = preferenceParts(preference);
    const officeLine = offices.length
      ? '\n\nOffice updates: ' + offices.map((row) => OFFICE_NAMES[row.office] || row.office).join(', ')
      : '\n\nOffice updates: none. Send /office new-delhi to add one.';
    await reply(
      env,
      id,
      (rows.length
        ? 'Linked applications:\n' + rows.map((row) => {
            const mode = Number(row.immediate) === 0 ? 'digest' : 'immediate';
            return '- ' + row.application_number + ' (' + row.embassy + ') — ' + mode;
          }).join('\n') + '\n\nChat mode: ' + digestStatus(current.frequency, current.hour, current.timeZone) +
          '\nDelivery hour: ' + formatDigestHour(current.hour) + ' ' + current.timeZone
        : 'No applications linked. Open the tracker and press “Get alerts on Telegram”.') +
        officeLine
    );
    return json({ ok: true });
  }

  await reply(env, id, HELP_TEXT);
  return json({ ok: true });
}
