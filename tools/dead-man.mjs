/**
 * Per-office freshness dead-man check.
 *
 * The uptime workflow and the Cloudflare Worker both run this, but only the
 * Worker is independent of GitHub's scheduler. The limit is the office's own
 * publication cadence plus one day of slack, not one flat age for every office.
 */

const DAY_MS = 86400000;

export function officeAgeDays(office, now = Date.now()) {
  const last = Date.parse(
    (office && (office.last_success_at || office.checked_at)) || ''
  );
  if (!Number.isFinite(last)) return Infinity;
  return Math.max(0, (now - last) / DAY_MS);
}

export function officeLimitDays(office) {
  const cadence = Number(office && office.cadence_days);
  return (Number.isFinite(cadence) && cadence > 0 ? cadence : 7) + 1;
}

/**
 * Offices whose last successful read is older than cadence + 1 day.
 *
 * A missing or unparsable timestamp is stale: a monitor that cannot prove a
 * recent read must not report the office as healthy.
 */
export function staleOffices(freshness, now = Date.now()) {
  return ((freshness && freshness.offices) || []).filter(
    (office) => officeAgeDays(office, now) > officeLimitDays(office)
  );
}

export function formatStaleOffice(office, now = Date.now()) {
  const age = officeAgeDays(office, now);
  const limit = officeLimitDays(office);
  const last = office && office.last_success_at ? office.last_success_at : 'never';
  const ageLabel = Number.isFinite(age) ? `${age.toFixed(1)}d` : 'unknown';
  return `${office && (office.name || office.slug) ? office.name || office.slug : 'unknown office'}: last success ${last}, age ${ageLabel} > limit ${limit}d`;
}

function isoDate(value) {
  const text = String(value || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const parsed = Date.parse(`${text}T00:00:00Z`);
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed).toISOString().slice(0, 10) === text ? text : null;
}

/**
 * The run date of a row backed by a real Stamp 1G read. Carried-forward rows
 * copy an old date because the source was unreadable, and other stamp
 * categories cannot prove the 1G source was read; neither counts.
 */
function verifiedStamp1gRunDate(row, today) {
  if (!row || row.carried_forward) return null;
  if (String(row.category || '1G') !== '1G') return null;
  if (!isoDate(row.processing_date)) return null;
  const runDate = isoDate(row.run_date);
  if (!runDate || runDate > today) return null;
  return runDate;
}

/**
 * The newest run date backed by a real Stamp 1G read. Carried-forward rows
 * copy an old date because the source was unreadable, and other stamp
 * categories cannot prove the 1G source was read; neither resets the streak.
 */
export function stamp1gLastVerified(rows, now = Date.now()) {
  const current = new Date(now);
  if (!Number.isFinite(current.getTime())) return null;
  const today = current.toISOString().slice(0, 10);
  let latest = null;
  for (const row of Array.isArray(rows) ? rows : []) {
    const runDate = verifiedStamp1gRunDate(row, today);
    if (runDate && (!latest || runDate > latest)) latest = runDate;
  }
  return latest;
}

/**
 * Whole UTC calendar days after the newest verified Stamp 1G row. One means
 * today is the first missing day; two is the stale-source alert threshold.
 */
export function stamp1gMissingDays(rows, now = Date.now()) {
  const last = stamp1gLastVerified(rows, now);
  if (!last) return Infinity;
  const lastMs = Date.parse(`${last}T00:00:00Z`);
  if (!Number.isFinite(lastMs)) return Infinity;
  const current = new Date(now);
  const todayMs = Date.UTC(
    current.getUTCFullYear(),
    current.getUTCMonth(),
    current.getUTCDate()
  );
  return Math.max(0, Math.round((todayMs - lastMs) / DAY_MS));
}

const FINAL_ATTEMPT_UTC_MINUTE = 18 * 60 + 10;

/** The scheduled 18:10 UTC attempt is the first point a missing day alerts. */
export function stamp1gFinalAttemptReached(now = Date.now()) {
  const current = new Date(now);
  return Number.isFinite(current.getTime())
    && current.getUTCHours() * 60 + current.getUTCMinutes() >= FINAL_ATTEMPT_UTC_MINUTE;
}

export function stamp1gIsStale(rows, now = Date.now()) {
  return stamp1gFinalAttemptReached(now) && stamp1gMissingDays(rows, now) >= 2;
}

/**
 * The most recent completed UTC day with no verified 1G row, or null when
 * every completed day has one.
 *
 * The workflow records a blocked final attempt as a skipped attempt, so the
 * run stays green. This check is the day-level alert: once a UTC day is over
 * without a verified observation, the monitor must not wait for a second day.
 * Check that day's own row rather than the newest row: an observation made
 * just after midnight must not hide a day that ended without one. Carried-
 * forward placeholders never satisfy it.
 */
export function stamp1gMissingCompletedDay(rows, now = Date.now()) {
  const current = new Date(now);
  if (!Number.isFinite(current.getTime())) return null;
  const today = current.toISOString().slice(0, 10);
  const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - DAY_MS)
    .toISOString().slice(0, 10);
  for (const row of Array.isArray(rows) ? rows : []) {
    if (verifiedStamp1gRunDate(row, today) === yesterday) return null;
  }
  return yesterday;
}

export function formatMissingCompletedDay(rows, now = Date.now()) {
  const day = stamp1gMissingCompletedDay(rows, now);
  if (!day) return '';
  const last = stamp1gLastVerified(rows, now);
  return `Stamp 1G: no verified observation for ${day} `
    + `(newest verified ${last || 'never'}; alert at one completed day)`;
}

export function formatStaleStamp1G(rows, now = Date.now()) {
  const last = stamp1gLastVerified(rows, now);
  if (!last) return 'Stamp 1G: no verified observation on record';
  const missing = stamp1gMissingDays(rows, now);
  return `Stamp 1G: last verified ${last}, ${missing} consecutive day(s) without a verified observation (alert at 2)`;
}

/**
 * Non-embassy streams (Stamp 1G, permits, community timelines) carry the same
 * contract: a successful observation, the last attempt and a reason when the
 * latest attempt failed. A missing record is not healthy.
 */
export function staleStreams(freshness, now = Date.now()) {
  return ((freshness && freshness.streams) || []).filter((stream) => {
    if (!stream) return false;
    if (stream.status === 'failed' || stream.status === 'unknown') return true;
    const last = Date.parse(stream.last_success_at || '');
    if (!Number.isFinite(last)) return true;
    const age = (now - last) / DAY_MS;
    const limit = (Number(stream.cadence_days) || 1) + 1;
    return age > limit;
  });
}

export function formatStaleStream(stream) {
  const name = stream && (stream.name || stream.id) ? stream.name || stream.id : 'unknown stream';
  const reason = stream && stream.failure_reason ? `: ${stream.failure_reason}` : '';
  const last = stream && stream.last_success_at ? stream.last_success_at : 'never';
  return `${name}: ${stream && stream.status ? stream.status : 'unknown'} (last success ${last})${reason}`;
}
