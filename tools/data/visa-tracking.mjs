/**
 * Build the weekly office view for /visa-tracking.
 *
 * The daily history stores one published figure per office per recorded day.
 * A weekly count is the change between the first and last recorded figures in
 * a Monday-Sunday week. A week needs at least two recorded days: one day is a
 * snapshot, not a comparison. When there is no history entry, the current
 * published file is the latest figure.
 */

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const HISTORY_START = '2026-12-12';

export function isoDay(value) {
  const day = String(value || '').slice(0, 10);
  return DATE_RE.test(day) ? day : '';
}

export function addDays(day, amount) {
  const date = new Date(`${isoDay(day)}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + Number(amount));
  return date.toISOString().slice(0, 10);
}

/** The Monday-Sunday window that contains the given day. */
export function weekWindow(day) {
  const date = new Date(`${isoDay(day)}T00:00:00Z`);
  const offset = (date.getUTCDay() + 6) % 7;
  const start = addDays(isoDay(day), -offset);
  return { start, end: addDays(start, 6) };
}

export function previousWeekWindow(day) {
  const current = weekWindow(day);
  return { start: addDays(current.start, -7), end: addDays(current.start, -1) };
}

export function weekLabel(week) {
  const [y1, m1, d1] = String(week.start).split('-');
  const [y2, m2, d2] = String(week.end).split('-');
  const first = `${Number(d1)} ${MONTHS[Number(m1) - 1]}`;
  const second = `${Number(d2)} ${MONTHS[Number(m2) - 1]}`;
  return y1 === y2 && m1 === m2
    ? `${Number(d1)}–${Number(d2)} ${MONTHS[Number(m1) - 1]} ${y1}`
    : `${first}–${second} ${y2}`;
}

function validEntry(entry) {
  return entry
    && typeof entry.office === 'string'
    && isoDay(entry.date)
    && Number.isFinite(Number(entry.decisions));
}

/** The days the history holds, and its first and last recorded day. */
export function historyCoverage(entries) {
  const days = new Set();
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (validEntry(entry)) days.add(isoDay(entry.date));
  }
  const ordered = [...days].sort();
  return { days: ordered.length, first: ordered[0] || '', last: ordered.at(-1) || '' };
}

const countText = (value) => Number(value).toLocaleString('en-IE');

/** The markup for one week in an office row. A single day is never a count. */
export function weekCell(week) {
  if (!week || !week.enough) {
    if (!week || week.days === 0) return '<dd class="tracking-pending">No days recorded yet.</dd>';
    if (week.days === 1) return '<dd class="tracking-pending">1 day recorded so far. A week needs two.</dd>';
    return `<dd class="tracking-pending">${countText(week.days)} days recorded so far. A week needs two.</dd>`;
  }
  if (week.revised) return '<dd class="tracking-pending">The published figure was revised lower. No weekly count.</dd>';
  return `<dd><strong>${countText(week.count)} decisions</strong><span class="tracking-days">from ${countText(week.days)} recorded days</span></dd>`;
}

/**
 * Count the change in one office's published figure over one week.
 * One day, duplicate days or no days return count: null.
 */
export function summarizeWeek(entries, office, week) {
  const days = new Map();
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (!validEntry(entry) || entry.office !== office) continue;
    const day = isoDay(entry.date);
    if (day < week.start || day > week.end) continue;
    days.set(day, { date: day, decisions: Number(entry.decisions), entry });
  }
  const ordered = [...days.values()].sort((a, b) => a.date.localeCompare(b.date));
  if (ordered.length < 2) {
    return {
      ...week,
      enough: false,
      revised: false,
      count: null,
      days: ordered.length,
      first: ordered[0] || null,
      last: ordered.at(-1) || null,
    };
  }
  const first = ordered[0];
  const last = ordered.at(-1);
  if (last.decisions < first.decisions) {
    return {
      ...week,
      enough: true,
      revised: true,
      count: null,
      days: ordered.length,
      first,
      last,
    };
  }
  return {
    ...week,
    enough: true,
    revised: false,
    count: last.decisions - first.decisions,
    days: ordered.length,
    first,
    last,
  };
}

/**
 * Build one row per office. `offices` are the manifest records; their latest
 * published figure is the fallback when the daily history has no newer entry.
 * With no `today`, the newest recorded day anchors the weeks, so a page built
 * on a later day still describes the history it carries.
 */
export function buildVisaTracking({ history, offices, today = '' } = {}) {
  const entries = Array.isArray(history?.entries) ? history.entries.filter(validEntry) : [];
  const latestRecorded = entries.reduce(
    (latest, entry) => (isoDay(entry.date) > latest ? isoDay(entry.date) : latest), '',
  );
  const day = isoDay(today) || latestRecorded || HISTORY_START;
  const current = weekWindow(day);
  const previous = previousWeekWindow(day);
  const rows = (Array.isArray(offices) ? offices : []).map((office) => {
    const slug = String(office?.slug || '');
    const officeEntries = entries
      .filter((entry) => entry.office === slug)
      .sort((a, b) => isoDay(a.date).localeCompare(isoDay(b.date)));
    const latestEntry = officeEntries.at(-1) || null;
    const manifestLatest = {
      decisions: Number(office?.decisions) || 0,
      reportDate: isoDay(office?.report_date),
      recordedDate: null,
    };
    const historyLatest = latestEntry ? {
      decisions: Number(latestEntry.decisions),
      reportDate: isoDay(latestEntry.report_date),
      recordedDate: isoDay(latestEntry.date),
    } : null;
    const latest = historyLatest && historyLatest.reportDate >= manifestLatest.reportDate
      ? historyLatest
      : manifestLatest;
    return {
      slug,
      name: String(office?.name || slug),
      route: String(office?.route || ''),
      countries: String(office?.countries || ''),
      latest,
      currentWeek: summarizeWeek(entries, slug, current),
      previousWeek: summarizeWeek(entries, slug, previous),
      recordedDays: new Set(officeEntries.map((entry) => isoDay(entry.date))).size,
    };
  });
  return {
    today: day,
    current,
    previous,
    rows,
    coverage: historyCoverage(entries),
    currentCount: rows.filter((row) => row.currentWeek.enough && !row.currentWeek.revised).length,
  };
}
