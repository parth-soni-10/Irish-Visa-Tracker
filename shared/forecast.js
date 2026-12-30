/**
 * Deterministic publication forecast and backtest model.
 *
 * Every input is a stored report entry from data/reports/index.json. Nothing
 * reads the clock: the same history always produces the same forecast, which
 * keeps generated pages reproducible and lets a forecast be committed before
 * the next list drops.
 *
 * Date forecast: median gap between consecutive stored publication dates.
 * Count range:
 *   - cumulative offices: latest total plus the min-to-max of recent daily
 *     increments scaled to the predicted gap;
 *   - weekly and snapshot offices: min-to-max of the last six stored counts.
 * Shorter series are reported as "not enough data" rather than guessed.
 */

import { OFFICE_BY_SLUG, OFFICE_NAMES, OFFICE_SLUGS } from './offices.js';
import { addDays } from './publication-schedule.js';

export const FORECAST_MODEL_VERSION = '1.0';
export const FORECAST_MIN_DATE_HISTORY = 4;
export const FORECAST_MIN_RANGE_HISTORY = 8;
export const FORECAST_RECENT_WINDOW = 6;

const DAY_MS = 24 * 60 * 60 * 1000;

function isoDate(value) {
  const raw = String(value || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : '';
}

export function forecastDaysBetween(from, to) {
  const a = isoDate(from);
  const b = isoDate(to);
  if (!a || !b) return 0;
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
}

/** Monday (YYYY-MM-DD) of the UTC week containing date, used for week buckets. */
export function forecastWeekStart(date) {
  const value = isoDate(date);
  if (!value) return '';
  const day = new Date(`${value}T00:00:00Z`).getUTCDay();
  const offset = (day + 6) % 7;
  return addDays(value, -offset);
}

/** Deduplicate repeated checks of one report date, keeping the largest count. */
export function normalizeForecastHistory(entries) {
  const byDate = new Map();
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (!entry) continue;
    const date = isoDate(entry.report_date || entry.date);
    const decisions = Number(entry.decisions);
    if (!date || !Number.isFinite(decisions) || decisions < 0) continue;
    const existing = byDate.get(date);
    if (!existing || decisions > existing.decisions) {
      byDate.set(date, { date, decisions: Math.round(decisions) });
    }
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

function median(values) {
  const list = values.filter((value) => Number.isFinite(value)).slice().sort((a, b) => a - b);
  if (!list.length) return null;
  const middle = Math.floor(list.length / 2);
  return list.length % 2 ? list[middle] : (list[middle - 1] + list[middle]) / 2;
}

function officeMeta(slug) {
  const shared = OFFICE_BY_SLUG[slug];
  const kind = shared && shared.kind === 'cumulative' && !shared.snapshot
    ? 'cumulative'
    : (shared && shared.kind === 'weekly' ? 'weekly' : 'snapshot');
  return {
    slug,
    name: (shared && shared.name) || OFFICE_NAMES[slug] || slug,
    kind
  };
}

/**
 * Forecast one office from its stored report history. The returned record has
 * separate date_status / range_status so a series can forecast a date while
 * still saying "not enough data" for its count range.
 */
export function forecastOffice(slug, rawHistory) {
  const meta = officeMeta(slug);
  const rows = normalizeForecastHistory(rawHistory);
  const latest = rows.length ? rows[rows.length - 1] : null;
  const count = rows.length;

  let expectedDate = '';
  let dateBasis = null;
  let dateReason = null;
  if (count < FORECAST_MIN_DATE_HISTORY || !latest) {
    dateReason = `At least ${FORECAST_MIN_DATE_HISTORY} dated lists are needed to forecast a date; this series has ${count}.`;
  } else {
    const gaps = [];
    for (let index = 1; index < rows.length; index += 1) {
      const gap = forecastDaysBetween(rows[index - 1].date, rows[index].date);
      if (gap > 0) gaps.push(gap);
    }
    const medianGap = median(gaps);
    if (medianGap === null) {
      dateReason = 'The stored dates do not contain a positive gap to estimate.';
    } else {
      const gapDays = Math.max(1, Math.round(medianGap));
      expectedDate = addDays(latest.date, gapDays);
      if (expectedDate) {
        dateBasis = {
          method: 'median_gap_between_stored_publications',
          median_gap_days: gapDays,
          gaps_used: gaps.length
        };
      } else {
        dateReason = 'The median gap could not produce a valid calendar date.';
      }
    }
  }

  let decisionsRange = null;
  let rangeBasis = null;
  let rangeReason = null;
  if (count < FORECAST_MIN_RANGE_HISTORY || !latest) {
    rangeReason = `At least ${FORECAST_MIN_RANGE_HISTORY} dated lists are needed to quote a count range; this series has ${count}.`;
  } else if (meta.kind === 'cumulative') {
    const gapDays = expectedDate && latest ? Math.max(1, forecastDaysBetween(latest.date, expectedDate)) : 1;
    const increments = [];
    const windowStart = Math.max(1, rows.length - FORECAST_RECENT_WINDOW);
    for (let index = windowStart; index < rows.length; index += 1) {
      const delta = rows[index].decisions - rows[index - 1].decisions;
      const days = forecastDaysBetween(rows[index - 1].date, rows[index].date);
      if (days > 0 && delta >= 0) increments.push((delta * gapDays) / days);
    }
    if (!increments.length) increments.push(0);
    const low = Math.round(latest.decisions + Math.min(...increments));
    const high = Math.round(latest.decisions + Math.max(...increments));
    decisionsRange = {
      low,
      high,
      unit: 'file_total',
      unit_label: 'Next file total',
      method: 'recent_cumulative_increment_range',
      window: increments.length,
      gap_days: gapDays
    };
    rangeBasis = {
      method: 'recent_cumulative_increments_scaled_to_predicted_gap',
      window: increments.length,
      gap_days: gapDays
    };
  } else {
    const recent = rows.slice(-FORECAST_RECENT_WINDOW).map((row) => row.decisions);
    const low = Math.min(...recent);
    const high = Math.max(...recent);
    const unit = meta.kind === 'weekly' ? 'report_decisions' : 'snapshot_total';
    decisionsRange = {
      low: Math.round(low),
      high: Math.round(high),
      unit,
      unit_label: meta.kind === 'weekly' ? 'Decisions in the next report' : 'Next snapshot total',
      method: 'recent_stored_count_range',
      window: recent.length,
      gap_days: null
    };
    rangeBasis = {
      method: 'range_of_recent_stored_counts',
      window: recent.length,
      gap_days: null
    };
  }

  const dateStatus = expectedDate ? 'forecast' : 'not_enough_data';
  const rangeStatus = decisionsRange ? 'forecast' : 'not_enough_data';
  return {
    office: slug,
    office_name: meta.name,
    kind: meta.kind,
    history_count: count,
    latest_date: latest ? latest.date : null,
    latest_decisions: latest ? latest.decisions : null,
    date_status: dateStatus,
    expected_date: expectedDate || null,
    date_basis: dateBasis,
    date_reason: dateReason,
    range_status: rangeStatus,
    decisions_range: decisionsRange,
    range_basis: rangeBasis,
    range_reason: rangeReason,
    status: dateStatus === 'forecast' && rangeStatus === 'forecast'
      ? 'forecast'
      : (dateStatus === 'forecast' || rangeStatus === 'forecast' ? 'partial' : 'not_enough_data')
  };
}

export function openForecastRecord(forecast, { issuedAfter = null, issuedAsOf = null } = {}) {
  return {
    ...forecast,
    model_version: FORECAST_MODEL_VERSION,
    issued_after: issuedAfter,
    issued_as_of: issuedAsOf
  };
}

/**
 * Resolve any previously written open forecast against newly stored lists and
 * write the next open forecast. Existing open forecasts that have not yet seen
 * a new list are preserved exactly; a successful comparison appends to
 * resolved. This is the persistent "written before the list drops" ledger.
 */
export function updateForecastLedger(existingLedger, historiesBySlug) {
  const existingOpen = new Map(
    (Array.isArray(existingLedger && existingLedger.open) ? existingLedger.open : [])
      .filter((entry) => entry && entry.office)
      .map((entry) => [entry.office, entry])
  );
  const resolved = Array.isArray(existingLedger && existingLedger.resolved)
    ? existingLedger.resolved.map((entry) => ({ ...entry }))
    : [];
  const normalized = new Map();
  const asOfDates = [];
  for (const slug of OFFICE_SLUGS) {
    const rows = normalizeForecastHistory(historiesBySlug && historiesBySlug[slug]);
    normalized.set(slug, rows);
    if (rows.length) asOfDates.push(rows[rows.length - 1].date);
  }
  const asOf = asOfDates.sort().pop() || null;
  const open = [];
  for (const slug of OFFICE_SLUGS) {
    const rows = normalized.get(slug);
    if (!rows.length) {
      open.push(openForecastRecord(forecastOffice(slug, []), { issuedAfter: null, issuedAsOf: asOf }));
      continue;
    }
    const latestDate = rows[rows.length - 1].date;
    const previous = existingOpen.get(slug);
    const previousValid = previous && previous.office === slug
      && (previous.model_version || FORECAST_MODEL_VERSION) === FORECAST_MODEL_VERSION
      && typeof previous.issued_after === 'string';
    const cursor = previousValid ? rows.findIndex((row) => row.date === previous.issued_after) : -1;
    if (previousValid && cursor >= 0 && cursor < rows.length - 1) {
      let openEntry = previous;
      for (let index = cursor + 1; index < rows.length; index += 1) {
        const actual = rows[index];
        const range = openEntry.decisions_range;
        const dateHit = openEntry.date_status === 'forecast' && openEntry.expected_date
          ? openEntry.expected_date === actual.date
          : null;
        const countHit = openEntry.range_status === 'forecast' && range
          ? actual.decisions >= range.low && actual.decisions <= range.high
          : null;
        resolved.push({
          office: slug,
          office_name: openEntry.office_name || officeMeta(slug).name,
          model_version: openEntry.model_version || FORECAST_MODEL_VERSION,
          issued_after: openEntry.issued_after,
          issued_as_of: openEntry.issued_as_of || null,
          expected_date: openEntry.expected_date || null,
          date_status: openEntry.date_status || 'not_enough_data',
          date_hit: dateHit,
          expected_range: range
            ? { low: range.low, high: range.high, unit: range.unit, unit_label: range.unit_label, method: range.method }
            : null,
          range_status: openEntry.range_status || 'not_enough_data',
          count_hit: countHit,
          actual_date: actual.date,
          actual_decisions: actual.decisions,
          actual_week_start: forecastWeekStart(actual.date)
        });
        openEntry = openForecastRecord(forecastOffice(slug, rows.slice(0, index + 1)), {
          issuedAfter: actual.date,
          issuedAsOf: actual.date
        });
      }
      openEntry = { ...openEntry, issued_as_of: asOf };
      open.push(openEntry);
    } else if (previousValid && cursor === rows.length - 1) {
      open.push({ ...previous });
    } else {
      open.push(openForecastRecord(forecastOffice(slug, rows), {
        issuedAfter: latestDate,
        issuedAsOf: asOf
      }));
    }
  }
  resolved.sort((a, b) => String(a.actual_date || '').localeCompare(String(b.actual_date || ''))
    || String(a.office || '').localeCompare(String(b.office || '')));
  return {
    model_version: FORECAST_MODEL_VERSION,
    as_of: asOf,
    open,
    resolved
  };
}

function summarizeCases(cases) {
  const total = cases.length;
  const dateScored = cases.filter((entry) => entry.date_hit !== null);
  const dateHits = dateScored.filter((entry) => entry.date_hit).length;
  const rangeScored = cases.filter((entry) => entry.count_hit !== null);
  const rangeHits = rangeScored.filter((entry) => entry.count_hit).length;
  const pct = (hits, scored) => (scored ? Math.round((hits / scored) * 1000) / 10 : null);
  return {
    forecasts: total,
    date_scored: dateScored.length,
    date_hits: dateHits,
    date_accuracy: pct(dateHits, dateScored.length),
    range_scored: rangeScored.length,
    range_hits: rangeHits,
    range_accuracy: pct(rangeHits, rangeScored.length)
  };
}

/**
 * Walk-forward backtest: each past list is forecast using only the lists
 * stored before it, then compared with the actual date and count.
 */
export function buildForecastBacktest(historiesBySlug) {
  const cases = [];
  const normalized = new Map();
  const asOfDates = [];
  for (const slug of OFFICE_SLUGS) {
    const rows = normalizeForecastHistory(historiesBySlug && historiesBySlug[slug]);
    normalized.set(slug, rows);
    if (rows.length) asOfDates.push(rows[rows.length - 1].date);
    const meta = officeMeta(slug);
    for (let index = FORECAST_MIN_DATE_HISTORY; index < rows.length; index += 1) {
      const history = rows.slice(0, index);
      const forecast = forecastOffice(slug, history);
      const actual = rows[index];
      const range = forecast.decisions_range;
      cases.push({
        office: slug,
        office_name: meta.name,
        kind: meta.kind,
        issued_after: rows[index - 1].date,
        history_count: history.length,
        expected_date: forecast.expected_date,
        date_status: forecast.date_status,
        date_hit: forecast.date_status === 'forecast' ? forecast.expected_date === actual.date : null,
        expected_range: range ? { low: range.low, high: range.high, unit: range.unit, unit_label: range.unit_label, method: range.method } : null,
        range_status: forecast.range_status,
        count_hit: range ? actual.decisions >= range.low && actual.decisions <= range.high : null,
        actual_date: actual.date,
        actual_decisions: actual.decisions,
        week_start: forecastWeekStart(actual.date)
      });
    }
  }
  cases.sort((a, b) => String(a.actual_date).localeCompare(String(b.actual_date))
    || String(a.office).localeCompare(String(b.office)));
  const offices = OFFICE_SLUGS.map((slug) => {
    const meta = officeMeta(slug);
    return {
      office: slug,
      office_name: meta.name,
      kind: meta.kind,
      ...summarizeCases(cases.filter((entry) => entry.office === slug))
    };
  });
  const weeks = [...new Set(cases.map((entry) => entry.week_start))].sort();
  const weekly = weeks.map((weekStart) => ({
    week_start: weekStart,
    ...summarizeCases(cases.filter((entry) => entry.week_start === weekStart))
  }));
  return {
    model_version: FORECAST_MODEL_VERSION,
    as_of: asOfDates.sort().pop() || null,
    minimums: {
      date_history: FORECAST_MIN_DATE_HISTORY,
      range_history: FORECAST_MIN_RANGE_HISTORY,
      recent_window: FORECAST_RECENT_WINDOW
    },
    offices,
    weekly,
    cases
  };
}
