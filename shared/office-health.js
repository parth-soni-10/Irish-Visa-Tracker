/**
 * One health vocabulary for every surface.
 *
 * The public status page and the admin health API used to answer two different
 * questions with the same field. "Is the source readable?" and "Is the latest
 * report overdue?" are separate facts:
 *
 *   Abuja: the office file was read successfully two days ago (operational
 *   healthy), but its weekly report is overdue (publication overdue).
 *
 * This module derives both from the same cadence and publication schedule so a
 * surface can never call an office "down" while another calls it "official".
 */

import { expectedDate, scheduleFor } from './publication-schedule.js';

const DAY_MS = 86400000;

export const OPERATIONAL_STATES = Object.freeze(['healthy', 'stale', 'down']);
export const PUBLICATION_STATES = Object.freeze(['published', 'overdue', 'snapshot', 'error']);

function isoDate(value) {
  const raw = String(value || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : '';
}

function ageDays(value, now) {
  const parsed = Date.parse(String(value || ''));
  if (!Number.isFinite(parsed)) return null;
  return Math.max(0, (now - parsed) / DAY_MS);
}

/**
 * Whether the tracker's last read of the office source succeeded recently.
 *
 * A missing timestamp, an `error` status or an age beyond cadence + one day is
 * `down`; anything older than the cadence itself is `stale`. This is the same
 * limit tools/lib/dead-man.mjs applies to the external monitor.
 */
export function operationalHealth(office, now = Date.now()) {
  const record = office || {};
  if (record.status === 'error') {
    return { operational: 'down', label: 'Source unavailable', ageDays: ageDays(record.last_success_at, now), limitDays: null };
  }
  const cadence = Number(record.cadence_days ?? (scheduleFor(record.slug) || {}).cadenceDays) || 7;
  const limit = cadence + 1;
  const age = ageDays(record.last_success_at || record.checked_at, now);
  if (age == null || age > limit) {
    return {
      operational: 'down',
      label: age == null ? 'No successful check' : 'Source check overdue',
      ageDays: age,
      limitDays: limit,
    };
  }
  if (age > cadence) {
    return { operational: 'stale', label: 'Source check late', ageDays: age, limitDays: limit };
  }
  return { operational: 'healthy', label: 'Source readable', ageDays: age, limitDays: limit };
}

/**
 * Whether the published report itself is current. Snapshot offices have no
 * dated expectation. A dated office is overdue when the first expected file
 * after its report date is already in the past.
 */
export function publicationHealth(office, now = Date.now()) {
  const record = office || {};
  if (record.status === 'error') return { publication: 'error', label: 'Source unavailable', dueAt: null };
  if (record.snapshot) return { publication: 'snapshot', label: 'Live snapshot', dueAt: null };
  const reportDate = isoDate(record.report_date);
  const dueAt = reportDate ? expectedDate(reportDate, record.slug) : '';
  const today = new Date(now).toISOString().slice(0, 10);
  if (dueAt && dueAt < today) return { publication: 'overdue', label: 'Report overdue', dueAt };
  return { publication: 'published', label: 'Current', dueAt: dueAt || null };
}

/** Both answers plus the label a surface should show. */
export function officeHealth(office, now = Date.now()) {
  const operational = operationalHealth(office, now);
  const publication = publicationHealth(office, now);
  const label = publication.publication === 'error'
    ? publication.label
    : publication.publication === 'overdue'
      ? publication.label
      : operational.operational === 'down'
        ? operational.label
        : publication.publication === 'snapshot'
          ? publication.label
          : 'Official';
  return {
    operational: operational.operational,
    operationalLabel: operational.label,
    publication: publication.publication,
    publicationLabel: publication.label,
    label,
    ageDays: operational.ageDays,
    limitDays: operational.limitDays,
    dueAt: publication.dueAt,
  };
}
