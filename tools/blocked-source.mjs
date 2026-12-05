/**
 * One definition of "the office source blocked us", shared by the ingester and
 * the build-time gate.
 *
 * A blocked source is a recorded gap, not a code failure: the office keeps its
 * previous published snapshot, the manifest records why the refresh failed, and
 * the run stays green. Anything else - a shape change, an empty table, a
 * monotonicity break - must still turn the run red.
 */
export const BLOCKED_SOURCE_NOTE =
  /HTTP 403|Cloudflare challenge|Just a moment|Internet Archive|Save Page Now/i;

export function isBlockedSourceNote(note) {
  return BLOCKED_SOURCE_NOTE.test(String(note || ''));
}
