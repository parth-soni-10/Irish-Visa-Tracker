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
  return Number.isFinite(count) ? Number(count) : 0;
}

/**
 * Delete suggestion and correction rows past the retention window.
 *
 * Timeline rows are left alone: they feed the public community aggregate, and a
 * week of failed syncs must not silently erase them.
 *
 * @returns {Promise<number>} rows deleted, or 0 when the database is missing or the delete failed
 */
export async function deleteOldFeedbackRows(env) {
  if (!env || !env.DB) return 0;
  const result = await env.DB.prepare(
    "DELETE FROM submissions WHERE form IN ('suggestions', 'corrections', 'feedback') AND created_at < datetime('now', ?)"
  ).bind(`-${FEEDBACK_RETENTION_DAYS} days`).run().catch((error) => {
    console.warn('feedback retention delete failed:', error.message);
    return null;
  });
  return changesOf(result);
}
