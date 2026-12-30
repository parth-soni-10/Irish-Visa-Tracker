/**
 * Privacy-light browser error reports.
 *
 * A report is a fixed failure kind plus the page pathname. Messages, stacks,
 * query strings, application numbers, IP addresses and cookies are never
 * accepted. The fixed vocabulary keeps the table useful for spotting a broken
 * deploy without turning it into a shadow analytics log.
 */

import { readJsonBody } from './_json-body.js';

const KINDS = new Set([
  'script_error',
  'unhandled_rejection',
  'chunk_load',
  'api_error',
  'api_timeout'
]);

const MAX_BODY_BYTES = 4096;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
  });
}

export function sanitizePath(value) {
  const raw = String(value || '/').split('?')[0].split('#')[0];
  if (!raw.startsWith('/') || raw.length > 120) return '/';
  return /^\/[A-Za-z0-9/_-]*$/.test(raw) ? raw : '/';
}

export async function handleClientError(request, env) {
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!env.DB) return json({ error: 'Database not configured' }, 503);

  const parsed = await readJsonBody(request, MAX_BODY_BYTES);
  if (parsed.tooLarge) return json({ error: 'Payload too large' }, 413);
  if (parsed.invalid) return json({ error: 'Invalid JSON' }, 400);
  const body = parsed.body;

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return json({ error: 'Invalid report' }, 400);
  }

  const kind = String(body.kind || '').trim();
  if (!KINDS.has(kind)) return json({ error: 'Unknown error kind' }, 400);

  try {
    const { ensureSchema } = await import('../data/db-schema.js');
    await ensureSchema(env.DB);
    await env.DB.prepare(`
      INSERT INTO client_errors (kind, path)
      SELECT ?1, ?2
      WHERE NOT EXISTS (
        SELECT 1 FROM client_errors
        WHERE kind = ?1 AND path = ?2 AND created_at >= datetime('now', '-10 seconds')
      )
    `)
      .bind(kind, sanitizePath(body.path))
      .run();
    return json({ ok: true }, 202);
  } catch (error) {
    console.error('Client error store failed:', error.message);
    return json({ error: 'Error store unavailable' }, 503);
  }
}
