/**
 * One refusal-rate model for the office pages.
 *
 * The rate is the refused rows divided by all published decisions in the
 * office's latest stored list. It is never guessed: when the list holds fewer
 * than MIN_REFUSAL_SAMPLE decisions the page says so and names the count.
 *
 * A refusal rate is not an approval rate, and it is not the chance that one
 * person's application is refused. Every caller keeps that sentence beside the
 * figure.
 */

export const MIN_REFUSAL_SAMPLE = 50;

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];

const num = (value) => Number(value).toLocaleString('en-IE');

/** The month of a report date, e.g. 2026-12-10 becomes December 2026. */
export function monthLabel(value) {
  const match = /^(\d{4})-(\d{2})-\d{2}/.exec(String(value || '').slice(0, 10));
  if (!match) return '';
  return `${MONTHS[Number(match[2]) - 1]} ${match[1]}`;
}

/** A plain-English date, e.g. 10 December 2026. */
function fullDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || '').slice(0, 10));
  if (!match) return '';
  return `${Number(match[3])} ${MONTHS[Number(match[2]) - 1]} ${match[1]}`;
}

/**
 * What the stored list actually covers. A weekly report is not a month, and a
 * cumulative file is not the report month alone, so the page must say which.
 */
export function refusalScope(slug, latest) {
  const date = fullDate(latest) || 'its report date';
  if (slug === 'new-delhi') {
    return `New Delhi publishes one cumulative file, so this rate covers every 2026 decision in the latest list up to ${date}, not December alone.`;
  }
  if (slug === 'beijing') {
    return `Beijing publishes cumulative snapshots, not monthly counts, so this rate covers the decisions in the snapshot dated ${date}.`;
  }
  if (slug === 'dublin') {
    return `Dublin publishes its newest decisions, not a monthly count, so this rate covers the rows in the snapshot dated ${date}.`;
  }
  return `The report covers the week ending ${date}, so this rate is not a whole-month figure.`;
}

/**
 * The figure, its wording and its limits, from stored counts only.
 *
 * @param {{ slug: string, decisions: number, refused: number, latest: string }} input
 */
export function refusalFigure({ slug, decisions, refused, latest }) {
  const total = Number(decisions) || 0;
  const refusedCount = Number(refused) || 0;
  const date = String(latest || '').slice(0, 10);
  const firm = total >= MIN_REFUSAL_SAMPLE;
  const rate = total > 0 ? (refusedCount / total) * 100 : 0;
  const rateText = firm ? `${rate.toFixed(1)}%` : 'Too few to say';
  const line = firm
    ? `Latest list: ${num(total)} decisions, ${num(refusedCount)} refused — ${rate.toFixed(1)}%.`
    : `Latest list: ${num(total)} decisions, ${num(refusedCount)} refused — too few to state a rate.`;
  return {
    total,
    refused: refusedCount,
    firm,
    rate,
    rateText,
    month: monthLabel(date),
    line,
    title: firm ? `${rate.toFixed(1)}% refused` : `${num(total)} decisions, no firm rate`,
    sample: firm
      ? `Based on ${num(total)} decisions in the latest list.`
      : `Based on ${num(total)} decisions — too few to show a firm rate.`,
    scope: refusalScope(slug, date),
  };
}
