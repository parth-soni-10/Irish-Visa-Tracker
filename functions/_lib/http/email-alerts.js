/**
 * Email decision alerts through Mailjet.
 *
 * A visitor asks for one alert email with the latest published decision for an
 * application number and office. The address is used for that single send and
 * is never stored in D1. The request is limited to two emails per client IP
 * per Dublin calendar day, enforced with the durable rate-limit table.
 */

import { loadReportData } from '../data/report-data.js';
import { checkRateLimit, getClientIp } from '../data/rate-limit.js';
import { readJsonBody } from './_json-body.js';
import { EMAIL_PATTERN } from '../core/_router-shared.js';
import { findDecision, normalizeApplicationNumber } from '../telegram/digest.js';
import { OFFICE_NAMES, OFFICE_SLUGS } from '../../../shared/offices.js';
import { claimKey, releaseKey } from '../data/idempotency.js';

export const EMAIL_ALERT_PATH = '/api/alerts/email';
export const EMAIL_ALERT_LIMIT = 2;
export const MAILJET_SEND_URL = 'https://api.mailjet.com/v3.1/send';
const DEFAULT_FROM_EMAIL = 'soni.soni.parth@gmail.com';
const DEFAULT_FROM_NAME = 'Irish Visa Decision Tracker';
const DAY_MS = 24 * 60 * 60 * 1000;
const REQUEST_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

// Same-isolate in-flight fallback for older clients that do not send a
// request_id. The durable idempotency_keys row is the cross-isolate guard.
const inflightEmailRequests = new Set();

function json(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders
    }
  });
}

function dublinParts(ms) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Dublin',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(new Date(ms));
  const out = {};
  for (const part of parts) {
    if (part.type !== 'literal') out[part.type] = Number(part.value);
  }
  return out;
}

