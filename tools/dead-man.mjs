/**
 * Per-office freshness dead-man check.
 *
 * The uptime workflow and the Cloudflare Worker both run this, but only the
 * Worker is independent of GitHub's scheduler. The limit is the office's own
 * publication cadence plus one day of slack, not one flat age for every office.
 */

const DAY_MS = 86400000;

// ISD updates the IRP renewal table weekly, normally on Monday. The table
// therefore cannot produce a new verified observation every calendar day; a
// carried-forward row between updates is expected, not a stream failure.
export const STAMP_1G_CADENCE_DAYS = 7;
const STAMP_1G_ALERT_AFTER_DAYS = STAMP_1G_CADENCE_DAYS + 1;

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
    if (!row || row.carried_forward) continue;
    if (String(row.category || '1G') !== '1G') continue;
    if (!isoDate(row.processing_date)) continue;
    const runDate = isoDate(row.run_date);
    if (!runDate || runDate > today) continue;
    if (!latest || runDate > latest) latest = runDate;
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

/**
 * Dates a person has reviewed as an accepted, unresolved source gap.
 *
 * Only the named stream, only the exact date, and only while the review has not
 * expired. The ledger suppresses the alert; it never creates a row.
 */
export function reviewableKnownGaps(ledger, { stream = 'stamp-1g', now = Date.now() } = {}) {
  const today = new Date(now).toISOString().slice(0, 10);
  const entries = ledger && ledger.streams && Array.isArray(ledger.streams[stream])
    ? ledger.streams[stream]
    : [];
  const dates = new Set();
  for (const entry of entries) {
    const date = isoDate(entry && entry.date);
    if (!date || date > today) continue;
    if (entry.reviewed_at && String(entry.reviewed_at).slice(0, 10) > today) continue;
    if (entry.expires_at && String(entry.expires_at).slice(0, 10) < today) continue;
    dates.add(date);
  }
  return dates;
}

function gapSet(value) {
  if (value instanceof Set) return value;
  if (Array.isArray(value)) return new Set(value);
  return new Set();
}

export function stamp1gIsStale(rows, now = Date.now(), { knownGaps = [] } = {}) {
  // Allow the source's weekly cadence plus one day of slack. Carried-forward
  // rows between updates must not turn this into a daily alert.
  if (stamp1gMissingDays(rows, now) <= STAMP_1G_ALERT_AFTER_DAYS) return false;
  // A ledger excuses individual days; it can never prove the source was read.
  // A history with no verified observation at all is stale whatever the ledger
  // covers, so a fully reviewed run of carried days cannot pass.
  if (!stamp1gLastVerified(rows, now)) return true;
  // With a ledger, a run is stale only when at least one completed day is
  // missing and has not been reviewed. A reviewed source gap is quiet; an
  // unreviewed day inside the overdue window still alerts.
  if (!gapSet(knownGaps).size) return true;
  return stamp1gMissingCompletedDays(rows, now, { knownGaps }).length > 0;
}

/**
 * Completed UTC days with no verified 1G row, oldest first.
 *
 * A later day's real observation must not hide an earlier carried day: the
 * carried row is still only a placeholder, so its date remains an unresolved
 * gap until a real 1G observation for that same date exists. Yesterday is also
 * checked directly, because a day with no row at all is still a completed day
 * without an observation. Older days with no row cannot be distinguished from
 * normal source gaps, so only carried rows are retained for them.
 */
export function stamp1gMissingCompletedDays(rows, now = Date.now(), { knownGaps = [] } = {}) {
  const current = new Date(now);
  if (!Number.isFinite(current.getTime())) return [];
  const gaps = gapSet(knownGaps);
  const today = current.toISOString().slice(0, 10);
  const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - DAY_MS)
    .toISOString().slice(0, 10);
  const verified = new Set();
  const unverified = new Set();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || String(row.category || '1G') !== '1G') continue;
    const day = isoDate(row.run_date);
    if (!day || day > yesterday) continue;
    if (row.carried_forward) {
      unverified.add(day);
    } else if (isoDate(row.processing_date)) {
      verified.add(day);
    }
  }
  if (!verified.has(yesterday)) unverified.add(yesterday);
  return [...unverified]
    .filter((day) => !verified.has(day) && !gaps.has(day))
    .sort();
}

/** The oldest completed UTC day with no verified 1G row, or null. */
export function stamp1gMissingCompletedDay(rows, now = Date.now(), options = {}) {
  return stamp1gMissingCompletedDays(rows, now, options)[0] || null;
}

export function formatMissingCompletedDay(rows, now = Date.now(), options = {}) {
  const days = stamp1gMissingCompletedDays(rows, now, options);
  if (!days.length) return '';
  const last = stamp1gLastVerified(rows, now);
  return `Stamp 1G: no verified observation for ${days.join(', ')} `
    + `(last verified ${last || 'never'}; a later day does not clear a carried day)`;
}

export function formatStaleStamp1G(rows, now = Date.now()) {
  const last = stamp1gLastVerified(rows, now);
  if (!last) return 'Stamp 1G: no verified observation on record';
  const missing = stamp1gMissingDays(rows, now);
  return `Stamp 1G: last verified ${last}, ${missing} day(s) without a verified observation `
    + `(weekly source; alert after ${STAMP_1G_ALERT_AFTER_DAYS})`;
}

/**
 * Non-embassy streams (Stamp 1G, permits, community timelines) carry the same
 * contract: a successful observation, the last attempt and a reason when the
 * latest attempt failed. A missing record is not healthy.
 */
export function staleStreams(freshness, now = Date.now(), { skipIds = [] } = {}) {
  const skipped = new Set(skipIds);
  return ((freshness && freshness.streams) || []).filter((stream) => {
    if (!stream) return false;
    if (skipped.has(stream.id)) return false;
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