/**
 * Static HTML for the forecast scoreboard and office-page forecast blocks.
 * Pure string building from ledger/backtest objects so tests can render a
 * synthetic short series without touching the live data.
 */

import { longDate } from '../../shared/dates.js';

const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
export const forecastEsc = (value) => String(value == null ? '' : value).replace(/[&<>"]/g, (char) => HTML_ESCAPES[char]);
const n = (value) => Number(value || 0).toLocaleString('en-IE');
const percent = (value) => (value == null ? '—' : `${Number(value).toFixed(1)}%`);
const dateCell = (value) => (value
  ? `<time datetime="${forecastEsc(String(value).slice(0, 10))}">${forecastEsc(longDate(String(value).slice(0, 10)))}</time>`
  : '—');
const resultText = (value, scored = true) => {
  if (!scored || value == null) return 'Not scored';
  return value ? 'Hit' : 'Miss';
};
const rangeLabel = (range) => (range
  ? `${n(range.low)} to ${n(range.high)}`
  : 'Not enough data');
const rangeWithUnit = (range) => (range
  ? `${rangeLabel(range)} <span class="small-note">(${forecastEsc(range.unit_label || '')})</span>`
  : 'Not enough data');

function dateBasisText(forecast) {
  if (forecast.date_status === 'forecast' && forecast.date_basis) {
    const basis = forecast.date_basis;
    const days = Number(basis.median_gap_days) || 0;
    return `Median of ${n(basis.gaps_used)} stored publication intervals: ${n(days)} day${days === 1 ? '' : 's'}.`;
  }
  return forecast.date_reason || 'Not enough data.';
}

function rangeBasisText(forecast) {
  if (forecast.range_status === 'forecast' && forecast.range_basis) {
    const basis = forecast.range_basis;
    if (basis.method === 'recent_cumulative_increments_scaled_to_predicted_gap') {
      const days = Number(basis.gap_days) || 1;
      return `Recent cumulative growth over ${n(basis.window)} interval${basis.window === 1 ? '' : 's'}, scaled to a ${n(days)}-day gap.`;
    }
    return `Smallest and largest of the last ${n(basis.window)} stored report counts.`;
  }
  return forecast.range_reason || 'Not enough data.';
}

/** Inner content for data-office-forecast on an office page. */
export function officeForecastHTML(forecast) {
  if (!forecast) return '<p class="small-note">Forecast data is not available for this office yet. <a href="/forecast-scoreboard">Forecast scoreboard</a></p>';
  const dateValue = forecast.date_status === 'forecast' && forecast.expected_date
    ? dateCell(forecast.expected_date)
    : '<strong>Not enough data</strong>';
  const rangeValue = forecast.range_status === 'forecast' && forecast.decisions_range
    ? rangeWithUnit(forecast.decisions_range)
    : '<strong>Not enough data</strong>';
  return `<p class="small-note">Forecast written after the latest stored file on ${dateCell(forecast.issued_after || forecast.latest_date)} from the <a href="/reports/${forecastEsc(forecast.office)}">stored report history</a> (${n(forecast.history_count)} dated list${forecast.history_count === 1 ? '' : 's'}). This is a statistical estimate, not a promise.</p>
      <div class="table-wrap" role="region" aria-label="${forecastEsc(forecast.office_name)} next publication forecast" tabindex="0">
        <table class="office-table">
          <caption>Forecast for the next ${forecastEsc(forecast.office_name)} list</caption>
          <thead><tr><th scope="col">Measure</th><th scope="col">Forecast</th><th scope="col">Basis</th></tr></thead>
          <tbody>
            <tr><th scope="row">Next expected list date</th><td>${dateValue}</td><td>${forecastEsc(dateBasisText(forecast))}</td></tr>
            <tr><th scope="row">Likely range of decisions</th><td>${rangeValue}</td><td>${forecastEsc(rangeBasisText(forecast))}</td></tr>
          </tbody>
        </table>
      </div>
      <p class="small-note">The <a href="/forecast-scoreboard">forecast scoreboard</a> compares written forecasts with real lists and shows the week-by-week backtest. This is not an approval rate or a guarantee of publication.</p>`;
}

function backtestSummaryText(entry) {
  if (!entry || !entry.forecasts) return { date: 'Not enough data', range: 'Not enough data' };
  const date = entry.date_scored
    ? `${n(entry.date_hits)} of ${n(entry.date_scored)} (${percent(entry.date_accuracy)})`
    : 'Not enough data';
  const range = entry.range_scored
    ? `${n(entry.range_hits)} of ${n(entry.range_scored)} (${percent(entry.range_accuracy)})`
    : 'Not enough data';
  return { date, range };
}

/**
 * Body of /forecast-scoreboard. Kept separate from shell() so tests can check
 * the rendered page with synthetic ledgers and short-series cases.
 */
export function forecastScoreboardBody({ ledger, backtest }) {
  const open = Array.isArray(ledger && ledger.open) ? ledger.open : [];
  const resolved = Array.isArray(ledger && ledger.resolved) ? ledger.resolved.slice().reverse() : [];
  const cases = Array.isArray(backtest && backtest.cases) ? backtest.cases.slice().reverse() : [];
  const asOf = ledger && ledger.as_of ? ledger.as_of : (backtest && backtest.as_of) || '';
  const total = backtest && Array.isArray(backtest.cases)
    ? {
      forecasts: backtest.cases.length,
      dateScored: backtest.cases.filter((entry) => entry.date_hit !== null).length,
      dateHits: backtest.cases.filter((entry) => entry.date_hit === true).length,
      rangeScored: backtest.cases.filter((entry) => entry.count_hit !== null).length,
      rangeHits: backtest.cases.filter((entry) => entry.count_hit === true).length
    }
    : { forecasts: 0, dateScored: 0, dateHits: 0, rangeScored: 0, rangeHits: 0 };
  const pct = (hits, scored) => (scored ? percent(Math.round((hits / scored) * 1000) / 10) : '—');

  const currentRows = open.map((entry) => {
    const latest = entry.latest_date
      ? `${dateCell(entry.latest_date)} <span class="small-note">(${n(entry.latest_decisions)} decisions)</span>`
      : '—';
    const expected = entry.date_status === 'forecast' && entry.expected_date
      ? dateCell(entry.expected_date)
      : '<strong>Not enough data</strong>';
    const range = entry.range_status === 'forecast' && entry.decisions_range
      ? rangeWithUnit(entry.decisions_range)
      : '<strong>Not enough data</strong>';
    return `<tr data-forecast-office="${forecastEsc(entry.office)}">
          <th scope="row"><a href="/${forecastEsc(entry.office)}-visa-decisions">${forecastEsc(entry.office_name || entry.office)}</a></th>
          <td data-label="Latest stored list">${latest}</td>
          <td data-label="Next expected list date">${expected}</td>
          <td data-label="Likely range of decisions">${range}</td>
          <td data-label="Stored history">${n(entry.history_count)} dated list${entry.history_count === 1 ? '' : 's'}</td>
        </tr>`;
  }).join('\n        ');

  const resolvedRows = resolved.slice(0, 30).map((entry) => `<tr>
          <th scope="row">${forecastEsc(entry.office_name || entry.office)}</th>
          <td data-label="Written after">${dateCell(entry.issued_after)}</td>
          <td data-label="Expected date">${dateCell(entry.expected_date)}</td>
          <td data-label="Actual date">${dateCell(entry.actual_date)}</td>
          <td data-label="Date result">${resultText(entry.date_hit, entry.date_status === 'forecast')}</td>
          <td data-label="Expected range">${rangeLabel(entry.expected_range)}</td>
          <td data-label="Actual decisions">${n(entry.actual_decisions)}</td>
          <td data-label="Range result">${resultText(entry.count_hit, entry.range_status === 'forecast')}</td>
        </tr>`).join('\n        ');

  const summaryRows = (Array.isArray(backtest && backtest.offices) ? backtest.offices : []).map((entry) => {
    const summary = backtestSummaryText(entry);
    return `<tr data-backtest-office="${forecastEsc(entry.office)}">
          <th scope="row"><a href="/${forecastEsc(entry.office)}-visa-decisions">${forecastEsc(entry.office_name || entry.office)}</a></th>
          <td data-label="Forecast lists">${n(entry.forecasts)}</td>
          <td data-label="Date hits">${summary.date}</td>
          <td data-label="Count range hits">${summary.range}</td>
        </tr>`;
  }).join('\n        ');

  const weeklyRows = (Array.isArray(backtest && backtest.weekly) ? backtest.weekly : []).map((entry) => `<tr>
          <th scope="row">Week of ${dateCell(entry.week_start)}</th>
          <td data-label="Forecasts">${n(entry.forecasts)}</td>
          <td data-label="Date hits">${n(entry.date_hits)} of ${n(entry.date_scored)}</td>
          <td data-label="Date accuracy">${entry.date_scored ? percent(entry.date_accuracy) : '—'}</td>
          <td data-label="Range scored">${n(entry.range_scored)}</td>
          <td data-label="Range hits">${n(entry.range_hits)} of ${n(entry.range_scored)}</td>
          <td data-label="Range accuracy">${entry.range_scored ? percent(entry.range_accuracy) : '—'}</td>
        </tr>`).join('\n        ');

  const caseRows = cases.slice(0, 24).map((entry) => `<tr>
          <th scope="row">${forecastEsc(entry.office_name || entry.office)}</th>
          <td data-label="Forecast written after">${dateCell(entry.issued_after)}</td>
          <td data-label="Expected date">${dateCell(entry.expected_date)}</td>
          <td data-label="Actual date">${dateCell(entry.actual_date)}</td>
          <td data-label="Date result">${resultText(entry.date_hit, entry.date_status === 'forecast')}</td>
          <td data-label="Expected range">${rangeLabel(entry.expected_range)}</td>
          <td data-label="Actual decisions">${n(entry.actual_decisions)}</td>
          <td data-label="Range result">${resultText(entry.count_hit, entry.range_status === 'forecast')}</td>
        </tr>`).join('\n        ');

  const recordedNote = resolved.length
    ? `<p class="small-note">Each row below is a forecast that was written after the previous stored list and then compared with the next real list.</p>
      <div class="table-wrap" role="region" aria-label="Recorded forecast results" tabindex="0">
        <table class="office-table stack-table">
          <caption>Forecasts written down before the next real list arrived</caption>
          <thead><tr><th scope="col">Office</th><th scope="col">Written after</th><th scope="col">Expected date</th><th scope="col">Actual date</th><th scope="col">Date result</th><th scope="col">Expected range</th><th scope="col">Actual decisions</th><th scope="col">Range result</th></tr></thead>
          <tbody>
        ${resolvedRows}
          </tbody>
        </table>
      </div>`
    : `<p class="callout"><strong>No new list has arrived since these forecasts were written on ${dateCell(asOf)}.</strong> When the next stored list arrives, this table will show the recorded forecast beside its actual date and count, and a new forecast will be written for the list after that. The backtest below already tests the same method against past stored lists.</p>`;

  return `    <h1>Irish visa publication forecast scoreboard</h1>
    <p class="page-meta">Forecasts written after the latest stored list on ${dateCell(asOf)} &bull; Not a guarantee &bull; Independent and unofficial</p>
    <p class="office-actions"><a class="btn primary" href="/visa?tab=search">Check a published decision</a> <a class="btn" href="/when-are-visa-decisions-published">Publication schedule</a></p>

    <p class="page-lede">For each of the six Irish visa offices, this page writes down a forecast for the next expected list date and a likely range of decisions before the next list drops. When a real list arrives it records a date hit or miss and whether the count landed in the range. A walk-forward backtest against past stored lists shows accuracy week by week.</p>

    <p class="callout"><strong>What these forecasts are.</strong> Every number comes from the tracker's stored report archive: publication dates and decision counts only. The date forecast is the median gap between consecutive stored publications. The count range uses recent cumulative growth for New Delhi, and the smallest-to-largest of the last six stored counts for the weekly and snapshot offices. A series needs at least 4 dated lists for a date forecast and 8 for a count range; where it is shorter, the table says <strong>Not enough data</strong> rather than guessing. These are expectations, not promises, and they are not approval rates.</p>

    <section>
      <h2>Current forecasts written before the next list</h2>
      <div class="table-wrap" role="region" aria-label="Current publication forecasts" tabindex="0">
        <table class="office-table stack-table">
          <caption>Forecast for the next published list by office, written after the latest stored file</caption>
          <thead><tr><th scope="col">Office</th><th scope="col">Latest stored list</th><th scope="col">Next expected list date</th><th scope="col">Likely range of decisions</th><th scope="col">Stored history</th></tr></thead>
          <tbody>
        ${currentRows}
          </tbody>
        </table>
      </div>
      <p class="small-note">The saved forecast ledger is <a href="/data/forecast-ledger.json">forecast-ledger.json</a>. Each office page carries its own forecast and links back here.</p>
    </section>

    <section>
      <h2>Recorded forecast results</h2>
      ${recordedNote}
    </section>

    <section>
      <h2>Backtest against past lists</h2>
      <p>For every stored list after the first four dates, the model was run on the earlier history only and then compared with that real list. Across ${n(total.forecasts)} backtest lists, the date hit ${n(total.dateHits)} of ${n(total.dateScored)} (${pct(total.dateHits, total.dateScored)}) and the count range hit ${n(total.rangeHits)} of ${n(total.rangeScored)} scored (${pct(total.rangeHits, total.rangeScored)}). This is a retrospective backtest, not a claim that these were published before those past lists.</p>
      <div class="table-wrap" role="region" aria-label="Forecast backtest by office" tabindex="0">
        <table class="office-table">
          <caption>Backtest summary by office</caption>
          <thead><tr><th scope="col">Office</th><th scope="col">Forecast lists</th><th scope="col">Date hits</th><th scope="col">Count range hits</th></tr></thead>
          <tbody>
        ${summaryRows}
          </tbody>
        </table>
      </div>

      <h3>Accuracy week by week</h3>
      <div class="table-wrap" role="region" aria-label="Forecast accuracy week by week" tabindex="0">
        <table class="office-table stack-table">
          <caption>Walk-forward backtest accuracy grouped by UTC week of the actual list</caption>
          <thead><tr><th scope="col">Week starting</th><th scope="col">Forecasts</th><th scope="col">Date hits</th><th scope="col">Date accuracy</th><th scope="col">Range scored</th><th scope="col">Range hits</th><th scope="col">Range accuracy</th></tr></thead>
          <tbody>
        ${weeklyRows || '<tr><td colspan="7">Not enough stored history for a backtest yet.</td></tr>'}
          </tbody>
        </table>
      </div>

      <h3>Recent backtest comparisons</h3>
      <p class="small-note">The newest 24 walk-forward comparisons. The full case list and weekly totals are in <a href="/data/forecast-backtest.json">forecast-backtest.json</a>.</p>
      <div class="table-wrap" role="region" aria-label="Recent backtest comparisons" tabindex="0">
        <table class="office-table stack-table">
          <caption>Recent stored lists compared with the forecast made from earlier history</caption>
          <thead><tr><th scope="col">Office</th><th scope="col">Forecast written after</th><th scope="col">Expected date</th><th scope="col">Actual date</th><th scope="col">Date result</th><th scope="col">Expected range</th><th scope="col">Actual decisions</th><th scope="col">Range result</th></tr></thead>
          <tbody>
        ${caseRows || '<tr><td colspan="8">Not enough stored history for a backtest yet.</td></tr>'}
          </tbody>
        </table>
      </div>
    </section>

    <section>
      <h2>How to read the forecast</h2>
      <ul class="study-list">
        <li><strong>Next expected list date:</strong> the last stored report date plus the median gap between consecutive stored report dates for that office. A late or early official upload moves the actual date; the model does not read the clock.</li>
        <li><strong>Likely range of decisions:</strong> for New Delhi's cumulative file, the latest total plus the range of recent daily growth scaled to the expected gap; for the weekly reports and snapshot offices, the smallest and largest of the last six stored report counts. The unit is named beside the range.</li>
        <li><strong>Date hit or miss:</strong> a hit means the actual stored report date exactly matches the forecast date. A miss is recorded as a miss; dates are not adjusted after the fact.</li>
        <li><strong>Range hit or miss:</strong> a hit means the actual stored decision count is inside the forecast low-to-high range. Where a series was shorter than 8 dated lists, the count is not scored and says <strong>Not enough data</strong>.</li>
        <li><strong>Backtest:</strong> each past list is forecast using only the lists stored before it, so no future list leaks into a past forecast. Accuracy is the number of hits divided by the number scored; small samples are noisy.</li>
      </ul>
      <p class="page-nav"><a href="/when-are-visa-decisions-published">Publication schedule</a> &middot; <a href="/reports">Report archive</a> &middot; <a href="/data/reports/index.json">Stored report history (JSON)</a> &middot; <a href="/status">Data status</a></p>
    </section>`;
}
