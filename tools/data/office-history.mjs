/**
 * History and archive labels shared by the office-page generator and the
 * build injector. Keeping one implementation means a checked-in fallback and
 * the build-time replacement cannot describe the same archive differently.
 */

import { decisionRows } from '../../shared/office-decisions.js';
import { longDate, SNAPSHOT_OFFICES } from './freshness.mjs';

const formatCount = (value) => {
  const total = Number(value);
  if (!Number.isFinite(total)) throw new Error('office-history: count is missing');
  return total.toLocaleString('en-IE');
};
const formatDecisions = (total) =>
  `${formatCount(total)} ${Number(total) === 1 ? 'decision' : 'decisions'}`;

export function officeFileKind(slug, snapshot = false) {
  if (snapshot || SNAPSHOT_OFFICES.has(slug)) return 'snapshot';
  return slug === 'new-delhi' ? 'file' : 'report';
}

/** Count valid decision rows by their published date. Notice rows are not
 *  decisions and must not create a published day. */
export function summarizeDecisions(rows) {
  const byDate = new Map();
  for (const row of decisionRows(rows)) {
    const decision = row[2].trim().toLowerCase();
    if (decision !== 'approved' && decision !== 'refused') continue;
    const date = row[0].slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const bucket = byDate.get(date) || { total: 0, approved: 0, refused: 0 };
    bucket.total += 1;
    bucket[decision] += 1;
    byDate.set(date, bucket);
  }
  return byDate;
}

export function deriveOfficeHistory({
  slug,
  snapshot = false,
  reportCount = 1,
  archiveTotal,
  dates = [],
  byDate = new Map(),
  officialDate = '',
}) {
  if (slug === 'new-delhi') {
    const sorted = [...dates].sort();
    if (!sorted.length) throw new Error('office-history: New Delhi has no dated decisions');
    const history = `${sorted.length} ${sorted.length === 1 ? 'day' : 'days'} with published decisions`;
    const firstHistoryDate = sorted[0] || '';
    const archive = `${history}${firstHistoryDate ? `, from ${longDate(firstHistoryDate)}` : ''}`;
    const cutoff = String(officialDate || '').slice(0, 10);
    const eligible = cutoff ? sorted.filter((date) => date <= cutoff) : sorted;
    const latestDay = eligible[eligible.length - 1] || '';
    const latestBucket = latestDay ? byDate.get(latestDay) : null;
    const trackerDay = sorted[sorted.length - 1] || '';
    const trackerBucket = trackerDay ? byDate.get(trackerDay) : null;
    return {
      history,
      archive,
      firstHistoryDate,
      latestDay: latestDay && latestBucket
        ? `${longDate(latestDay)}: ${formatDecisions(latestBucket.total)} ` +
          `(${formatCount(latestBucket.approved)} approved, ${formatCount(latestBucket.refused)} refused)`
        : '',
      trackerLatest: trackerDay && latestDay && trackerDay > latestDay && trackerBucket
        ? `${longDate(trackerDay)}: ${formatDecisions(trackerBucket.total)} ` +
          `(${formatCount(trackerBucket.approved)} approved, ${formatCount(trackerBucket.refused)} refused; ` +
          `partial day, not in the ${longDate(latestDay)} official file)`
        : 'No later tracker rows beyond the latest official file.',
    };
  }
  if (snapshot) {
    return {
      history: 'the latest snapshot',
      archive: `1 snapshot · ${formatCount(archiveTotal)} decisions`,
      firstHistoryDate: '',
    };
  }
  return {
    history: `${reportCount} weekly reports`,
    archive: `${reportCount} weekly reports · ${formatCount(archiveTotal)} decisions`,
    firstHistoryDate: '',
  };
}