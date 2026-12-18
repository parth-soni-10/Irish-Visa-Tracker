/**
 * Index policy for the dated pages.
 *
 * Item 182 treats every URL whose path carries a report date or a report month
 * as a dated page: /decisions/<date>, /reports/<office>/<date> and the
 * archived /monthly-report/<year>-<month> pages. They stay reachable for a
 * reader, but search engines get noindex, follow and no sitemap entry. One
 * module owns the route rule so the generators, the sitemap update, the audit
 * and the tests cannot drift apart.
 */

export const DATE_PAGE_ROBOTS = 'noindex, follow';

function routeOf(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    const pathname = raw.includes('://') ? new URL(raw).pathname : raw;
    return decodeURIComponent(pathname).replace(/\/+$/, '') || '/';
  } catch {
    return raw.replace(/[?#].*$/, '').replace(/\/+$/, '') || '/';
  }
}

/** 'decision-date', 'report-date', 'monthly-archive' or '' for a normal page. */
export function datePageKind(value) {
  const route = routeOf(value);
  if (/^\/decisions\/\d{4}-\d{2}-\d{2}$/.test(route)) return 'decision-date';
  if (/^\/reports\/[a-z0-9-]+\/\d{4}-\d{2}-\d{2}$/.test(route)) return 'report-date';
  if (/^\/monthly-report\/\d{4}-\d{2}$/.test(route)) return 'monthly-archive';
  return '';
}

export function isDatePage(value) {
  return datePageKind(value) !== '';
}

/** The robots meta tag every dated page carries in its head. */
export const DATE_PAGE_ROBOTS_META = `<meta name="robots" content="${DATE_PAGE_ROBOTS}">`;