function dublinOffsetMs(ms) {
  const p = dublinParts(ms);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/**
 * The window from 00:00 to 00:00 in Europe/Dublin for the day that contains
 * `nowMs`. The window is 23 or 25 hours on Irish DST change days.
 */
export function dublinDayWindow(nowMs = Date.now()) {
  const p = dublinParts(nowMs);
  const startLocal = Date.UTC(p.year, p.month - 1, p.day);
  let start = startLocal - dublinOffsetMs(nowMs);
  start = startLocal - dublinOffsetMs(start);
  const nextLocal = startLocal + DAY_MS;
  let end = nextLocal - dublinOffsetMs(start);
  end = nextLocal - dublinOffsetMs(end);
  return {
    startMs: start,
    endMs: end,
    dateKey: `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`,
    retryAfter: Math.max(1, Math.ceil((end - nowMs) / 1000))
  };
}

export function mailjetConfig(env) {
  const key = String((env && (env.MAILJET_API_KEY || env.MAILJET_LOGIN)) || '').trim();
  const secret = String((env && (env.MAILJET_API_SECRET || env.MAILJET_PASSWORD)) || '').trim();
  const from = String((env && env.MAILJET_FROM_EMAIL) || DEFAULT_FROM_EMAIL).trim();
  return {
    configured: Boolean(key && secret),
    key,
    secret,
    from,
    fromName: String((env && env.MAILJET_FROM_NAME) || DEFAULT_FROM_NAME).trim()
  };
}

function basicAuth(key, secret) {
  const raw = key + ':' + secret;
  if (typeof btoa === 'function') return 'Basic ' + btoa(raw);
  return 'Basic ' + Buffer.from(raw, 'utf8').toString('base64');
}

function firstLine(value) {
  return String(value || '').replace(/\r/g, '').split('\n').map((line) => line.trim()).find(Boolean) || '';
}

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function longDate(iso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  if (!match) return String(iso || '');
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (Number.isNaN(date.getTime())) return String(iso || '');
  return date.toLocaleDateString('en-IE', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/**
 * Send one message through Mailjet. Returns the provider message id on a 2xx
 * response, or the first real provider error line. Credentials are never
 * included in the result or logged.
 */
export async function sendMailjetEmail(env, message, options = {}) {
  const config = mailjetConfig(env);
  if (!config.configured) {
    return { ok: false, status: 503, error: 'Mailjet API key and secret are not configured', messageId: '' };
  }
  const fetchImpl = options.fetchImpl || fetch;
  const payload = {
    Messages: [{
      From: { Email: config.from, Name: config.fromName },
      To: [{ Email: message.to }],
      Subject: message.subject,
      TextPart: message.text,
      HTMLPart: message.html
    }]
  };
  let response;
  try {
    response = await fetchImpl(MAILJET_SEND_URL, {
      method: 'POST',
      headers: {
        Authorization: basicAuth(config.key, config.secret),
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify(payload)
    });
  } catch (error) {
    return { ok: false, status: 502, error: 'Mailjet request failed: ' + firstLine(error && error.message), messageId: '' };
  }
  const raw = await response.text().catch(() => '');
  let body = null;
  try { body = raw ? JSON.parse(raw) : null; } catch { /* provider error page */ }
  if (response.ok) {
    const result = body && Array.isArray(body.Messages) ? body.Messages[0] : null;
    const to = result && Array.isArray(result.To) ? result.To[0] : null;
    const messageId = to && (to.MessageID || to.MessageUUID) ? String(to.MessageID || to.MessageUUID) : '';
    return { ok: true, status: response.status, error: '', messageId };
  }
  const providerLine = firstLine(raw)
    || firstLine(body && (body.ErrorMessage || body.error || body.message))
    || firstLine(response.headers.get('www-authenticate'))
    || firstLine(response.statusText)
    || 'HTTP ' + response.status;
  return {
    ok: false,
    status: response.status,
    error: 'Mailjet refused the message (HTTP ' + response.status + '): ' + providerLine,
    providerStatus: response.status,
    messageId: ''
  };
}

function knowDecision(rows, applicationNumber, embassy) {
  return findDecision(rows, applicationNumber, embassy);
}

export async function handleEmailAlert(request, env, options = {}) {
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const parsed = await readJsonBody(request, 4096);
  if (parsed.tooLarge) return json({ error: 'Payload too large' }, 413);
  if (parsed.invalid) return json({ error: 'Invalid JSON' }, 400);
  const body = parsed.body || {};

  const email = String(body.email || '').trim().toLowerCase();
  if (!email || email.length > 200 || !EMAIL_PATTERN.test(email)) {
    return json({ error: 'Enter a valid email address.' }, 400);
  }
  const applicationNumber = normalizeApplicationNumber(body.application_number);
  if (!/^\d{6,12}$/.test(applicationNumber)) {
    return json({ error: 'Enter a 6–12 digit application number.' }, 400);
  }
  const embassy = String(body.embassy || '').trim();
  if (!OFFICE_SLUGS.includes(embassy)) {
    return json({ error: 'Choose a valid visa office.' }, 400);
  }

  const config = mailjetConfig(env);
  if (!config.configured) {
    return json({ error: 'Email alerts are not configured on this deployment.' }, 503);
  }

  const requestId = String(body.request_id || '').trim();
  if (requestId && !REQUEST_ID_RE.test(requestId)) {
    return json({ error: 'Invalid request id.' }, 400);
  }
  let claimActive = false;
  if (requestId) {
    try {
      claimActive = await claimKey(env, 'email_alert', requestId);
    } catch (error) {
      console.error('Email alert claim failed:', error.message);
      return json({ error: 'Email alerts are not available right now.' }, 503);
    }
    if (!claimActive) return json({ ok: true, duplicate: true, sent: 0 });
  }
  const inflightKey = requestId
    ? null
    : [getClientIp(request), email, applicationNumber, embassy].join('|');
  if (inflightKey) {
    if (inflightEmailRequests.has(inflightKey)) return json({ ok: true, duplicate: true, sent: 0 });
    inflightEmailRequests.add(inflightKey);
  }
  try {
    const now = Number.isFinite(Number(options.now)) ? Number(options.now) : Date.now();
    const window = dublinDayWindow(now);
    const decision = await checkRateLimit(env, {
      bucket: 'email_alert',
      subject: getClientIp(request),
      limit: EMAIL_ALERT_LIMIT,
      windowStart: window.startMs,
      windowEnd: window.endMs
    });
    if (!decision.allowed) {
      return json({
        error: 'Limit reached: 2 alert emails per IP per day. Try again after midnight Dublin time.',
        limit: EMAIL_ALERT_LIMIT,
        resets_at: new Date(window.endMs).toISOString(),
        retry_after: decision.retryAfter
      }, 429, { 'Retry-After': String(decision.retryAfter || window.retryAfter) });
    }

    let report;
    try {
      report = await loadReportData(env, request);
    } catch (error) {
      console.error('Email alert report load failed:', error.message);
      return json({ error: 'Decision data is not available right now.' }, 503);
    }
    const row = knowDecision(report.rows || [], applicationNumber, embassy);
    if (!row) {
      return json({ error: 'No published decision was found for that application number at this office yet.' }, 404);
    }

    const officeName = OFFICE_NAMES[embassy] || embassy;
    const verdict = row.decision || 'Decision published';
    const dateText = longDate(row.date);
    const subject = 'Irish visa decision: application ' + applicationNumber + ' at ' + officeName;
    const trackerUrl = 'https://irishvisaupdatetracker.pages.dev/check?q=' + encodeURIComponent(applicationNumber);
    const text = [
      'Hello,',
      '',
      'An email alert was requested for application ' + applicationNumber + ' at ' + officeName + '.',
      '',
      'Published decision: ' + verdict,
      'Decision date: ' + dateText,
      '',
      'Check the tracker: ' + trackerUrl,
      '',
      'Your email address was used once to send this alert and is not stored by this tracker.'
    ].join('\n');
    const html = '<p>Hello,</p>' +
      '<p>An email alert was requested for application <strong>' + escapeHtml(applicationNumber) + '</strong> at <strong>' + escapeHtml(officeName) + '</strong>.</p>' +
      '<p>Published decision: <strong>' + escapeHtml(verdict) + '</strong><br>Decision date: ' + escapeHtml(dateText) + '</p>' +
      '<p><a href="' + escapeHtml(trackerUrl) + '">Check the tracker</a></p>' +
      '<p>Your email address was used once to send this alert and is not stored by this tracker.</p>';

    const sent = await sendMailjetEmail(env, { to: email, subject, text, html }, options);
    if (!sent.ok) {
      const status = sent.status === 503 ? 503 : 502;
      return json({
        error: sent.error,
        provider_status: sent.providerStatus || sent.status || null
      }, status);
    }

    claimActive = false;
    return json({
      ok: true,
      message_id: sent.messageId,
      provider_status: sent.status,
      sent_to: email,
      application_number: applicationNumber,
      office: embassy,
      decision: verdict,
      decision_date: row.date
    });
  } finally {
    if (inflightKey) inflightEmailRequests.delete(inflightKey);
    if (claimActive) await releaseKey(env, 'email_alert', requestId);
  }
}
