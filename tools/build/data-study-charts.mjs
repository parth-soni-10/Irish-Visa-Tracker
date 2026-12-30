import { OFFICE_SLUGS } from '../../shared/offices.js';
import { distinctReports } from './report-entries.mjs';

/**
 * Build the six-office comparison payload for /data-study from the same files
 * the page already reads: data_manifest.json, freshness.json and
 * reports/index.json. Values are copied, never calculated or filled in.
 * Dublin's blocked source keeps its last stored values and real report date;
 * it is left out of the over-time series instead of drawing a zero or a gap.
 */
export function buildStudyCharts(data) {
  const offices = OFFICE_SLUGS.map((slug) => {
    const office = (data.offices || []).find((item) => item.slug === slug) || { slug, name: slug };
    const fresh = (data.freshness && data.freshness.bySlug && data.freshness.bySlug[slug]) || {};
    const note = [fresh.note, fresh.warning, office.note].filter(Boolean).join(' ');
    const sourceError = fresh.status === 'error'
      || fresh.operational_status === 'down'
      || office.status === 'error';
    const blocked = Boolean(sourceError);
    const blocked403 = blocked && /HTTP\s*403/i.test(note);
    const blockedReason = blocked403
      ? `HTTP 403${/Cloudflare/i.test(note) ? ' (Cloudflare challenge)' : ''}`
      : blocked
        ? String(fresh.operational_status_label || 'source unavailable')
        : '';
    const decisions = Number(office.decisions) || 0;
    const approved = Number(office.approved) || 0;
    const refused = Number(office.refused) || 0;
    const reportDate = String(office.report_date || fresh.report_date || '').slice(0, 10);
    const lastSuccessAt = String(fresh.last_success_at || fresh.checked_at || office.fetched_at || '');
    return {
      slug,
      name: office.name || slug,
      route: office.route || `/${slug}-visa-decisions`,
      basis: office.basis || '',
      reportDate,
      lastSuccessAt,
      lastSuccessLabel: String(fresh.last_success_label || fresh.checked_label || ''),
      decisions,
      approved,
      refused,
      approvalShare: decisions ? Number(((approved / decisions) * 100).toFixed(1)) : null,
      statusLabel: blocked
        ? (blocked403 ? 'Source blocked with HTTP 403' : 'Source unavailable')
        : String(fresh.operational_status_label || 'Source readable'),
      blocked,
      blockedReason,
      lastStored: blocked,
    };
  });

  const timeSeries = [];
  const blocked = [];
  for (const office of offices) {
    if (office.blocked) {
      blocked.push(office);
      continue;
    }
    const entries = distinctReports((data.reports && data.reports.offices && data.reports.offices[office.slug]) || [])
      .filter((entry) => /^\d{4}-\d{2}-\d{2}/.test(String(entry && entry.report_date || '')))
      .slice()
      .sort((a, b) => String(a.report_date).localeCompare(String(b.report_date)));
    if (!entries.length) continue;
    timeSeries.push({
      slug: office.slug,
      name: office.name,
      basis: office.basis,
      points: entries.map((entry) => ({
        date: String(entry.report_date).slice(0, 10),
        decisions: Number(entry.decisions) || 0,
        approved: Number(entry.approved) || 0,
        refused: Number(entry.refused) || 0,
      })),
    });
  }

  return {
    generatedFrom: ['data/data_manifest.json', 'data/freshness.json', 'data/reports/index.json'],
    approvalShareNote: 'Approval share is approved published rows divided by all decided rows in the latest stored file. It describes the file, not the applicant, and is not an approval rate.',
    offices,
    timeSeries,
    blocked,
  };
}
