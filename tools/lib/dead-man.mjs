/**
 * Per-office freshness dead-man check.
 *
 * Two independent failures are checked. A report is overdue when the first
 * expected file after its report date has passed, even if the scraper is still
 * reading the source successfully; that is how a stranded data PR surfaces.
 * Separately, an office is stale when its last successful read is older than
 * its own publication cadence plus one day of slack, not one flat age for every
 * office.
 */

const DAY_MS = 86400000;

// ISD updates the IRP renewal table weekly, normally on Monday. The table
// therefore cannot produce a new verified observation every calendar day; a
// carried-forward row between updates is expected, not a stream failure.
export const STAMP_1G_CADENCE_DAYS = 7;
export const STAMP_1G_ALERT_AFTER_DAYS = STAMP_1G_CADENCE_DAYS + 1;

export function officeAgeDays(office, now = Date.now()) {
  const last = Date.parse(
    (office && (office.last_read_at || office.last_success_at || office.checked_at)) || ''
  );
  if (!Number.isFinite(last)) return Infinity;
  return Math.max(0, (now - last) / DAY_MS);
}

export function officeLimitDays(office) {
  const cadence = Number(office && office.cadence_days);
  return (Number.isFinite(cadence) && cadence > 0 ? cadence : 7) + 1;
}

/**
 * Does a reviewed source gap cover this office's latest report?
 *
 * The gap names one office and one report date, so it excuses only the report
 * that could not be checked: a newer official file moves `report_date` and the
 * entry stops matching. An expired or future-dated review never applies, in
 * the same way as the Stamp 1G gap ledger.
 */
export function officeGapActive(office, now = Date.now()) {
  const gap = office && office.reviewed_gap;
  if (!gap || typeof gap !== 'object') return false;
  const report = isoDate(office.report_date);
  if (!report || isoDate(gap.report_date) !== report) return false;
  const today = new Date(now).toISOString().slice(0, 10);
  if (gap.reviewed_at && String(gap.reviewed_at).slice(0, 10) > today) return false;
  if (gap.expires_at && String(gap.expires_at).slice(0, 10) < today) return false;
  return true;
}

/**
 * An office whose latest dated report is past due at probe time.
 *
 * `due_at` is derived from the report date and the office's publication
 * schedule. It is checked against `now`, not only against the build-time
 * `overdue` flag: a site built before the due date would otherwise keep that
 * flag false while a stranded data PR leaves the report stale.
 */
export function officePublicationOverdue(office, now = Date.now()) {
  if (!office) return false;
  // Snapshot and error offices have no dated publication promise. A snapshot
  // can carry an old report_date and a raw overdue flag; an error is reported
  // by the operational read-age path, not as a missing dated report.
  if (office.snapshot === true || office.status === 'error') return false;
  if (office.publication_status === 'error' || office.publication_status === 'snapshot') return false;
  // A reviewed gap names this exact report date. The page still shows the
  // overdue window, but the monitor must not call a report missed when the
  // source itself could not be read, or a readable source still offers only
  // this report and has not published the next one yet.
  if (officeGapActive(office, now)) return false;

  const dueAt = isoDate(office.due_at);
  const today = new Date(now).toISOString().slice(0, 10);
  // The freshness payload is written by the last scrape run. Before the next
  // run finishes, the probe still holds yesterday's report_date, so comparing
  // due_at with the probe date can call a report overdue before the day's
  // scrape has read the source. When the payload records its last attempt,
  // judge overdue against that scrape date instead.
  const lastAttempt = isoDate(office.last_attempt_at);
  const judgedDay = lastAttempt || today;
  if (dueAt && judgedDay && dueAt < judgedDay) return true;
  // The last scrape ran on or before the due date: its own overdue flags come
  // from that same run and cannot be newer than the check it performed.
  if (lastAttempt && dueAt) return false;
  if (office.publication_status === 'overdue') return true;
  // The canonical status is authoritative when present; the raw bool is only
  // for older freshness payloads that predate publication_status.
  if (office.publication_status) return false;
  return office.overdue === true;
}

/**
 * Offices whose latest report is overdue on the publication schedule, or whose
 * last successful read is older than cadence + 1 day.
 *
 * A missing or unparsable read timestamp is stale: a monitor that cannot prove
 * a recent read must not report the office as healthy. Publication overdue is
 * separate: a scraper can read the same old file every day, so the read age
 * cannot prove the report itself is current.
 */
/**
 * A readable source that still returns its newest official report, but the
 * next report is overdue. This is "waiting on official publication", not a
 * source failure: the latest ingest succeeded, the file it returned is the one
 * the manifest already shows, and the operational read is still within its
 * cadence limit.
 *
 * An error status, a failed or missing ingest attempt, a different report date
 * (missing published file), or an old successful read is not waiting and still
 * fails the monitor.
 */
export function officeWaitingOnPublication(office, { attempt, now = Date.now() } = {}) {
  const record = office || {};
  if (!attempt || String(attempt.outcome || '').toLowerCase() !== 'success') return false;
  if (record.status === 'error') return false;
  if (!officePublicationOverdue(record, now)) return false;
  const reportDate = isoDate(record.report_date);
  const attemptDate = isoDate(attempt.report_date);
  if (!reportDate || !attemptDate || attemptDate !== reportDate) return false;
  return officeAgeDays(record, now) <= officeLimitDays(record);
}

