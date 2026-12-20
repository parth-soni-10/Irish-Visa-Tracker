/**
 * Cron-secret authentication shared by the alert, digest and broadcast routes.
 *
 * Only the `X-Cron-Secret` header is accepted. A query-string secret would be
 * copied into request logs, proxy logs and cache keys, so a caller that puts it
 * in the URL is rejected.
 */

/** Compare two strings byte by byte without an early exit. */
export function secretsMatch(provided, expected) {
  const left = new TextEncoder().encode(String(provided || ''));
  const right = new TextEncoder().encode(String(expected || ''));
  let diff = left.length ^ right.length;
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    diff |= (left[index] || 0) ^ (right[index] || 0);
  }
  return diff === 0 && left.length > 0 && right.length > 0;
}

export function readCronSecret(request) {
  return request.headers.get('X-Cron-Secret') || '';
}

export function authorizedCron(request, env) {
  const expected = String((env && (env.ALERTS_CRON_SECRET || env.SCRAPER_CRON_SECRET)) || '');
  if (!expected) return false;
  return secretsMatch(readCronSecret(request), expected);
}
