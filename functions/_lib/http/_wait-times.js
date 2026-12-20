/**
 * Community wait-time submissions API.
 *
 * GET  /api/wait-times?office=&visaType=&since= - aggregated anonymous stats
 * POST /api/wait-times                          - one anonymous report
 * POST /api/wait-times/compare                  - aggregate for a saved wait
 *
 * Storage is D1 (`wait_times`), like the rest of the site. The earlier draft
 * imported @vercel/kv, which this project does not use and which made every
 * local Functions build fail; nothing here depends on an external store.
 *
 * Figures come from _wait-stats.js so the form, the office pages and this API
 * cannot disagree. A group under MIN_SHARES returns null figures, never a
 * median from one or two people.
 */

import { ensureSchema } from "../data/db-schema.js";
import { readJsonBody } from "./_json-body.js";
import { checkRateLimit, getClientIp } from "../data/rate-limit.js";
import { MIN_SHARES, SHARE_LIMIT_PER_DAY, summarise } from "./_wait-stats.js";
import { OFFICE_SLUGS } from '../../../shared/offices.js';

const WAIT_TIMES_PATH = "/api/wait-times";
const WAIT_TIMES_COMPARE_PATH = "/api/wait-times/compare";
const WAIT_TIMES_JSON_PATH = "/wait-times.json";
const MAX_ROWS = 10000;
const VALID_OFFICES = OFFICE_SLUGS;
const VALID_VISA_TYPES = ["study", "visit", "business", "employment", "join-family", "other"];
const VALID_OUTCOMES = ["approved", "refused", "withdrawn"];

function json(body, status = 200, extra = {}) {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
    ...extra,
  });
  headers.set("X-Content-Type-Options", "nosniff");
  return new Response(JSON.stringify(body), { status, headers });
}

function isIsoDate(value) {
  const raw = String(value || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return false;
  const date = new Date(raw + "T00:00:00Z");
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === raw;
}

export function validateSubmission(body) {
  const errors = [];
  const office = String(body.office || "").toLowerCase();
  const visaType = String(body.visaType || "").toLowerCase();
  const appliedDate = String(body.appliedDate || "").trim();
  const decidedDate = String(body.decidedDate || "").trim();
  const outcome = String(body.outcome || "").toLowerCase();
  const daysWaited = parseInt(body.daysWaited, 10);
  const today = new Date().toISOString().slice(0, 10);

  if (!VALID_OFFICES.includes(office)) errors.push("office must be one of: " + VALID_OFFICES.join(", "));
  if (!VALID_VISA_TYPES.includes(visaType)) errors.push("visaType must be one of: " + VALID_VISA_TYPES.join(", "));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(appliedDate)) errors.push("appliedDate must be YYYY-MM-DD");
  else if (!isIsoDate(appliedDate)) errors.push("appliedDate must be a real calendar date");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(decidedDate)) errors.push("decidedDate must be YYYY-MM-DD");
  else if (!isIsoDate(decidedDate)) errors.push("decidedDate must be a real calendar date");
  if (!VALID_OUTCOMES.includes(outcome)) errors.push("outcome must be one of: " + VALID_OUTCOMES.join(", "));
  if (!Number.isInteger(daysWaited) || daysWaited < 0 || daysWaited > 1000) {
    errors.push("daysWaited must be an integer 0-1000");
  }
  if (isIsoDate(appliedDate) && isIsoDate(decidedDate)) {
    if (decidedDate < appliedDate) {
      errors.push("decidedDate cannot be before appliedDate");
    }
    if (decidedDate > today) {
      errors.push("decidedDate cannot be in the future");
    }
  }

  return {
    errors,
    data: {
      office,
      visaType,
      appliedDate,
      decidedDate,
      outcome,
      daysWaited,
      submittedAt: new Date().toISOString(),
    },
  };
}

