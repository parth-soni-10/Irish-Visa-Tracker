/**
 * Natural-language query endpoint with citations.
 *
 * This is deliberately rule-based, not a model: it maps a question to the
 * filters the search index already understands, returns the matching rows and
 * attaches the official file that each row came from. Every sentence in
 * `answer` is derived from the returned rows, so the endpoint cannot invent a
 * number. `POST /api/ask` with `{ "question": "approved study decisions in New
 * Delhi last month" }`.
 */

import { MAX_JSON_BODY_BYTES, readJsonBody } from '../_lib/http/_json-body.js';
import { askBodySchema, validate } from '../_lib/data/_schemas.js';
import { __searchInternals } from './search.js';
import { checkRateLimit, getClientIp } from '../_lib/data/rate-limit.js';
import { logEvent } from '../_lib/http/monitoring.js';

const MONTHS = {
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6,
  july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
  jan: 1, feb: 2, mar: 3, apr: 4, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

const OFFICES = [
  ['abu dhabi', 'abu-dhabi'], ['new delhi', 'new-delhi'],
  ['new-delhi', 'new-delhi'], ['abu-dhabi', 'abu-dhabi'],
  ['beijing', 'beijing'], ['dublin', 'dublin'], ['abuja', 'abuja'], ['ankara', 'ankara'],
];

const STOPWORDS = new Set([
  'a', 'an', 'all', 'and', 'any', 'application', 'applications', 'are', 'at', 'be',
  'between', 'by', 'decision', 'decisions', 'did', 'do', 'does', 'for', 'from',
  'get', 'give', 'how', 'i', 'in', 'is', 'it', 'last', 'list', 'many', 'me', 'month',
  'of', 'on', 'or', 'past', 'show', 'since', 'than', 'that', 'the', 'this', 'to',
  'visa', 'was', 'were', 'what', 'when', 'which', 'who', 'with', 'year', 'years',
  'approved', 'approvals', 'granted', 'refused', 'rejected', 'denied',
]);

const DAY_MS = 86400000;

function iso(date) {
  return date.toISOString().slice(0, 10);
}

function monthBounds(year, month) {
  const start = new Date(Date.UTC(year, month - 1, 1));
  const end = new Date(Date.UTC(year, month, 0));
  return { from: iso(start), to: iso(end) };
}

function parseYear(text, fallback) {
  const match = String(text).match(/\b(20\d{2})\b/);
  return match ? Number(match[1]) : fallback;
}

/**
 * Map a question to the search filters and a short interpretation.
 * Exported so the eval set can exercise it without a request.
 */
export function interpretQuestion(question, now = new Date()) {
  const text = String(question || '').toLowerCase();
  const filters = {};
  const notes = [];
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

  for (const [alias, slug] of OFFICES) {
    if (text.includes(alias)) { filters.embassy = slug; break; }
  }
  if (/\b(refused|rejected|denied)\b/.test(text)) filters.decision = 'Refused';
  else if (/\b(approved|granted|approvals?|accepted)\b/.test(text)) filters.decision = 'Approved';

  const number = (text.match(/\b(\d{6,})\b/) || [])[1] || '';
  if (number) notes.push('looked up one application number');

  const explicit = [...text.matchAll(/\b(20\d{2}-\d{2}-\d{2})\b/g)].map((match) => match[1]);
  if (explicit.length === 1) {
    filters.date_from = explicit[0];
    filters.date_to = explicit[0];
  } else if (explicit.length >= 2) {
    filters.date_from = explicit[0];
    filters.date_to = explicit[1];
  } else {
    const lastDays = text.match(/\b(?:last|past)\s+(\d{1,3})\s+days?\b/);
    const monthMatch = text.match(/\b(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\b(?:\s+(20\d{2}))?/);
    if (lastDays) {
      const from = new Date(today.getTime() - Number(lastDays[1]) * DAY_MS);
      filters.date_from = iso(from);
      filters.date_to = iso(today);
    } else if (/\btoday\b/.test(text)) {
      filters.date_from = iso(today);
      filters.date_to = iso(today);
    } else if (/\byesterday\b/.test(text)) {
      const day = new Date(today.getTime() - DAY_MS);
      filters.date_from = iso(day);
      filters.date_to = iso(day);
    } else if (/\blast month\b/.test(text)) {
      const previous = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1));
      const bounds = monthBounds(previous.getUTCFullYear(), previous.getUTCMonth() + 1);
      filters.date_from = bounds.from;
      filters.date_to = bounds.to;
    } else if (monthMatch) {
      const month = MONTHS[monthMatch[1]];
      const year = parseYear(monthMatch[2] || text, today.getUTCFullYear());
      const bounds = monthBounds(year, month);
      filters.date_from = bounds.from;
      filters.date_to = bounds.to;
    } else if (/\bthis month\b/.test(text)) {
      const bounds = monthBounds(today.getUTCFullYear(), today.getUTCMonth() + 1);
      filters.date_from = bounds.from;
      filters.date_to = iso(today);
    }
  }

  const terms = text
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((word) => word && !STOPWORDS.has(word) && !/^\d{4,}$/.test(word));
  const query = number || terms.join(' ');

  if (filters.embassy) notes.push(`office ${filters.embassy}`);
  if (filters.decision) notes.push(`${filters.decision.toLowerCase()} decisions`);
  if (filters.date_from) {
    notes.push(filters.date_from === filters.date_to
      ? `dated ${filters.date_from}`
      : `dated ${filters.date_from} to ${filters.date_to}`);
  }
  if (number) notes.unshift(`number ${number}`);

  return {
    filters,
    query,
    interpretation: notes.length ? notes.join(', ') : 'latest decisions from every office',
  };
}

