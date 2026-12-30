#!/usr/bin/env node
/**
 * One canonical freshness model for the whole site.
 *
 * Every surface used to phrase "latest" differently: the SPA called the
 * newest decision date the "latest file", the office pages used the manifest
 * report date, and the status/report pages counted Dublin's live snapshot as a
 * dated report. This module derives one record per office from the manifest and
 * the published rows, and formats the single line every page can show:
 *
 *   New Delhi — report 19 November 2026 · 43,599 decisions · checked
 *   21 Nov 2026, 14:53 UTC
 *   Tracker observed decisions dated through 20 November 2026; these are not
 *   in the 19 November 2026 official file.
 *
 * The generated JSON is also written to data/freshness.json so the SPA and
 * scripts can read the same values without re-deriving them. The official
 * count is paired only with official_data_through; latest_decision_date and
 * decisions_through remain the tracker-observed dates for older clients.
 *
 *   node tools/data/freshness.mjs --write
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decisionRowsFromFile } from '../../shared/office-decisions.js';
import { parseOfficeStatus } from '../../shared/office-status.js';
import {
  expectedAfter,
  expectedDate,
  expectedRule,
  scheduleFor,
} from '../../shared/publication-schedule.js';
import { officeHealth } from '../../shared/office-health.js';
import { longDate } from '../../shared/dates.js';
import { officeGapActive } from '../lib/dead-man.mjs';
import { writeJSONIfChanged } from '../build/write-json.mjs';
import { SNAPSHOT_OFFICE_SLUGS } from '../../shared/offices.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export const SNAPSHOT_OFFICES = new Set(SNAPSHOT_OFFICE_SLUGS);

export { longDate };

function shortDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || ''));
  if (!match) return '';
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

export function checkedStamp(value) {
  if (!value) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return shortDate(value);
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-GB', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  }) + ', ' + date.toLocaleTimeString('en-GB', {
    hour: '2-digit', minute: '2-digit', timeZone: 'UTC', hourCycle: 'h23',
  }) + ' UTC';
}

export const SITE_TIME_ZONE = 'Europe/Dublin';

/** Today's date in the site's own time zone, not the build host's zone. */
export function siteToday(now = new Date()) {
  const date = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(date.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: SITE_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

const READ_SUCCESS = new Set(['success', 'ok', 'official', 'no_new_report']);

/**
 * The newest successful read of each office source from the ingest ledger and
 * the latest-attempt summary the scrape writes (`data/ingest-attempts.json`,
 * key `offices["embassy-ingest:<slug>"].attempted_at` when outcome is success).
 * This time moves on every daily read even when no newer report file exists;
 * the manifest's `fetched_at` stays the time the newest file was fetched so
 * citations keep the report fetch time.
 */
function successfulSourceReads(assetsRoot) {
  const latest = readJson(path.join(assetsRoot, 'data', 'ingest-attempts.json')) || {};
  const ledger = readJson(path.join(assetsRoot, 'data', 'ingest-ledger.json')) || {};
  const byOffice = new Map();
  const consider = (attempt) => {
    if (!attempt || attempt.stream !== 'embassy-ingest' || !attempt.office) return;
    if (!READ_SUCCESS.has(String(attempt.outcome || '').toLowerCase())) return;
    const at = String(attempt.attempted_at || '');
    if (!at || !Number.isFinite(Date.parse(at))) return;
    const previous = byOffice.get(attempt.office);
    if (!previous || Date.parse(at) > Date.parse(previous)) byOffice.set(attempt.office, at);
  };
  const latestOffices = latest.offices && typeof latest.offices === 'object' ? latest.offices : {};
  for (const key of Object.keys(latestOffices)) {
    const attempt = latestOffices[key];
    if (attempt && key === `embassy-ingest:${attempt.office}`) consider(attempt);
  }
  for (const attempt of Array.isArray(ledger.attempts) ? ledger.attempts : []) consider(attempt);
  return byOffice;
}

/**
 * The reviewed gap entry that names this office and this exact report date.
 *
 * The entry is attached, not applied here: the page keeps showing the overdue
 * window, and `officeGapActive` decides from the review dates whether the
 * monitor may still treat the report as missed.
 */
export function officeReviewedGap(ledger, slug, reportDate) {
  const entries = ledger && Array.isArray(ledger.offices) ? ledger.offices : [];
  const date = String(reportDate || '').slice(0, 10);
  if (!date) return null;
  return entries.find(
    (entry) => entry && entry.slug === slug && String(entry.report_date || '').slice(0, 10) === date,
  ) || null;
}

function readOfficeRows(file) {
  return decisionRowsFromFile(file);
}

// The latest official office file. Its rows are the source of the official
// decision count and the official data-through date.
function officialRows(assetsRoot, slug) {
  return readOfficeRows(path.join(assetsRoot, 'data', `embassy-${slug}.json`));
}

// New Delhi's tracker file can contain partial observations dated after the
// latest official file. Other offices keep their observations in the official
// file, so the two sources are the same for them.
function trackerRows(assetsRoot, slug) {
  if (slug !== 'new-delhi') return officialRows(assetsRoot, slug);
  return readOfficeRows(path.join(assetsRoot, 'data', 'visa_decisions.json'));
}

function rowDate(row) {
  if (Array.isArray(row)) return String(row[0] || '').slice(0, 10);
  return String((row && (row.date || row.decision_date)) || '').slice(0, 10);
}

// The tracker carries notice rows such as "NO_FILE_2026-11-21 — Visa Office is
// closed". They are not decisions and must not move the "decisions through"
// date or be counted as a publication day.
function isDecisionRow(row) {
  const decision = Array.isArray(row) ? row[2] : (row && row.decision);
  return /^(approved|refused|accepted|rejected)$/i.test(String(decision || '').trim());
}

function daysBetween(from, to) {
  const start = Date.parse(`${String(from).slice(0, 10)}T00:00:00Z`);
  const end = Date.parse(`${String(to).slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  return Math.max(0, Math.round((end - start) / 86400000));
}

function ageLabel(age) {
  return Number.isFinite(age) ? `${age} day${age === 1 ? '' : 's'} old` : '';
}

const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };

function escapeHtml(value) {
  return String(value == null ? '' : value).replace(/[&<>"]/g, (character) => HTML_ESCAPES[character]);
}

/** Render a timestamp with an honest UTC fallback that the time-mode helper can
 *  switch in place. Date-only values stay date-only and are not treated as a
 *  clock time. */
export function timeHTML(value, preset = 'full') {
  const raw = String(value || '');
  if (!raw) return '<span class="not-recorded">Not recorded</span>';
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return `<time datetime="${escapeHtml(raw)}">${escapeHtml(shortDate(raw))}</time>`;
  }
  const label = checkedStamp(raw);
  return `<time datetime="${escapeHtml(raw)}" data-iv-time="${escapeHtml(raw)}" data-iv-time-format="${escapeHtml(preset)}">${escapeHtml(label || raw)}</time>`;
}

function freshnessText(office) {
  const kind = office.snapshot ? 'snapshot' : 'report';
  const parts = [
    `${office.name} — ${kind} ${longDate(office.report_date)}`,
    `${office.decisions.toLocaleString('en-IE')} decisions`,
  ];
  const through = longDate(office.official_data_through);
  if (through && office.official_data_through !== office.report_date) {
    parts.push(`official decisions dated through ${through}`);
  }
  if (office.age_label) parts.push(office.age_label);
  const checked = checkedStamp(office.checked_at);
  if (checked) parts.push(`checked ${checked}`);
  return parts.join(' · ');
}

// A separate sentence, never mixed into the official summary: tracker rows can
// be newer than the latest official file, but they are not part of its count.
function observationText(office) {
  const observed = longDate(office.observed_data_through);
  const official = longDate(office.report_date);
  if (!observed || !official || office.observed_data_through <= office.official_data_through) return '';
  return `Tracker observed decisions dated through ${observed}; these are not in the ${official} official file.`;
}

/**
 * A plain sentence when the manifest note says the official site blocked the
 * check (HTTP 403 or a Cloudflare challenge). The wording is derived from the
 * recorded note, never assumed for an error that has another cause.
 */
export function blockedSourceSentence(note) {
  const text = String(note || '');
  if (!/HTTP 403|HTTP status=403|Cloudflare challenge|cf-mitigated: challenge/i.test(text)) return '';
  const challenge = /Cloudflare challenge|cf-mitigated: challenge|Just a moment/i.test(text);
  const forbidden = /HTTP 403|HTTP status=403/i.test(text);
  const how = challenge
    ? (forbidden ? 'an HTTP 403 Cloudflare challenge' : 'a Cloudflare challenge')
    : 'an HTTP 403 block';
  return `The official site blocked automated checks with ${how}.`;
}

function unavailableTopSentence(office) {
  const name = office.name || office.slug || 'This office';
  const checked = checkedStamp(office.last_success_at || office.checked_at);
  const report = longDate(office.report_date);
  const blocked = blockedSourceSentence(office.note);
  let text = `${name} source unavailable at the last check.`;
  if (blocked) text += ` ${blocked}`;
  if (report) text += ` Latest stored list: ${report}.`;
  if (checked) text += ` Last successful check: ${checked}.`;
  return `${text} Newer official data may exist.`;
}

function officesFromFreshness(input) {
  if (!input) return [];
  if (Array.isArray(input)) return input;
  if (Array.isArray(input.offices)) return input.offices;
  if (input.bySlug && typeof input.bySlug === 'object') return Object.values(input.bySlug);
  if (input.report_date || input.slug) return [input];
  return [];
}

/**
 * Plain top-of-page wording for one office. It is driven only by the stored
 * report date and last successful check. "Updated today" is used only when the
 * report date equals today in Europe/Dublin and the source is available.
 */
export function officeTopFreshness(office, now = new Date(), { allowToday = true } = {}) {
  office = office || {};
  if (String(office.status || 'official') === 'error') return unavailableTopSentence(office);
  const reportDate = String(office.report_date || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(reportDate)) return '';
  const today = allowToday ? siteToday(now) : '';
  const lead = today && reportDate === today
    ? `Updated today: latest official list dated ${longDate(reportDate)}.`
    : `Latest official list: ${longDate(reportDate)}.`;
  const checked = checkedStamp(office.last_success_at || office.checked_at);
  return `${lead}${checked ? ` Last checked: ${checked}.` : ''}`;
}

/** The newest report date shown at the top of the home page. */
export function homeTopFreshnessDate(freshness) {
  const dated = officesFromFreshness(freshness).filter(
    (office) => /^\d{4}-\d{2}-\d{2}$/.test(String(office && office.report_date || '').slice(0, 10)),
  );
  const available = dated.filter((office) => String(office.status || 'official') !== 'error');
  const pool = available.length ? available : dated;
  return pool.map((office) => String(office.report_date).slice(0, 10)).sort().slice(-1)[0] || '';
}

/**
 * Plain top-of-homepage wording for the newest available official list. Any
 * unavailable source is named plainly after the dates, never hidden behind a
 * fresh-sounding claim.
 */
export function homeTopFreshness(freshness, now = new Date()) {
  const dated = officesFromFreshness(freshness).filter(
    (office) => /^\d{4}-\d{2}-\d{2}$/.test(String(office && office.report_date || '').slice(0, 10)),
  );
  const available = dated.filter((office) => String(office.status || 'official') !== 'error');
  const pool = available.length ? available : dated;
  if (!pool.length) return '';
  const latest = homeTopFreshnessDate(freshness);
  const newest = pool.filter((office) => String(office.report_date).slice(0, 10) === latest);
  const names = newest.map((office) => office.name || office.slug).filter(Boolean).join(', ');
  const today = siteToday(now);
  const lead = (available.length && latest === today
    ? 'Updated today: latest official list dated '
    : 'Latest official list: ') +
    longDate(latest) + (names ? ` (${names})` : '') + '.';
  const checkedValues = newest
    .map((office) => office.last_success_at || office.checked_at)
    .filter(Boolean)
    .sort();
  const checked = checkedValues.length ? checkedStamp(checkedValues[checkedValues.length - 1]) : '';
  let text = `${lead}${checked ? ` Last checked: ${checked}.` : ''}`;
  for (const office of dated.filter((item) => String(item.status || 'official') === 'error')) {
    text += ` ${unavailableTopSentence(office)}`;
  }
  return text;
}

function freshnessWarning(office) {
  if (office.status === 'error') {
    const checked = checkedStamp(office.last_success_at || office.checked_at);
    const report = longDate(office.report_date);
    const blocked = blockedSourceSentence(office.note);
    return `The ${office.name || 'office'} source was unavailable at the last check` +
      (checked ? ` (last successful check ${checked})` : '') + '.' +
      (blocked ? ` ${blocked}` : '') +
      (report ? ` The latest official report shown is ${report}.` : '') +
      ' Newer official data may exist.';
  }
  if (office.overdue) {
    const gap = officeGapActive(office) ? office.reviewed_gap : null;
    const reviewed = gap && gap.reason ? ` Reviewed source gap: ${gap.reason}` : '';
    return `This office report is overdue: expected since ${longDate(office.due_at)}.` +
      reviewed +
      (office.next_due_label ? ` ${office.next_due_label}.` : '');
  }
  if (office.stale) {
    return `This office report is ${office.age_label}; a newer decision may not appear here yet.`;
  }
  return '';
}

/**
 * First observation of each archived report. The archive can contain repeated
 * checks of one report date (Dublin especially); only the earliest check is the
 * observation lag, and backfilled history is excluded from the lag sample
 * because its fetch time is the backfill time, not a publication observation.
 */
function observationHistory(assetsRoot, slug) {
  const reportDoc = readJson(path.join(assetsRoot, 'data', 'reports', 'index.json')) || {};
  const entries = reportDoc.offices && Array.isArray(reportDoc.offices[slug])
    ? reportDoc.offices[slug]
    : [];
  const firstByDate = new Map();
  for (const entry of entries) {
    const reportDate = String(entry && entry.report_date || '').slice(0, 10);
    const observedAt = String(entry && entry.fetched_at || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(reportDate) || !observedAt) continue;
    const existing = firstByDate.get(reportDate);
    if (!existing || observedAt < existing.observed_at) {
      firstByDate.set(reportDate, {
        report_date: reportDate,
        observed_at: observedAt,
        backfilled: Boolean(entry.backfilled),
        lag_days: daysBetween(reportDate, observedAt),
      });
    }
  }
  const history = [...firstByDate.values()]
    .sort((a, b) => b.report_date.localeCompare(a.report_date));
  const lags = history
    .filter((entry) => !entry.backfilled && entry.lag_days != null)
    .map((entry) => entry.lag_days)
    .sort((a, b) => a - b);
  const median = lags.length
    ? (lags.length % 2 ? lags[Math.floor(lags.length / 2)] : Math.round((lags[lags.length / 2 - 1] + lags[lags.length / 2]) / 2))
    : null;
  return {
    sample_size: lags.length,
    min_days: lags.length ? lags[0] : null,
    max_days: lags.length ? lags[lags.length - 1] : null,
    median_days: median,
    latest_report_date: history[0] ? history[0].report_date : '',
    latest_observed_at: history[0] ? history[0].observed_at : '',
    history: history.slice(0, 6),
  };
}

/** Build the canonical freshness record from the manifest + published rows. */
export function loadFreshness(assetsRoot = ROOT) {
  const manifest = readJson(path.join(assetsRoot, 'data', 'data_manifest.json')) || {};
  const gapLedger = readJson(path.join(assetsRoot, 'data', 'known-gaps.json')) || {};
  const sourceReads = successfulSourceReads(assetsRoot);
  const asOf = String(manifest.generated_at || '').slice(0, 10);
  const offices = (Array.isArray(manifest.offices) ? manifest.offices : []).map((office) => {
    const slug = office.slug;
    const reportDate = String(office.report_date || '').slice(0, 10);
    const reviewedGap = officeReviewedGap(gapLedger, slug, reportDate);
    const officialDates = officialRows(assetsRoot, slug).filter(isDecisionRow).map(rowDate).filter(Boolean).sort();
    const observedDates = trackerRows(assetsRoot, slug).filter(isDecisionRow).map(rowDate).filter(Boolean).sort();
    const officialThrough = officialDates[officialDates.length - 1] || reportDate;
    const observedThrough = observedDates[observedDates.length - 1] || officialThrough;
    // What a number search can actually reach. Snapshot offices used to hold
    // only the newest list, so a decision from an earlier week was absent even
    // though the office had published it. The no-result state must say where
    // the searchable window starts instead of implying "not decided yet".
    const searchDates = (slug === 'new-delhi' ? observedDates : officialDates).filter(Boolean);
    const searchFrom = searchDates[0] || reportDate;
    const searchThrough = searchDates[searchDates.length - 1] || officialThrough;
    const snapshotOffice = SNAPSHOT_OFFICES.has(slug);
    const searchScope = slug === 'new-delhi'
      ? 'daily tracker'
      : snapshotOffice
        ? (searchFrom && searchFrom < reportDate ? 'snapshot plus earlier files' : 'latest snapshot only')
        : 'dated reports';
    // Keep the historical decisions-through fields on the tracker-observed
    // date for API compatibility. Official-facing tables use
    // official_data_through instead.
    const through = observedThrough;
    const snapshot = SNAPSHOT_OFFICES.has(slug);
    const age = daysBetween(reportDate, asOf || reportDate);
    const schedule = scheduleFor(slug);
    const cadence = schedule ? schedule.cadenceDays : 14;
    const status = parseOfficeStatus(office.status, 'official');
    // fetched_at is the last successful read of this office's file; the
    // manifest's generated_at is the latest pipeline run, which may have
    // failed for this office. Keep the two times separate so status and
    // citations do not imply a failed run was a successful check.
    const successAt = office.fetched_at || office.as_of || '';
    // Operational health measures the last successful read of the source, not
    // the time a new report file was fetched. A readable source that has not
    // published a new file for several days stays healthy; citations keep
    // successAt as the file check time.
    const lastReadAt = sourceReads.get(slug) || successAt;
    const attemptAt = manifest.generated_at || office.as_of || successAt;
    const stale = age !== null && age > cadence;
    const ageLabelAtBuild = ageLabel(age) ? `${ageLabel(age)} at last build` : '';
    const dueAt = expectedDate(reportDate, slug);
    const nextDueAt = expectedAfter(reportDate, slug, asOf);
    // A closed window is a missed file, so it has to stay visible. Suppressing
    // the gap on a weekend build never helped a Friday file (its next expected
    // date already skips the weekend) - it only hid a weekday file that never
    // arrived, while due_at still pointed at it and the label jumped forward to
    // the next window. Keep the label on the window that was actually missed.
    const overdue = Boolean(dueAt && asOf && dueAt < asOf);
    // The public page and the admin API read one vocabulary: operational
    // health (was the source read?) is separate from publication health (is
    // the report overdue?). Abuja can be operationally healthy and overdue.
    const health = officeHealth({
      slug,
      status,
      report_date: reportDate,
      snapshot,
      last_success_at: successAt,
      last_read_at: lastReadAt,
      cadence_days: cadence,
    }, Date.now());
    const dueLabel = dueAt
      ? overdue
        ? `Due since ${longDate(dueAt)} — not yet published`
        : `Expected ${longDate(dueAt)}`
      : '';
    const nextDueLabel = overdue && nextDueAt ? `Next expected ${longDate(nextDueAt)}` : '';
    const statusTone = status === 'error'
      ? 'error'
      : status !== 'official' || stale || overdue ? 'warn' : '';
    return {
      slug,
      name: office.name || slug,
      published_at: reportDate,
      report_date: reportDate,
      official_data_through: officialThrough,
      observed_data_through: observedThrough,
      observation_scope: observedThrough > officialThrough ? 'tracker' : 'official',
      // Legacy tracker-observed fields retained for existing JSON clients.
      decisions_through: through,
      latest_decision_date: through,
      decisions: Number(office.decisions) || 0,
      approved: Number(office.approved) || 0,
      refused: Number(office.refused) || 0,
      checked_at: successAt,
      checked_label: checkedStamp(successAt),
      last_success_at: successAt,
      last_read_at: lastReadAt,
      last_read_label: checkedStamp(lastReadAt),
      last_attempt_at: attemptAt,
      last_success_label: checkedStamp(successAt),
      last_attempt_label: checkedStamp(attemptAt),
      status,
      status_label: status === 'error' ? 'Source unavailable' : overdue ? 'Report overdue' : snapshot ? 'Snapshot' : status.charAt(0).toUpperCase() + status.slice(1),
      operational_status: health.operational,
      operational_status_label: health.operationalLabel,
      publication_status: health.publication,
      publication_status_label: health.publicationLabel,
      health_label: health.label,
      status_tone: statusTone,
      attention: Boolean(statusTone),
      note: office.note || '',
      reviewed_gap: reviewedGap,
      capture_mode: office.capture_mode || null,
      snapshot,
      stale,
      age_days: age,
      age_label: ageLabel(age),
      age_label_at_build: ageLabelAtBuild,
      cadence_days: cadence,
      expected_rule: expectedRule(slug),
      due_at: dueAt,
      next_due_at: nextDueAt,
      overdue_days: overdue ? daysBetween(dueAt, asOf) : 0,
      overdue,
      due_label: dueLabel,
      due_short_label: overdue ? `Due since ${shortDate(dueAt)}` : '',
      next_due_label: nextDueLabel,
      observation_lag: observationHistory(assetsRoot, slug),
      search_from: searchFrom,
      search_through: searchThrough,
      search_scope: searchScope,
    };
  });

  // Every rendered surface reads these instead of rebuilding the sentence,
  // warning or status-chip class from the raw manifest fields.
  for (const office of offices) {
    office.observation_note = observationText(office);
    // The generated JSON is also a static fallback. Its human-readable labels
    // must say they are build-time values; browser clients recompute them from
    // the absolute report/due dates before rendering.
    const atBuild = { ...office, age_label: office.age_label_at_build };
    office.summary_at_build = freshnessText(atBuild);
    office.warning_at_build = freshnessWarning(atBuild);
    office.summary = office.summary_at_build;
    office.warning = office.warning_at_build;
  }

  return {
    generated_at: manifest.generated_at || '',
    as_of: asOf,
    offices,
    bySlug: Object.fromEntries(offices.map((office) => [office.slug, office])),
  };
}

export function writeFreshness(assetsRoot = ROOT) {
  const data = loadFreshness(assetsRoot);
  const out = path.join(assetsRoot, 'data', 'freshness.json');
  writeJSONIfChanged(out, {
    generated_at: data.generated_at,
    as_of: data.as_of,
    offices: data.offices,
  });
  return { path: out, data };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { path: out, data } = writeFreshness();
  console.log(`Freshness: ${data.offices.length} offices -> ${path.relative(ROOT, out)}`);
}
