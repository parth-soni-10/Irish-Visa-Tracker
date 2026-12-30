/**
 * Privacy-light product conversion events.
 *
 * Only a fixed vocabulary, a surface name, an optional public application
 * number and an in-memory page-session key are stored. No email, IP address,
 * cookie, persistent identifier or free text is accepted, so this cannot become
 * a shadow analytics profile.
 */

import { OFFICE_SLUGS } from '../../../shared/offices.js';
import { readJsonBody } from './_json-body.js';

export const CLIENT_EVENTS = new Set([
  'homepage_view',
  'search_started',
  'alert_cta_view',
  'alert_telegram_click',
  'alert_telegram_opened',
  'watchlist_added',
  'application_search',
  'office_selected',
  'search_invalid_format',
  'search_match_office',
  'search_no_result',
  'search_result_useful',
  'search_result_not_useful',
  'bulk_check',
  'pwa_install_click',
  'alert_prompt_view',
  'alert_telegram_link_confirmed',
  'official_source_click'
]);

// These are written by the delivery path, never accepted from a browser.
export const SERVER_EVENTS = new Set(['alert_telegram_linked', 'alert_first_delivery', 'alert_delivery_failed']);
export const EVENTS = new Set([...CLIENT_EVENTS, ...SERVER_EVENTS]);


const DEVICES = new Set(['mobile', 'desktop', 'unknown']);
const OFFICES = new Set([...OFFICE_SLUGS, 'all']);
const SESSION_ID = /^[A-Za-z0-9_-]{8,64}$/;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
  });
}

function cleanSource(value) {
  return String(value || 'web').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 40) || 'web';
}

function cleanSessionId(value) {
  const sessionId = String(value || '').trim();
  return SESSION_ID.test(sessionId) ? sessionId : null;
}

function cleanDevice(value) {
  const device = String(value || '').toLowerCase();
  return DEVICES.has(device) ? device : null;
}

function cleanOffice(value) {
  const office = String(value || '').toLowerCase();
  return OFFICES.has(office) ? office : null;
}

function cleanApplicationNumber(value) {
  const applicationNumber = String(value || '');
  return /^\d{8}$/.test(applicationNumber) ? applicationNumber : null;
}

async function insertEvent(env, event, fields = {}, options = {}) {
  const values = [
    event,
    cleanSource(fields.source),
    fields.applicationNumber || null,
    fields.device || null,
    cleanOffice(fields.office),
    fields.sessionId || null
  ];
  if (options.dedupe === false) {
    await env.DB.prepare(
      'INSERT INTO conversion_events (event, source, application_number, device, office, session_id) VALUES (?, ?, ?, ?, ?, ?)'
    ).bind(...values).run();
    return;
  }
  // Browser retries and double-fired beacons of the same event in the same
  // second collapse; a later intentional action still records a new row.
  await env.DB.prepare(`
    INSERT INTO conversion_events (event, source, application_number, device, office, session_id)
    SELECT ?1, ?2, ?3, ?4, ?5, ?6
    WHERE NOT EXISTS (
      SELECT 1 FROM conversion_events
      WHERE event = ?1 AND source = ?2 AND application_number IS ?3
        AND device IS ?4 AND office IS ?5 AND session_id IS ?6
        AND created_at >= datetime('now', '-1 second')
    )
  `).bind(...values).run();
}

/** Write a server-side activation event. Delivery failures must not take the
 *  alert path down, so this is best-effort and never throws. */
export async function recordConversionEvent(env, event, options = {}) {
  if (!env || !env.DB || !SERVER_EVENTS.has(event)) return false;
  try {
    const { ensureSchema } = await import('../data/db-schema.js');
    await ensureSchema(env.DB);
    await insertEvent(env, event, options, { dedupe: false });
    return true;
  } catch (error) {
    console.warn('Conversion event store failed:', error.message);
    return false;
  }
}

export async function handleEvents(request, env) {
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!env.DB) return json({ error: 'Database not configured' }, 503);

  const parsed = await readJsonBody(request, 4096);
  if (parsed.tooLarge) return json({ error: 'Payload too large' }, 413);
  if (parsed.invalid) return json({ error: 'Invalid JSON' }, 400);
  const body = parsed.body;

  const event = String(body.event || '').trim();
  if (!EVENTS.has(event)) return json({ error: 'Unknown event' }, 400);
  if (SERVER_EVENTS.has(event)) return json({ error: 'Server-only event' }, 400);
  const sessionId = cleanSessionId(body.session_id);

  // A page-session key caps event floods without requiring a persistent
  // identifier. Browsers that predate this field still get the same budget,
  // keyed by client IP for that window.
  const { checkRateLimit, getClientIp } = await import('../data/rate-limit.js');
  const decision = await checkRateLimit(env, {
    bucket: 'conversion_event',
    subject: sessionId || getClientIp(request),
    limit: 40,
    windowSeconds: 60
  });
  if (!decision.allowed) return json({ error: 'Event rate limit exceeded' }, 429);

  try {
    const { ensureSchema } = await import('../data/db-schema.js');
    await ensureSchema(env.DB);
    await insertEvent(env, event, {
      source: body.source,
      applicationNumber: cleanApplicationNumber(body.application_number),
      device: cleanDevice(body.device),
      office: cleanOffice(body.office),
      sessionId
    });
    return json({ ok: true }, 202);
  } catch (error) {
    console.error('Conversion event store failed:', error.message);
    return json({ error: 'Event store unavailable' }, 503);
  }
}
