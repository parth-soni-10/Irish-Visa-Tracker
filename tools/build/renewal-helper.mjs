/* Build-time renewal submit-by helper.
 *
 * It turns the newest real Stamp 1G / permit-renewal queue dates into one
 * plain estimate using ISD's 12-week rule. It never uses today's date as a
 * substitute for missing data and it never shows a fresh estimate when the
 * newest real check is stale.
 */

export const RENEWAL_RULE_DAYS = 84;
export const RENEWAL_STALE_AFTER_DAYS = 14;
export const RENEWAL_RULE_URL = 'https://www.irishimmigration.ie/registering-your-immigration-permission/how-to-renew-your-current-permission/renewing-your-registration-permission-if-you-live-in-the-republic-of-ireland/';
export const RENEWAL_TIMELINES_URL = 'https://www.irishimmigration.ie/information-on-online-renewal-timelines';

const DAY_MS = 86400000;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'];

export function isoDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || ''));
  if (!match) return '';
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return '';
  return `${match[1]}-${match[2]}-${match[3]}`;
}

export function addDays(iso, days) {
  const key = isoDate(iso);
  if (!key) return '';
  const date = new Date(`${key}T00:00:00Z`);
  return new Date(date.getTime() + days * DAY_MS).toISOString().slice(0, 10);
}

export function daysBetween(from, to) {
  const start = isoDate(from);
  const end = isoDate(to);
  if (!start || !end) return null;
  return Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / DAY_MS);
}

export function longDate(iso) {
  const key = isoDate(iso);
  if (!key) return '';
  const [year, month, day] = key.split('-');
  return `${Number(day)} ${MONTHS[Number(month) - 1]} ${year}`;
}

function escapeHtml(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

function latestRealRow(rows, categoryMatch) {
  let best = null;
  let bestKey = '';
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || row.carried_forward) continue;
    if (!categoryMatch(row.category)) continue;
    const runDate = isoDate(row.run_date);
    const queueDate = isoDate(row.processing_date);
    if (!runDate || !queueDate) continue;
    const key = `${runDate}T${String(row.run_time || '00:00:00')}`;
    if (!best || key > bestKey) {
      best = { runDate, queueDate };
      bestKey = key;
    }
  }
  return best;
}

export function buildRenewalHelper({
  stampRows = [],
  permitRows = [],
  irpQueue = null,
  streamFreshness = null,
  now = new Date(),
} = {}) {
  const today = isoDate(now && typeof now.toISOString === 'function' ? now.toISOString() : now);
  const stamp = latestRealRow(stampRows, (category) => String(category || '').trim().toUpperCase() === '1G');
  const permit = latestRealRow(permitRows, (category) => String(category || '').trim().toLowerCase() === 'renewals');

  const queues = [];
  if (stamp) {
    queues.push({
      key: 'stamp1g',
      label: 'Stamp 1G',
      checkDate: stamp.runDate,
      queueDate: stamp.queueDate,
      submitBy: addDays(stamp.queueDate, RENEWAL_RULE_DAYS),
    });
  }
  if (permit) {
    queues.push({
      key: 'permit-renewals',
      label: 'permit Renewals',
      checkDate: permit.runDate,
      queueDate: permit.queueDate,
      submitBy: addDays(permit.queueDate, RENEWAL_RULE_DAYS),
    });
  }

  const newestQueue = queues.slice().sort((a, b) => a.queueDate.localeCompare(b.queueDate))[queues.length - 1] || null;
  const newestCheck = queues.map((queue) => queue.checkDate).sort().pop() || '';
  const ageDays = newestCheck && today ? daysBetween(newestCheck, today) : null;

  let status = 'unavailable';
  let submitBy = '';
  if (newestQueue && newestCheck && ageDays != null) {
    if (ageDays > RENEWAL_STALE_AFTER_DAYS) {
      status = 'stale';
    } else {
      status = 'ok';
      submitBy = newestQueue.submitBy;
    }
  }

  const streams = Array.isArray(streamFreshness && streamFreshness.streams) ? streamFreshness.streams : [];
  const stampStream = streams.find((stream) => stream && stream.id === 'stamp-1g') || null;
  const attemptDate = isoDate(stampStream && (stampStream.last_attempt_at || stampStream.last_verified_at));
  const reason = String((stampStream && (stampStream.last_reason || stampStream.failure_reason)) || '');
  const sourceBlocked = /HTTP 403|HTTP status=403|Cloudflare challenge|cf-mitigated: challenge/i.test(reason);
  const lastSuccessDate = isoDate(stampStream && (stampStream.last_success_at || stampStream.last_verified_at));
  const snapshotDate = isoDate(irpQueue && (irpQueue.as_of || irpQueue.fetched_at));
  const stampSeen = stamp ? stamp.runDate : '';
  const lastReallySeen = [stampSeen, lastSuccessDate, snapshotDate].filter(Boolean).sort().pop() || '';

  return {
    status,
    submitBy,
    ruleDays: RENEWAL_RULE_DAYS,
    newestQueueDate: newestQueue ? newestQueue.queueDate : '',
    newestQueueLabel: newestQueue ? newestQueue.label : '',
    newestCheck,
    ageDays,
    today,
    queues,
    stamp1g: stamp,
    permitRenewals: permit,
    sourceBlocked,
    attemptDate,
    snapshotDate,
    stampSeen,
    lastReallySeen,
  };
}

