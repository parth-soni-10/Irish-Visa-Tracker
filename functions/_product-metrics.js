/**
 * Product metrics from the privacy-light conversion events.
 *
 * The events carry a fixed vocabulary, a device class, an office, a source and
 * an in-memory page-session key. They carry no IP, cookie or free text. These
 * functions turn an exported array into the funnel, no-result recovery,
 * time-to-result, abandonment and the A/B prompt split. They are pure so the
 * same code runs in a tool, a test and a dashboard.
 */

const DAY_MS = 86400000;

function timeOf(value) {
  const time = Date.parse(String(value || '').includes('T')
    ? String(value)
    : String(value || '').replace(' ', 'T') + 'Z');
  return Number.isFinite(time) ? time : null;
}

export function bucketVariant(sessionId) {
  const id = String(sessionId || '');
  let hash = 2166136261;
  for (let index = 0; index < id.length; index += 1) {
    hash ^= id.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % 2 === 0 ? 'a' : 'b';
}

/** Keep a deterministic share of sessions without storing a new identifier. */
export function sampleSessions(rows, rate = 0.1) {
  const threshold = Math.max(0, Math.min(1, Number(rate) || 0)) * 4294967296;
  return (rows || []).filter((row) => {
    let hash = 2166136261;
    const id = String(row.session_id || '');
    for (let index = 0; index < id.length; index += 1) {
      hash ^= id.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0) < threshold;
  });
}

export function percentile(values, quantile) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((quantile / 100) * sorted.length))];
}

const RESULT_EVENTS = new Set(['application_search', 'search_match_office']);

export function computeProductMetrics(rows) {
  const events = (rows || [])
    .map((row) => ({ ...row, _time: timeOf(row.created_at) }))
    .filter((row) => row._time != null && row.event);
  const bySession = new Map();
  for (const event of events) {
    const key = event.session_id || 'unknown';
    if (!bySession.has(key)) bySession.set(key, []);
    bySession.get(key).push(event);
  }

  const counts = Object.create(null);
  for (const event of events) counts[event.event] = (counts[event.event] || 0) + 1;

  let sessions = 0;
  let starts = 0;
  let abandoned = 0;
  let recovered = 0;
  let noResultSessions = 0;
  const timeToResult = [];

  for (const list of bySession.values()) {
    list.sort((a, b) => a._time - b._time);
    const start = list.find((event) => event.event === 'search_started');
    if (!start) continue;
    sessions += 1;
    starts += 1;
    const later = list.filter((event) => event._time >= start._time);
    const firstResult = later.find((event) => RESULT_EVENTS.has(event.event));
    const firstNoResult = later.find((event) => event.event === 'search_no_result');
    if (firstNoResult) {
      noResultSessions += 1;
      const recovery = later.find((event) =>
        RESULT_EVENTS.has(event.event) && event._time > firstNoResult._time && event._time - firstNoResult._time <= 10 * 60 * 1000);
      if (recovery) recovered += 1;
    } else if (firstResult) {
      timeToResult.push((firstResult._time - start._time) / 1000);
    } else {
      abandoned += 1;
    }
  }

  const variant = { a: 0, b: 0 };
  for (const event of events) {
    if (event.event !== 'alert_prompt_view') continue;
    const source = String(event.source || '');
    if (/_a$/.test(source)) variant.a += 1;
    else if (/_b$/.test(source)) variant.b += 1;
  }

  return {
    status: sessions ? 'ok' : 'insufficient',
    sessions,
    starts,
    counts,
    no_result_sessions: noResultSessions,
    recovered_no_result: recovered,
    recovery_rate: noResultSessions ? Math.round((recovered / noResultSessions) * 1000) / 10 : null,
    abandoned,
    abandonment_rate: sessions ? Math.round((abandoned / sessions) * 1000) / 10 : null,
    time_to_result: {
      samples: timeToResult.length,
      p50_seconds: percentile(timeToResult, 50),
      p95_seconds: percentile(timeToResult, 95),
    },
    alert_prompt_variant: variant,
    minimum_note: 'A rate over fewer than 10 sessions is a direction, not a result.',
  };
}

const WATCHED_EVENTS = ['search_started', 'application_search', 'search_no_result', 'alert_prompt_view', 'watchlist_added', 'push_subscribed'];

export function weekOverWeek(current, previous, { minBaseline = 10, dropPct = 25 } = {}) {
  const now = current && current.counts ? current.counts : {};
  const before = previous && previous.counts ? previous.counts : {};
  const rows = WATCHED_EVENTS.map((event) => {
    const currentCount = Number(now[event]) || 0;
    const previousCount = Number(before[event]) || 0;
    const change = previousCount ? ((currentCount - previousCount) / previousCount) * 100 : null;
    return {
      event,
      current: currentCount,
      previous: previousCount,
      change_pct: change == null ? null : Math.round(change * 10) / 10,
      drop: previousCount >= minBaseline && change != null && change <= -dropPct,
    };
  });
  return { rows, drops: rows.filter((row) => row.drop) };
}