/** Offices that are readable and only waiting on the next official report. */
export function waitingOnPublication(freshness, now = Date.now(), { attempts } = {}) {
  const latest = attempts && attempts.offices && typeof attempts.offices === 'object'
    ? attempts.offices
    : {};
  return ((freshness && freshness.offices) || []).filter((office) => {
    if (!office) return false;
    const attempt = latest[`embassy-ingest:${office.slug}`];
    return officeWaitingOnPublication(office, { attempt, now });
  });
}

export function staleOffices(freshness, now = Date.now(), { attempts } = {}) {
  const latest = attempts && attempts.offices && typeof attempts.offices === 'object'
    ? attempts.offices
    : {};
  return ((freshness && freshness.offices) || []).filter((office) => {
    if (!office) return false;
    if (office.status === 'error' || office.operational_status === 'down') return true;
    const attempt = latest[`embassy-ingest:${office.slug}`];
    if (officeWaitingOnPublication(office, { attempt, now })) return false;
    return officePublicationOverdue(office, now)
      || officeAgeDays(office, now) > officeLimitDays(office);
  });
}

export function formatStaleOffice(office, now = Date.now(), { attempt } = {}) {
  const name = office && (office.name || office.slug) ? office.name || office.slug : 'unknown office';
  const last = office && (office.last_read_at || office.last_success_at) ? (office.last_read_at || office.last_success_at) : 'never';
  if (officePublicationOverdue(office, now)) {
    const report = office && office.report_date ? `report ${office.report_date}` : 'report';
    const due = office && office.due_at ? ` overdue since ${office.due_at}` : ' overdue';
    const reportDate = office && office.report_date ? String(office.report_date).slice(0, 10) : '';
    const attemptDate = attempt && attempt.report_date ? String(attempt.report_date).slice(0, 10) : '';
    const sourceNote = attempt
      && attempt.outcome === 'success'
      && reportDate
      && attemptDate === reportDate
      ? `; the source was readable at ${attempt.attempted_at || 'the last attempt'} and still returned report ${attemptDate}; waiting for the next official file`
        + (attempt.source_url ? ` (${attempt.source_url})` : '')
      : '';
    return `${name}: ${report}${due} (last success ${last})${sourceNote}`;
  }
  const age = officeAgeDays(office, now);
  const limit = officeLimitDays(office);
  const ageLabel = Number.isFinite(age) ? `${age.toFixed(1)}d` : 'unknown';
  return `${name}: last success ${last}, age ${ageLabel} > limit ${limit}d`;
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
 * today is the first missing day; STAMP_1G_ALERT_AFTER_DAYS is the threshold.
 */
export function stamp1gMissingDays(rows, now = Date.now()) {
  // lastVerified already rejected malformed and future dates, so this is a
  // real past midnight and the difference is a whole number of days.
  const last = stamp1gLastVerified(rows, now);
  if (!last) return Infinity;
  const current = new Date(now);
  const todayMs = Date.UTC(
    current.getUTCFullYear(),
    current.getUTCMonth(),
    current.getUTCDate()
  );
  return (todayMs - Date.parse(`${last}T00:00:00Z`)) / DAY_MS;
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

/**
 * Is the Stamp 1G source overdue with nothing explaining it?
 *
 * A verified read inside the weekly cadence plus one day of slack is current.
 * Past that, the ledger can excuse the days it names - but only days: a history
 * with no verified read at all is stale however much of it the ledger covers,
 * because reviewing a day never proves the source was read.
 */
export function stamp1gIsStale(rows, now = Date.now(), { knownGaps = [] } = {}) {
  if (!stamp1gLastVerified(rows, now)) return true;
  if (stamp1gMissingDays(rows, now) <= STAMP_1G_ALERT_AFTER_DAYS) return false;
  // Past the threshold yesterday is unverified by construction, so a missing
  // day always exists here and needs no separate empty-ledger branch.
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
  const gaps = new Set(knownGaps);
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

export function formatStaleStamp1G(rows, now = Date.now(), { attempt } = {}) {
  const last = stamp1gLastVerified(rows, now);
  if (!last) return 'Stamp 1G: no verified observation on record';
  const missing = stamp1gMissingDays(rows, now);
  const attemptNote = attempt && attempt.reason
    ? `; last attempt ${attempt.attempted_at || 'unknown time'}: ${attempt.outcome || 'attempt'} - ${attempt.reason}`
    : '';
  return `Stamp 1G: last verified ${last}, ${missing} day(s) without a verified observation `
    + `(weekly source; alert after ${STAMP_1G_ALERT_AFTER_DAYS})${attemptNote}`;
}

/**
 * Non-embassy streams (Stamp 1G and permits) carry the same
 * contract: a successful observation, the last attempt and a reason when the
 * latest attempt failed. A missing record is not healthy.
 */
export function staleStreams(freshness, now = Date.now(), { skipIds = [] } = {}) {
  const skipped = new Set(skipIds);
  return ((freshness && freshness.streams) || []).filter((stream) => {
    if (!stream) return false;
    if (skipped.has(stream.id)) return false;
    // The weekly 1G verdict needs the raw rows and the reviewed-gap ledger, so
    // it is decided where both are at hand (the raw check, and streamStatus for
    // the record). Re-deriving it from age here is what made this filter
    // disagree with the monitor whenever a reviewed gap covered the window.
    if (stream.id === 'stamp-1g' && typeof stream.stale === 'boolean') return stream.stale;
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