export function renderRenewalHelperBlock(result) {
  const rule = '<p class="renewal-helper-rule"><strong>ISD rule:</strong> You can apply to renew your IRP ' +
    '<strong>up to 12 weeks before its expiry date</strong>, and if you apply before it expires your existing ' +
    'permission can continue for <strong>up to 12 weeks after expiry</strong>. Source: ' +
    `<a href="${RENEWAL_RULE_URL}">ISD — Renewing your registration permission</a>; ` +
    `<a href="${RENEWAL_TIMELINES_URL}">ISD — Online renewal timelines</a>.</p>`;

  let main = '';
  if (result.status === 'ok') {
    const rows = result.queues.map((queue) =>
      `${escapeHtml(queue.label)} queue date <strong>${escapeHtml(longDate(queue.queueDate))}</strong> ` +
      `(checked ${escapeHtml(longDate(queue.checkDate))}) gives ${escapeHtml(longDate(queue.submitBy))}`
    ).join('; ');
    main = '<p class="renewal-helper-kicker">Estimate from the 12-week rule — not an official date</p>' +
      '<p class="renewal-helper-date">Estimated submit-by date: ' +
      `<strong><time datetime="${escapeHtml(result.submitBy)}">${escapeHtml(longDate(result.submitBy))}</time></strong></p>` +
      '<p class="renewal-helper-basis">' +
      `${rows}. Newest real check: <strong>${escapeHtml(longDate(result.newestCheck))}</strong>.</p>`;
  } else if (result.status === 'stale') {
    const lastQueues = result.queues.map((queue) =>
      `${escapeHtml(queue.label)} queue date ${escapeHtml(longDate(queue.queueDate))}`
    ).join('; ');
    main = '<p class="renewal-helper-kicker">No current submit-by estimate</p>' +
      '<p class="renewal-helper-date">No current submit-by date is shown.</p>' +
      '<p class="renewal-helper-basis">The newest real published check is <strong>' +
      `${result.ageDays} day${result.ageDays === 1 ? '' : 's'} old</strong> ` +
      `(${escapeHtml(longDate(result.newestCheck))}), so the queue data may be out of date. ` +
      `Last real queue dates: ${lastQueues}. The helper will not invent a newer date.</p>`;
  } else {
    main = '<p class="renewal-helper-kicker">No current submit-by estimate</p>' +
      '<p class="renewal-helper-date">No submit-by date is shown.</p>' +
      '<p class="renewal-helper-basis">The site has no fresh real Stamp 1G or permit Renewals queue date. ' +
      'The helper does not invent a date.</p>';
  }

  let sourceGap = '';
  if (result.sourceBlocked) {
    sourceGap = '<p class="renewal-helper-source"><strong>Source gap:</strong> the ISD renewal page answered HTTP 403 ' +
      `at the latest automatic check${result.attemptDate ? ` (${escapeHtml(longDate(result.attemptDate))})` : ''}, ` +
      'so the live page could not be read. ' +
      (result.lastReallySeen
        ? `The site last really saw the page on <strong>${escapeHtml(longDate(result.lastReallySeen))}</strong>` +
          (result.stampSeen ? ' (Stamp 1G read)' : '') +
          (result.snapshotDate ? `; the full queue snapshot is from ${escapeHtml(longDate(result.snapshotDate))}` : '') + '.'
        : 'It has no recorded date when the page was last really read.') +
      '</p>';
  } else if (result.lastReallySeen) {
    sourceGap = `<p class="renewal-helper-source"><strong>Source:</strong> the site last really saw the renewal data on ` +
      `<strong>${escapeHtml(longDate(result.lastReallySeen))}</strong>` +
      (result.snapshotDate ? ` (full queue snapshot ${escapeHtml(longDate(result.snapshotDate))})` : '') + '.</p>';
  }

  const note = '<p class="small-note">This is an estimate from the stated rule, not an official ISD date or deadline. ' +
    'Not immigration advice; not an approval rate.</p>';

  return '<div id="renewal-helper" class="callout renewal-helper" data-renewal-helper>' +
    `${main}${rule}${sourceGap}${note}</div>`;
}