function percentile(sorted, p) {
  if (!sorted.length) return null;
  const index = Math.max(0, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[index];
}

function aggregateStats(submissions, { office, visaType, since, ownWait } = {}) {
  let filtered = submissions;
  if (office) filtered = filtered.filter((row) => row.office === office);
  if (visaType) filtered = filtered.filter((row) => row.visaType === visaType);
  if (since) filtered = filtered.filter((row) => row.submittedAt >= since);

  const byOutcome = {};
  const byVisaType = {};
  const waits = filtered
    .map((row) => Number(row.daysWaited))
    .filter((value) => Number.isInteger(value) && value >= 0 && value <= 1000)
    .sort((a, b) => a - b);
  const summary = summarise(waits, ownWait);

  for (const row of filtered) {
    byOutcome[row.outcome] = (byOutcome[row.outcome] || 0) + 1;
    byVisaType[row.visaType] = (byVisaType[row.visaType] || 0) + 1;
  }

  // The office pages need one gated summary per visa type. Never combine two
  // visa types into one middle, and never publish a figure below the gate.
  const groups = [];
  if (office && !visaType) {
    for (const type of VALID_VISA_TYPES) {
      const rows = filtered.filter((row) => row.visaType === type);
      if (!rows.length) continue;
      groups.push({
        visaType: type,
        ...summarise(rows.map((row) => row.daysWaited)),
      });
    }
  }

  return {
    count: filtered.length,
    outcomes: byOutcome,
    visaTypes: byVisaType,
    waitTime: summary.status === "ok"
      ? {
          min: summary.min,
          max: summary.max,
          median: summary.median,
          p25: percentile(waits, 25),
          p75: percentile(waits, 75),
          p90: percentile(waits, 90),
        }
      : { min: null, max: null, median: null, p25: null, p75: null, p90: null },
    summary,
    groups,
    minimum: MIN_SHARES,
    latestSubmission: filtered[filtered.length - 1]?.submittedAt || null,
    filters: { office, visaType, since },
  };
}

async function loadSubmissions(env) {
  const { results } = await env.DB.prepare(
    "SELECT fields FROM wait_times ORDER BY id DESC LIMIT ?"
  ).bind(MAX_ROWS).all();
  const rows = (results || []).map((row) => {
    try {
      return JSON.parse(row.fields);
    } catch {
      return null;
    }
  }).filter(Boolean);
  return rows.reverse();
}

async function handleGet(request, env) {
  if (!env.DB) {
    return json({ ok: true, ...aggregateStats([], {}) });
  }
  try {
    await ensureSchema(env.DB);
    const url = new URL(request.url);
    const office = url.searchParams.get("office") || null;
    const visaType = url.searchParams.get("visaType") || null;
    const since = url.searchParams.get("since") || null;
    const submissions = await loadSubmissions(env);
    return json(
      { ok: true, ...aggregateStats(submissions, { office, visaType, since }) },
      200,
      { "Cache-Control": "public, max-age=60, stale-while-revalidate=120" }
    );
  } catch (error) {
    console.error("wait-times read failed:", error);
    return json({ ok: false, error: "Could not read wait times" }, 500);
  }
}

async function handlePost(request, env) {
  if (!env.DB) {
    return json({ ok: false, error: "Wait-time storage is unavailable" }, 503);
  }

  const gate = await checkRateLimit(env, {
    bucket: "wait-times",
    subject: getClientIp(request),
    limit: 3,
    windowSeconds: 3600,
  });
  if (!gate.allowed) {
    return json(
      { ok: false, error: "Rate limit exceeded. Try again later." },
      429,
      { "Retry-After": String(gate.retryAfter || 3600) }
    );
  }

  const parsed = await readJsonBody(request);
  if (parsed.tooLarge) return json({ ok: false, error: "Request body is too large" }, 413);
  if (parsed.invalid) return json({ ok: false, error: "Invalid JSON body" }, 400);

  const { errors, data } = validateSubmission(parsed.body || {});
  if (errors.length) return json({ ok: false, error: errors.join("; ") }, 400);

  // One share per office per day. The browser keeps the first copy of this
  // rule; this gate is the server-side check. The store has no person-level
  // key, so the connection is the closest subject D1 can count. A fixed UTC
  // day keeps the counter durable across isolates.
  const dayGate = await checkRateLimit(env, {
    bucket: "wait-share-" + data.office,
    subject: getClientIp(request),
    limit: SHARE_LIMIT_PER_DAY,
    windowSeconds: 86400,
  });
  if (!dayGate.allowed) {
    return json(
      {
        ok: false,
        code: "already-shared-today",
        error: "You have already shared a wait for this office today. One share per office per day. Try again tomorrow.",
      },
      429,
      { "Retry-After": String(dayGate.retryAfter || 3600) }
    );
  }

  try {
    await ensureSchema(env.DB);
    await env.DB.prepare(
      `INSERT INTO wait_times
        (fields, office, visa_type, applied_date, decided_date, outcome, days_waited, submitted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      JSON.stringify(data),
      data.office,
      data.visaType,
      data.appliedDate,
      data.decidedDate,
      data.outcome,
      data.daysWaited,
      data.submittedAt
    ).run();
  } catch (error) {
    console.error("wait-times write failed:", error);
    return json({ ok: false, error: "Could not save the report" }, 500);
  }

  // The share is saved. A summary failure must not report the save as failed;
  // the client can ask the compare endpoint again.
  let summary = null;
  try {
    const submissions = await loadSubmissions(env);
    summary = aggregateStats(submissions, {
      office: data.office,
      visaType: data.visaType,
      ownWait: data.daysWaited,
    }).summary;
  } catch (error) {
    console.error("wait-times summary after write failed:", error);
  }

  return json({ ok: true, submission: data, summary, minimum: MIN_SHARES });
}

async function handleCompare(request, env) {
  const parsed = await readJsonBody(request);
  if (parsed.tooLarge) return json({ ok: false, error: "Request body is too large" }, 413);
  if (parsed.invalid) return json({ ok: false, error: "Invalid JSON body" }, 400);

  const body = parsed.body || {};
  const office = String(body.office || "").toLowerCase();
  const visaType = String(body.visaType || "").toLowerCase();
  const daysWaited = Number(body.daysWaited);
  const errors = [];
  if (!VALID_OFFICES.includes(office)) errors.push("office must be one of: " + VALID_OFFICES.join(", "));
  if (!VALID_VISA_TYPES.includes(visaType)) errors.push("visaType must be one of: " + VALID_VISA_TYPES.join(", "));
  if (!Number.isInteger(daysWaited) || daysWaited < 0 || daysWaited > 1000) {
    errors.push("daysWaited must be an integer 0-1000");
  }
  if (errors.length) return json({ ok: false, error: errors.join("; ") }, 400);

  if (!env.DB) {
    return json({
      ok: true,
      summary: summarise([], daysWaited),
      minimum: MIN_SHARES,
      filters: { office, visaType },
    });
  }

  try {
    await ensureSchema(env.DB);
    const submissions = await loadSubmissions(env);
    const result = aggregateStats(submissions, { office, visaType, ownWait: daysWaited });
    return json({ ok: true, summary: result.summary, minimum: MIN_SHARES, filters: { office, visaType } });
  } catch (error) {
    console.error("wait-times compare failed:", error);
    return json({ ok: false, error: "Could not read wait times" }, 500);
  }
}

export async function handleWaitTimes(request, env) {
  const pathname = new URL(request.url).pathname;
  if (pathname === WAIT_TIMES_COMPARE_PATH) {
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: { Allow: "POST, OPTIONS", "Cache-Control": "no-store" },
      });
    }
    if (request.method === "POST") return handleCompare(request, env);
    return json({ ok: false, error: "Method not allowed" }, 405, { Allow: "POST, OPTIONS" });
  }

  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: { Allow: "GET, HEAD, POST, OPTIONS", "Cache-Control": "no-store" },
    });
  }
  if (request.method === "GET" || request.method === "HEAD") return handleGet(request, env);
  if (request.method === "POST") return handlePost(request, env);
  return json({ ok: false, error: "Method not allowed" }, 405, { Allow: "GET, HEAD, POST, OPTIONS" });
}

export { WAIT_TIMES_PATH, WAIT_TIMES_COMPARE_PATH, WAIT_TIMES_JSON_PATH };
