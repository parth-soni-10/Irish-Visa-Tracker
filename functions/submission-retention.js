/**
 * Retention for the two forms a person writes by hand.
 *
 * Kept apart from feedback-notify.js on purpose: the admin retention endpoint
 * prunes these rows on a schedule and has no reason to load the Telegram client
 * to do it.
 *
 * The window covers every form a person writes by hand: the /feedback page
 * (suggestions and complaints), the older suggestions form and data-error
 * reports.
 *
 * The schedule is the guarantee, not a backstop. Pruning on submission could
 * never bound a row's age, since the row that needs deleting is precisely one
 * nothing new follows.
 */

/** Suggestions and data-error reports are deleted this many days after arrival. */
export const FEEDBACK_RETENTION_DAYS = 7;

function changesOf(result) {
  const count = result && result.meta && result.meta.changes;
  return Number.isFinite(count) ? Number(count) : null;
}

const FEEDBACK_WHERE = "form IN ('suggestions', 'corrections', 'feedback') AND created_at < datetime('now', ?)";

/**
 * Count then delete suggestion and correction rows past the retention window.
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
  const found = expired && Number.isFinite(Number(expired.expired_rows))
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
  return { found, deleted: changesOf(result), ok };
}
