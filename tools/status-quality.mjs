/**
 * Build the quality-scorecard and source-fallback blocks on /status.
 *
 * The coverage table answers "is the latest file current?". These two blocks
 * answer the next questions a reader has before trusting a search: how many
 * reports the archive actually holds, how long the tracker took to observe
 * them, whether any published outcome was later corrected, and whether the
 * last read came from the live page, an archive copy or the browser fallback.
 *
 * The fallback list is written by the source-contract probe. When it is empty
 * the copy says so; it never invents a path.
 */

import fs from 'node:fs';
import path from 'node:path';

const readJSON = (file, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
};

const esc = (value) => String(value == null ? '' : value)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

const num = (value) => Number(value || 0).toLocaleString('en-IE');

function distinctReports(entries) {
  const seen = new Set();
  let count = 0;
  let corrections = 0;
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (!entry || !/^\d{4}-\d{2}-\d{2}/.test(String(entry.report_date || ''))) continue;
    if (Array.isArray(entry.changed)) corrections += entry.changed.length;
    const key = [entry.checksum, entry.decisions, entry.approved, entry.refused, entry.source_file].join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    count += 1;
  }
  return { count, corrections };
}

function lagCell(lag) {
  if (!lag || !Number(lag.sample_size)) return 'Not recorded';
  const range = lag.min_days === lag.max_days
    ? `${num(lag.min_days)} day${lag.min_days === 1 ? '' : 's'}`
    : `${num(lag.min_days)}-${num(lag.max_days)} days`;
  return `Median ${num(lag.median_days)} day${lag.median_days === 1 ? '' : 's'} <span class="small-note">(${range}; ${num(lag.sample_size)} report${lag.sample_size === 1 ? '' : 's'})</span>`;
}

export function renderStatusQuality({ dataDir }) {
  const freshness = readJSON(path.join(dataDir, 'freshness.json'), { offices: [] });
  const reports = readJSON(path.join(dataDir, 'reports', 'index.json'), { offices: {} });
  const contract = readJSON(path.join(dataDir, 'source-contract-status.json'), {});

  const rows = (freshness.offices || []).map((office) => {
    const { count, corrections } = distinctReports((reports.offices || {})[office.slug]);
    const newest = office.report_date
      ? `<time datetime="${esc(String(office.report_date).slice(0, 10))}">${esc(String(office.report_date).slice(0, 10))}</time>`
      : 'Not recorded';
    const status = office.health_label || office.publication_status_label || office.status_label || 'Not recorded';
    return `<tr>
      <th scope="row"><a href="/${esc(office.slug)}-visa-decisions">${esc(office.name || office.slug)}</a></th>
      <td data-label="Archived reports">${count ? num(count) : '0'}</td>
      <td data-label="Newest report">${newest}</td>
      <td data-label="Observation lag"><span>${lagCell(office.observation_lag)}</span></td>
      <td data-label="Corrected outcomes">${num(corrections)}</td>
      <td data-label="Health">${esc(status)}</td>
    </tr>`;
  }).join('\n');

  const qualityHtml = `<div class="compare-table-wrap" role="region" aria-label="Data quality by office" tabindex="0">
    <table class="compare-table status-table">
      <caption>Archive coverage, observation lag, corrections and health by office</caption>
      <thead><tr><th scope="col">Office</th><th scope="col">Archived reports</th><th scope="col">Newest report</th><th scope="col">Observation lag</th><th scope="col">Corrected outcomes</th><th scope="col">Health</th></tr></thead>
      <tbody>${rows || '<tr><td colspan="6">No office data is recorded yet.</td></tr>'}</tbody>
    </table>
  </div>`;

  const fallbacks = Array.isArray(contract.source_fallbacks) ? contract.source_fallbacks.filter(Boolean) : [];
  const fallbackHtml = fallbacks.length
    ? `<ul class="study-list">${fallbacks.map((line) => `<li>${esc(line)}</li>`).join('')}</ul>`
    : '<p class="small-note">No office needed an archive or browser fallback in the last source-contract probe. A fallback is recorded here when the live source is unreachable and the tracker reads a stored copy instead.</p>';

  return { qualityHtml, fallbackHtml };
}

function replaceRegion(html, pattern, replacement) {
  if (!pattern.test(html)) return { html, changed: false };
  return { html: html.replace(pattern, () => replacement), changed: true };
}

export function injectStatusQuality({ assetsRootDir, distDir }) {
  const page = path.join(distDir, 'status.html');
  if (!fs.existsSync(page)) return { written: false, reason: 'no-status-page' };
  const { qualityHtml, fallbackHtml } = renderStatusQuality({ dataDir: path.join(assetsRootDir, 'data') });
  let html = fs.readFileSync(page, 'utf8');
  let changed = false;
  for (const [pattern, body] of [
    [/<!-- quality-scorecard:start -->[\s\S]*?<!-- quality-scorecard:end -->/, `<!-- quality-scorecard:start -->${qualityHtml}<!-- quality-scorecard:end -->`],
    [/<!-- source-fallbacks:start -->[\s\S]*?<!-- source-fallbacks:end -->/, `<!-- source-fallbacks:start -->${fallbackHtml}<!-- source-fallbacks:end -->`],
  ]) {
    const result = replaceRegion(html, pattern, body);
    html = result.html;
    changed = changed || result.changed;
  }
  if (!changed) return { written: false, reason: 'no-markers' };
  fs.writeFileSync(page, html);
  return { written: true, reason: 'injected' };
}
