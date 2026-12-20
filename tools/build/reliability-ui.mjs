/**
 * Public status section for the non-embassy data streams.
 *
 * Kept in one module so the status page, the generated JSON and the monitor
 * cannot drift into different definitions of "stale".
 */

import fs from 'node:fs';
import path from 'node:path';

import { checkedStamp } from '../data/freshness.mjs';

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };

function esc(value) {
  return String(value == null ? '' : value).replace(/[&<>"]/g, (character) => ESC[character]);
}

function when(value) {
  if (!value) return '<span class="not-recorded">Not recorded</span>';
  const label = checkedStamp(value);
  return label
    ? `<time datetime="${esc(value)}">${esc(label)}</time>`
    : esc(String(value));
}

function pill(stream) {
  const label = stream.status === 'ok'
    ? 'Current'
    : stream.status === 'failed'
      ? 'Last attempt failed'
      : stream.status === 'skipped'
        ? 'Last attempt skipped'
        : stream.status === 'unknown'
          ? 'No successful check'
          : 'Stale';
  const tone = stream.status === 'ok' ? '' : stream.status === 'failed' || stream.status === 'unknown' ? ' is-error' : ' is-warn';
  return `<span class="status-pill${tone}">${label}</span>`;
}

export function streamsHTML(freshness) {
  const streams = (freshness && freshness.streams) || [];
  if (!streams.length) {
    return '<p class="small-note">No stream freshness records are available yet.</p>';
  }
  const rows = streams.map((stream) => {
    const reason = stream.failure_reason
      ? `<br><span class="small-note">${esc(stream.failure_reason)}</span>`
      : '';
    const verified = stream.last_verified_at && stream.last_verified_at !== stream.last_success_at
      ? `<br><span class="small-note">verified ${when(stream.last_verified_at)}</span>`
      : '';
    const gaps = Array.isArray(stream.known_gaps) && stream.known_gaps.length
      ? `<br><span class="small-note">Reviewed source gap: ${esc(stream.known_gaps.join(', '))} — not backfilled; the weekly freshness check still applies.</span>`
      : '';
    return `<tr data-stream="${esc(stream.id)}">
      <td><strong>${esc(stream.name)}</strong><br>${pill(stream)}${reason}${gaps}</td>
      <td data-label="Last successful check">${when(stream.last_success_at)}${verified}<br><span class="small-note">${stream.age_days == null ? 'age unknown' : `${esc(stream.age_days)} day${stream.age_days === 1 ? '' : 's'} old`}</span></td>
      <td data-label="Last attempt">${when(stream.last_attempt_at)}<br><span class="small-note">${esc(stream.last_outcome || 'no attempts recorded')}</span></td>
      <td data-label="Next due">${when(stream.next_due_at)}<br><span class="small-note">every ${esc(stream.cadence_days)} day${stream.cadence_days === 1 ? '' : 's'}</span></td>
    </tr>`;
  }).join('');
  return `<p class="small-note">Stamp 1G, employment permits and the other data streams have their own freshness contract. A stream is stale when its last successful observation is older than its cadence plus one day; a failed, quarantined or skipped last attempt stays visible with its reason. These checks are separate from the office coverage above.</p>
  <div class="compare-table-wrap" role="region" aria-label="Other data stream freshness" tabindex="0">
    <table class="compare-table status-table">
      <caption>Freshness of streams that do not publish an embassy decision file</caption>
      <thead><tr><th scope="col">Stream</th><th scope="col">Last successful check</th><th scope="col">Last attempt</th><th scope="col">Next due</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
  </div>`;
}

export function injectStreamsSection(distDir, freshness) {
  const pagePath = path.resolve(distDir, 'status.html');
  if (!fs.existsSync(pagePath)) return false;
  let html = fs.readFileSync(pagePath, 'utf8');
  const pattern = /<!-- reliability-streams:start -->[\s\S]*?<!-- reliability-streams:end -->/;
  if (!pattern.test(html)) return false;
  html = html.replace(
    pattern,
    `<!-- reliability-streams:start -->${streamsHTML(freshness)}<!-- reliability-streams:end -->`
  );
  fs.writeFileSync(pagePath, html);
  return true;
}
