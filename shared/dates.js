/**
 * One long-date format for every surface.
 *
 * The office pages, the insight pages, the monthly pages, the social cards,
 * the answer pages, the feeds and the data checks used to carry their own copy
 * of this formatter. They now import it here, so a date can never print two
 * ways on the same site.
 *
 * The output is `13 December 2026`: no leading zero, full month name, UTC only.
 * Anything that is not a `YYYY-MM-DD` date (or a timestamp that starts with
 * one) returns an empty string, so a caller can decide what to show instead.
 */

const MONTHS = Object.freeze([
  'January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December',
]);

export function longDate(value) {
  const raw = String(value == null ? '' : value).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return '';
  const [year, month, day] = raw.split('-');
  const name = MONTHS[Number(month) - 1];
  if (!name) return '';
  return `${Number(day)} ${name} ${year}`;
}
