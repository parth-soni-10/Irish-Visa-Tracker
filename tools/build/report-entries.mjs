/**
 * Canonical report-entry helpers.
 *
 * A report entry is one published file, not one check. Dublin's HTML page is a
 * live snapshot, so a daily read of an unchanged table has the same signature
 * as the previous read; only a new distinct list should get a new report date,
 * page, hub row and sitemap URL.
 */

export function reportSignature(entry) {
  if (!entry) return '';
  return [entry.decisions, entry.approved, entry.refused, entry.source_file].join('|');
}

/** Newest-first entries with repeated checks of an unchanged snapshot removed. */
export function distinctReports(entries) {
  const sorted = (Array.isArray(entries) ? entries : [])
    .filter((entry) => entry && /^\d{4}-\d{2}-\d{2}/.test(String(entry.report_date || '')))
    .slice()
    .sort((a, b) => String(b.report_date).localeCompare(String(a.report_date)));
  const seen = new Set();
  const out = [];
  for (const entry of sorted) {
    const key = reportSignature(entry);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(entry);
  }
  return out;
}
