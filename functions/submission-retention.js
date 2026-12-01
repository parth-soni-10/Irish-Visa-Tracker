/**
 * Retention for every feedback row a person writes by hand.
 *
 * Kept apart from feedback-notify.js on purpose: the admin retention endpoint
 * prunes these rows on a schedule and has no reason to load the Telegram client
 * to do it.
 *
 * The window covers every feedback row: the /feedback page (suggestions and
 * complaints), the older suggestions form and correction reports.
 *
 * This helper owns only the feedback-row part of retention; the admin endpoint
 * also prunes conversion events and rate-limit counters.
 *
 * The schedule is the guarantee, not a backstop. Pruning on submission could
 * never bound a row's age, since the row that needs deleting is precisely one
 * nothing new follows.
 */

/** Feedback rows are deleted this many days after arrival. */
export const FEEDBACK_RETENTION_DAYS = 7;

function changesOf(result) {
  const raw = result && result.meta ? result.meta.changes : undefined;
  if (raw === null || raw === undefined) return null;
  const count = Number(raw);
  return Number.isFinite(count) && count >= 0 ? count : null;
}

const FEEDBACK_WHERE = "form IN ('suggestions', 'corrections', 'feedback') AND created_at < datetime('now', ?)";

/**
 * Count then delete expired feedback rows: /feedback submissions, the older
 * suggestions form and correction reports.
 *
 * Timeline rows are left alone: they feed the public community aggregate, and a
 * week of failed syncs must not silently erase them.
 *
 * The expired count is taken first so the endpoint can report both numbers. A
 * caught D1 failure returns `ok: false` with the count it managed to read, so
 * the caller can fail the run without hiding the rows that needed pruning.
 *
 * @returns {Promise<{found: number|null, deleted: number|null, ok: boolean}>}
 *   expired rows found, rows deleted, and whether both statements succeeded.
 */
export async function pruneOldFeedbackRows(env) {
  if (!env || !env.DB) return { found: null, deleted: null, ok: false };
  let ok = true;
  const expired = await env.DB.prepare(
    `SELECT COUNT(*) AS expired_rows FROM submissions WHERE ${FEEDBACK_WHERE}`
  ).bind(`-${FEEDBACK_RETENTION_DAYS} days`).first().catch((error) => {
    console.warn('feedback retention count failed:', error.message);
    ok = false;
    return null;
  });
  const found = expired && expired.expired_rows !== null && expired.expired_rows !== undefined
    && Number.isFinite(Number(expired.expired_rows))
    ? Number(expired.expired_rows)
    : null;
  if (found === null) ok = false;
  const result = await env.DB.prepare(
    `DELETE FROM submissions WHERE ${FEEDBACK_WHERE}`
  ).bind(`-${FEEDBACK_RETENTION_DAYS} days`).run().catch((error) => {
    console.warn('feedback retention delete failed:', error.message);
    ok = false;
    return null;
  });
  const deleted = changesOf(result);
  if (deleted === null) ok = false;
  if (found !== null && deleted !== null && deleted < found) ok = false;
  return { found, deleted, ok };
}