function etagFor(text) {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `"${(hash >>> 0).toString(16)}"`;
}

function json(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extra,
    },
  });
}

const OFFICE_LABELS = {
  'new-delhi': 'New Delhi',
  beijing: 'Beijing',
  dublin: 'Dublin',
  'abu-dhabi': 'Abu Dhabi',
  abuja: 'Abuja',
  ankara: 'Ankara',
};

function labelForFilters(filters) {
  const parts = [filters.embassy ? (OFFICE_LABELS[filters.embassy] || filters.embassy) : 'all offices'];
  if (filters.date_from) {
    parts.push(filters.date_from === filters.date_to
      ? `on ${filters.date_from}`
      : `from ${filters.date_from} to ${filters.date_to}`);
  }
  return parts.join(' ');
}

export async function onRequestPost(context = {}) {
  const { request, env } = context;
  if (!request) return json({ error: 'Request required' }, 400);

  const rate = await checkRateLimit(env, {
    bucket: 'ask',
    subject: getClientIp(request),
    limit: 120,
    windowSeconds: 60,
  });
  if (!rate.allowed) {
    return json({ error: 'Too many questions. Try again in a minute.' }, 429, {
      'Retry-After': String(rate.retryAfter || 60),
    });
  }

  try {
    const parsed = await readJsonBody(request);
    if (parsed.tooLarge) return json({ error: `Body must be at most ${MAX_JSON_BODY_BYTES} bytes` }, 413);
    if (parsed.invalid) return json({ error: 'Body must be valid JSON' }, 400);
    const body = parsed.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return json({ error: 'Body must be a JSON object' }, 400);
    }
    const checked = validate(askBodySchema, body);
    if (!checked.ok) {
      return json({ error: 'Invalid question body', details: checked.details }, 400);
    }
    const { question } = checked.data;
    const limit = Math.min(20, Math.max(1, Number(checked.data.limit) || 10));

    const { filters, query, interpretation } = interpretQuestion(question);
    const loaded = await __searchInternals.loadAllDecisions(request, env, filters);
    if (!loaded || !Object.keys(loaded.offices || {}).length) {
      return json({ error: 'Search data unavailable' }, 503);
    }

    let rows;
    if (query) {
      rows = __searchInternals.fuzzySearch(loaded.decisions, query, filters);
      if (!rows.length) rows = __searchInternals.applyFilters(loaded.decisions, filters);
    } else {
      rows = __searchInternals.applyFilters(loaded.decisions, filters);
    }
    rows.sort((a, b) => String(b.date).localeCompare(String(a.date)) ||
      String(a.number).localeCompare(String(b.number)));
    const results = rows.slice(0, limit).map((row) => {
      const decorated = __searchInternals.decorateResult(
        { ...row },
        loaded.offices[row.embassy] || {},
      );
      return {
        number: decorated.number,
        date: decorated.date,
        decision: decorated.decision,
        office: decorated.embassy,
        office_name: (loaded.offices[row.embassy] || {}).name || row.embassy,
        source: decorated.source,
        source_label: decorated.source_label,
        report_date: decorated.report_date,
        source_url: decorated.source_url,
        checksum: decorated.checksum,
      };
    });

    const citations = [];
    const seen = new Set();
    for (const row of results) {
      const key = [row.office, row.report_date, row.source_url].join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      citations.push({
        office: row.office,
        office_name: row.office_name,
        report_date: row.report_date,
        source_url: row.source_url,
        checksum: row.checksum,
      });
    }

    const decisionLabel = filters.decision ? filters.decision.toLowerCase() + ' ' : '';
    const answer = results.length
      ? `Found ${results.length} ${decisionLabel}decision${results.length === 1 ? '' : 's'} for ${labelForFilters(filters)}. ` +
        `They come from ${citations.length} official file${citations.length === 1 ? '' : 's'}; each row below carries its source and checksum.`
      : `No published decision matched ${labelForFilters(filters)}. The office may not have published a file for that period, or the rows may be in a newer file.`;

    const payload = {
      success: true,
      question,
      interpretation,
      filters,
      answer,
      results,
      citations,
      total: rows.length,
      disclaimer: 'Answers are derived from the published office files only. This is not immigration or legal advice.',
    };
    const text = JSON.stringify(payload);
    const etag = etagFor(text);
    if (request.headers.get('If-None-Match') === etag) {
      return new Response(null, { status: 304, headers: { ETag: etag, 'Cache-Control': 'no-store' } });
    }
    logEvent('info', 'ask_query', {
      results: results.length,
      office: filters.embassy || 'all',
    });
    return new Response(text, {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        ETag: etag,
      },
    });
  } catch (error) {
    console.error('Ask error:', error);
    return json({ error: 'Question failed' }, 500);
  }
}

export async function onRequestGet() {
  return json({
    endpoint: 'POST /api/ask',
    body: { question: 'approved decisions in New Delhi last month', limit: 10 },
    notes: [
      'Rule-based: it maps words to office, decision and date filters.',
      'Every row carries the official source and checksum.',
      'It never answers a question the published files cannot support.',
    ],
  });
}

export const onRequest = { POST: onRequestPost, GET: onRequestGet };
