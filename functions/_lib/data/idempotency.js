/**
 * Durable write-path claims.
 *
 * A claim is a primary-key insert into idempotency_keys. D1 serialises writes,
 * so two requests that arrive in the same millisecond cannot both win the same
 * claim: the second gets meta.changes === 0. Callers perform the side effect
 * only after winning, and release the claim when the side effect definitely did
 * not happen (validation failure, rate limit, provider rejection) so a retry
 * can try again. A successful side effect leaves the claim in place.
 */

import { ensureSchema } from './db-schema.js';

/** D1 reports the affected row count on meta.changes; older test doubles do not. */
export function claimSucceeded(result) {
  const meta = result && result.meta;
  if (!meta || meta.changes === undefined || meta.changes === null) return true;
  return Number(meta.changes) > 0;
}

/**
 * Try to claim (scope, key). Returns true only for the request that inserted
 * the row, false when another request already holds the claim.
 */
export async function claimKey(env, scope, key) {
  if (!env || !env.DB) throw new Error('Database not configured');
  await ensureSchema(env.DB);
  const result = await env.DB.prepare(
    'INSERT OR IGNORE INTO idempotency_keys (scope, key) VALUES (?, ?)'
  ).bind(String(scope), String(key)).run();
  return claimSucceeded(result);
}

/** Release a claim after a failed attempt so a later retry is not blocked. */
export async function releaseKey(env, scope, key) {
  if (!env || !env.DB) return false;
  try {
    const result = await env.DB.prepare(
      'DELETE FROM idempotency_keys WHERE scope = ? AND key = ?'
    ).bind(String(scope), String(key)).run();
    return claimSucceeded(result);
  } catch {
    return false;
  }
}
