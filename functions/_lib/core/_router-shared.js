import { handleHealthCheck } from "../http/health.js";
import { handleWaitTimes, WAIT_TIMES_COMPARE_PATH, WAIT_TIMES_PATH, WAIT_TIMES_JSON_PATH } from "../http/_wait-times.js";
import { getRequestId, logEvent, logRequest, withRequestId } from "../http/monitoring.js";
import { ensureSchema } from "../data/db-schema.js";
export { ensureSchema };
import { checkRateLimit, getClientIp } from "../data/rate-limit.js";
import { NOTIFIABLE_FORMS, notifyFeedback } from "../telegram/feedback-notify.js";
import { getDb } from "../data/db-guard.js";
import {
  DOCUMENTS,
  MARKDOWN_ALIASES,
  NOT_ACCEPTABLE_MARKDOWN,
  OFFICE_MARKDOWN_PATHS,
  STATUS_MARKDOWN_PATHS,
  liveOfficeMarkdown,
  liveStatusMarkdown,
  markdownResponse,
  negotiate,
  notFoundMarkdown,
} from "../content/_agent-docs.js";

import { INLINE_STYLE_SHA256S } from '../http/_csp-inline-style.js';
import { OFFICE_SLUGS } from '../../../shared/offices.js';

export const FORM_NAMES = new Set(["suggestions", "corrections", "feedback"]);
// A visitor correcting a typo submits twice, not thirty times. The budget is
// per form and per client IP, counted in the durable rate-limit table.
export const FORM_SUBMISSIONS_PER_HOUR = 3;
export const CORRECTION_OFFICES = new Set(OFFICE_SLUGS);
export const CORRECTION_ISSUES = new Set(["wrong_decision", "missing_row", "wrong_date", "wrong_office", "other"]);
export const FEEDBACK_TOPICS = new Set(["suggestion", "complaint"]);
// One reply-address rule for every form that accepts an optional email.
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
// Read-only feed for the nightly community sync. Deliberately narrow: only the
// three timeline form names are ever returned, never `suggestions`, which holds
// a visitor's name and free text.
export const TELEGRAM_PATHS = new Set(["/api/telegram/start", "/api/telegram/webhook"]);
export const TELEGRAM_LINK_STATUS_PATH = "/api/telegram/link/status";
export const PREDICT_PATH = "/api/predict";
export const PREDICT_FEEDBACK_PATH = "/api/predict/feedback";
export const TELEGRAM_BROADCAST_PATH = "/api/telegram/broadcast";
export const CALENDAR_PATH = "/api/calendar/next-update.ics";
export const OFFICES_CALENDAR_PATH = "/api/calendar/offices.ics";
export const LIST_DATES_PATH = "/visa-list-dates.ics";
export const OFFICIAL_FEED_PATHS = new Set(["/feed.xml", "/official-file-feed.json"]);
// The newest decision list per office, newest first. Kept at /feed so it cannot
// be mistaken for the official-file feed at /feed.xml.
export const NEW_LISTS_FEED_PATHS = new Set(["/feed", "/feed/"]);
export const CHECKLIST_PATH = "/api/checklist";
export const VFS_APPOINTMENTS_PATH = "/api/vfs/appointments";
export const SEARCH_PATH = "/api/search";
export const ASK_PATH = "/api/ask";
export const ALERTS_PATH = "/api/alerts/run";

export const CONFIG_PATH = "/api/config";
export const EVENTS_PATH = "/api/events";
export const CLIENT_ERRORS_PATH = "/api/client-errors";
export const CSP_REPORT_PATH = "/api/csp-report";
export const REPORT_PATHS = new Set([
  "/api/reports/monthly", "/api/reports/changes", "/api/reports/corrections", "/api/digest/preview",
  "/api/digest/send"
]);

export const MAX_BODY = 16 * 1024;
export const NOT_FOUND_PATHS = new Set(["/404", "/404/", "/404.html"]);
// Pages that moved or were retired. The Pages Function owns these paths, so
// the redirect must live here rather than only in a static _redirects file.
export const LEGACY_REDIRECTS = new Map([
  ["/comparison", "/about#method"],
  ["/comparison.html", "/about#method"],
  ["/vac-transit", "/help#vac"],
  ["/vac-transit.html", "/help#vac"],
  // The weekly search-coverage dashboard is an ops artifact now, not a page.
  ["/search-coverage", "/status"],
  ["/search-coverage.html", "/status"],
  ["/community-timelines", "/wait-times"],
  ["/accuracy.html", "/accuracy"],
  // Pakistan has too few Dublin rows for a country page; the country list says so.
  ["/pakistan-visa-decisions", "/check#by-country"],
  ["/pakistan-visa-decisions.html", "/check#by-country"],
  // Five case tools merged into one page. Each old URL keeps its own part.
  ["/my-case", "/check#saved"],
  ["/my-case.html", "/check#saved"],
  ["/missing-decision", "/check#missing"],
  ["/missing-decision.html", "/check#missing"],
  ["/missing-decision.md", "/check#missing"],
  ["/visa-tracking", "/check#offices"],
  ["/visa-tracking.html", "/check#offices"],
  ["/find-my-office", "/check#office"],
  ["/find-my-office.html", "/check#office"],
  ["/find-my-office.md", "/check#office"],
  ["/bulk-tools", "/check#bulk"],
  ["/bulk-tools.html", "/check#bulk"],
  ["/feedback", "/contact#feedback"],
  ["/feedback.html", "/contact#feedback"],
  ["/community-timelines.html", "/wait-times"],
  ["/all-pages", "/"],
  ["/all-pages.html", "/"],
  ["/after-approval", "/approved-or-refused#after-approval"],
  ["/after-approval.html", "/approved-or-refused#after-approval"],
  ["/after-approval.md", "/approved-or-refused#after-approval"],
  ["/after-refusal", "/approved-or-refused#after-refusal"],
  ["/after-refusal.html", "/approved-or-refused#after-refusal"],
  ["/after-refusal.md", "/approved-or-refused#after-refusal"],
  ["/new-delhi-or-dublin", "/help#new-delhi-or-dublin"],
  ["/new-delhi-or-dublin.html", "/help#new-delhi-or-dublin"],
  ["/vfs-reference-vs-application-number", "/help#vfs-reference-vs-application-number"],
  ["/vfs-reference-vs-application-number.html", "/help#vfs-reference-vs-application-number"],
  ["/agent-widget", "/embed#agent-widget"],
  ["/agent-widget.html", "/embed#agent-widget"],
  ["/press", "/about#press"],
  ["/press.html", "/about#press"],
  ["/whats-new", "/about#whats-new"],
  ["/whats-new.html", "/about#whats-new"],
  ["/refusal-reasons/new-delhi", "/refusal-reasons#new-delhi"],
  ["/refusal-reasons/new-delhi.html", "/refusal-reasons#new-delhi"],
  ["/refusal-reasons/beijing", "/refusal-reasons#beijing"],
  ["/refusal-reasons/beijing.html", "/refusal-reasons#beijing"],
  ["/refusal-reasons/abu-dhabi", "/refusal-reasons#abu-dhabi"],
  ["/refusal-reasons/abu-dhabi.html", "/refusal-reasons#abu-dhabi"],
  ["/refusal-reasons/abuja", "/refusal-reasons#abuja"],
  ["/refusal-reasons/abuja.html", "/refusal-reasons#abuja"],
  ["/refusal-reasons/ankara", "/refusal-reasons#ankara"],
  ["/refusal-reasons/ankara.html", "/refusal-reasons#ankara"],
  ["/refusal-reasons/dublin", "/refusal-reasons#dublin"],
  ["/refusal-reasons/dublin.html", "/refusal-reasons#dublin"],
  ["/seasonal/january-intake", "/seasonal#january-intake"],
  ["/seasonal/january-intake.html", "/seasonal#january-intake"],
  ["/seasonal/summer-work-permits", "/seasonal#summer-work-permits"],
  ["/seasonal/summer-work-permits.html", "/seasonal#summer-work-permits"],
  ["/seasonal/autumn-intake", "/seasonal#autumn-intake"],
  ["/seasonal/autumn-intake.html", "/seasonal#autumn-intake"],
  ["/seasonal/holiday-season", "/seasonal#holiday-season"],
  ["/seasonal/holiday-season.html", "/seasonal#holiday-season"],
]);

// The dashboard's data files are written by the GitHub Actions job
// to the repository root. We serve them from the Pages asset bucket
// (which is the repo root at build time) so they're at known paths.
export const REPO_RAW = "https://raw.githubusercontent.com/parth-soni/irish-visa-tracker/main";

// A deployment must be visible on the next request. Never let a browser, a
// CDN, or a stale service worker reuse a response from an earlier build.
export const NO_STORE = "no-store, no-cache, must-revalidate, max-age=0";
export const HTML_CACHE = "no-cache, must-revalidate, max-age=0";
// The homepage is the one page with enough traffic to benefit from an edge
// copy. The browser still revalidates, so a deploy is visible on the next
// navigation; only the CDN may reuse the HTML for a minute.
export const SHARED_HTML_CACHE = "no-cache, must-revalidate, max-age=0";
export const SHARED_HTML_CDN = "public, s-maxage=60, stale-while-revalidate=300";
export const ASSET_CACHE = "public, max-age=31536000, immutable";
export const STATIC_CACHE = "public, max-age=3600, must-revalidate";
export const IMMUTABLE_ROOTS = new Set([
  "/analytics-chart.css",
  "/analytics-chart.js",
  "/pages.css",
  "/site-chrome.css",
  "/site-chrome.js",
  "/icon.svg",
  "/apple-touch-icon.png",
]);
// These URLs control deployment and service-worker updates. They must never
// be reused from an HTTP cache, even though /scripts/* is otherwise immutable.
export const NO_STORE_ASSETS = new Set(["/sw.js", "/scripts/index-sw.js"]);
// The build writes brotli and gzip siblings for the three large search files.
// Serving the precompressed bytes skips per-request compression and keeps the
// transfer small; the plain file remains the fallback.
export const PRECOMPRESSED_DATA = new Set([
  "/data/search_preview.json",
  "/data/search_fallback.json",
  "/data/search_index.json",
]);

export function setNoStore(headers) {
  headers.set("Cache-Control", NO_STORE);
  headers.set("Pragma", "no-cache");
  headers.set("Expires", "0");
  headers.set("CDN-Cache-Control", "no-store");
  return headers;
}

/** Homepage only: a browser revalidates a cached copy before using it, while
 *  the edge may serve its minute-old copy without a round trip. */
export function setSharedHtmlCache(headers) {
  headers.set("Cache-Control", SHARED_HTML_CACHE);
  headers.set("Pragma", "no-cache");
  headers.set("Expires", "0");
  headers.set("CDN-Cache-Control", SHARED_HTML_CDN);
  return headers;
}

/** HTML revalidates on every visit, so a deploy is visible immediately while
 *  ETag/Last-Modified still avoid re-sending an unchanged page. */
export function setHtmlCache(headers) {
  headers.set("Cache-Control", HTML_CACHE);
  headers.set("Pragma", "no-cache");
  headers.set("Expires", "0");
  headers.set("CDN-Cache-Control", "no-cache");
  return headers;
}

export function isImmutableAsset(pathname) {
  return pathname.startsWith("/styles/")
    || pathname.startsWith("/scripts/")
    || pathname.startsWith("/fonts/")
    || pathname.startsWith("/assets/")
    || IMMUTABLE_ROOTS.has(pathname);
}

export function setAssetCache(headers) {
  headers.set("Cache-Control", ASSET_CACHE);
  headers.set("CDN-Cache-Control", ASSET_CACHE);
  headers.delete("Pragma");
  headers.delete("Expires");
  return headers;
}

export function setStaticCache(headers) {
  headers.set("Cache-Control", STATIC_CACHE);
  headers.set("CDN-Cache-Control", STATIC_CACHE);
  headers.delete("Pragma");
  headers.delete("Expires");
  return headers;
}


/** The one CSP both the Pages Function and its tests read. */
export function contentSecurityPolicy() {
  return "default-src 'self'; " +
    "script-src 'self' https://cdn.jsdelivr.net https://static.cloudflareinsights.com; " +
    "script-src-attr 'none'; " +
    "style-src 'self'; " +
    "style-src-attr 'unsafe-inline'; " +
    "style-src-elem 'self'" + INLINE_STYLE_SHA256S.map((hash) => ` '${hash}'`).join("") + "; " +
    "font-src 'self' data:; " +
    "img-src 'self' data: https:; " +
    "connect-src 'self' https://fcm.googleapis.com https://cloudflareinsights.com; " +
    "frame-ancestors 'none'; " +
    "base-uri 'self'; " +
    "form-action 'self' https://visa.vfsglobal.com; " +
    "object-src 'none'; " +
    "report-uri /api/csp-report;";
}

// Security headers
export function addSecurityHeaders(response) {
  const headers = new Headers(response.headers);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  // Mirrors the static layer's Permissions-Policy in _headers; the two must not
  // drift, or the same page would carry different policies depending on which
  // layer served it.
  headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
  // Inline executable scripts and <style> elements are extracted. Inline
  // style attributes remain for generated geometry, so only that attribute
  // source keeps unsafe-inline; script attributes are disabled entirely. The
  // content pages inline one identical stylesheet block and the homepage
  // inlines its own bundle; the build writes both hashes into
  // _csp-inline-style.js so exactly those blocks are allowed.
  headers.set("Content-Security-Policy", contentSecurityPolicy());
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export async function handleCspReport(request) {
  const length = Number(request.headers.get("content-length") || 0);
  if (length > 16 * 1024) return new Response(null, { status: 413 });
  let payload = null;
  try {
    payload = await request.json();
  } catch {
    payload = null;
  }
  const entry = (payload && (payload["csp-report"] || (Array.isArray(payload) ? payload[0] : payload))) || {};
  const documentPath = (() => {
    try { return new URL(String(entry["document-uri"] || "")).pathname.slice(0, 200); } catch { return ""; }
  })();
  const blockedSource = String(entry["blocked-uri"] || "").slice(0, 120);
  let blockedOrigin = blockedSource;
  try { blockedOrigin = new URL(blockedSource).origin; } catch { /* keep the short source */ }
  logEvent("warn", "csp_report", {
    path: documentPath,
    directive: String(entry["violated-directive"] || entry["effective-directive"] || "").slice(0, 80),
    blocked_origin: blockedOrigin,
  });
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}

export function mergeVary(headers) {  const existing = headers.get("Vary");
  const varies = new Set(existing ? existing.split(",").map((v) => v.trim()) : []);
  varies.add("Accept");
  varies.add("Accept-Encoding");
  headers.set("Vary", Array.from(varies).join(", "));
}

/** Success response shaped for either caller: the page's fetch, or a plain form submit. */
export function ack(request) {
  const wantsHtml = (request.headers.get("Accept") || "").includes("text/html");
  if (wantsHtml) return addSecurityHeaders(Response.redirect(new URL("/", request.url).href, 303));
  return addSecurityHeaders(new Response(JSON.stringify({ ok: true }), {
    headers: { "Content-Type": "application/json" }
  }));
}

/** Returns the name of the first invalid field, or null when the payload is acceptable. */
export const SPAM_PATTERN = /\b(viagra|casino|crypto|payday loan|seo services|backlinks?|porn)\b/i;
/** A cheap content check beside the honeypot and the per-IP budget. */
export function looksLikeSpam(fields) {
  const text = [fields.name, fields.message, fields.suggestion, fields.details]
    .filter(Boolean)
    .join(' ');
  const links = (text.match(/https?:\/\//gi) || []).length;
  if (links > 3) return true;
  return SPAM_PATTERN.test(text);
}

export function invalidField(formName, fields) {
  if (formName === "suggestions") {
    if (!fields.name || fields.name.length > 200) return "name";
    if (!fields.suggestion || fields.suggestion.length > 5000) return "suggestion";
    // Optional reply address. Present but malformed is rejected rather than
    // stored and forwarded, so the operator never replies to a broken address.
    if (fields.email && (fields.email.length > 200 || !EMAIL_PATTERN.test(fields.email))) return "email";
  }
  if (formName === "corrections") {
    if (!fields.name || fields.name.length > 200) return "name";
    if (!CORRECTION_OFFICES.has(fields.office)) return "office";
    if (!isISODate(fields.report_date)) return "report_date";
    const today = new Date().toISOString().slice(0, 10);
    if (fields.report_date < "2020-01-01" || fields.report_date > today) return "report_date";
    if (String(fields.source_url || "").length > 1000 || !isHttpUrl(fields.source_url)) return "source_url";
    if (!CORRECTION_ISSUES.has(fields.issue)) return "issue";
    if (fields.application_number && !/^\d{8}$/.test(fields.application_number)) return "application_number";
    if (!fields.details || fields.details.length > 5000) return "details";
  }
  if (formName === "feedback") {
    if (!fields.name || fields.name.length > 200) return "name";
    if (!FEEDBACK_TOPICS.has(fields.topic)) return "topic";
    if (!fields.message || fields.message.length > 5000) return "message";
    if (fields.email && (fields.email.length > 200 || !EMAIL_PATTERN.test(fields.email))) return "email";
  }
  return null;
}

export function isISODate(value) {
  const raw = String(value || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return false;
  const date = new Date(raw + "T00:00:00Z");
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === raw;
}

export function isHttpUrl(value) {
  try {
    const url = new URL(String(value || ""));
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

export function rateLimited(retryAfter) {
  const headers = new Headers({ "Content-Type": "application/json", "Retry-After": String(retryAfter) });
  setNoStore(headers);
  return addSecurityHeaders(new Response(
    JSON.stringify({ error: "Too many submissions. Please try again later." }),
    { status: 429, headers }
  ));
}

/** D1 reports the inserted row id on the statement's meta; SQLite-mock paths do not. */
export function submissionId(result) {
  const id = result && result.meta && result.meta.last_row_id;
  return Number.isInteger(id) && id > 0 ? id : null;
}

export const json = (body, status = 200) => {
  const headers = new Headers({ "Content-Type": "application/json" });
  setNoStore(headers);
  return addSecurityHeaders(new Response(JSON.stringify(body), { status, headers }));
};

/** Serve the timeline rows the sync job reads. No credential: the same rows are
 *  committed to a public data file, so this exposes nothing the pipeline does
 *  not already publish. */
/** Fetch a negotiated HTML document, falling back to its .html file if the
 *  assets layer does not resolve the clean URL itself. */
export async function fetchDocument(env, request, document) {
  let response = await env.ASSETS.fetch(request);
  if ((response.status === 404 || (response.status >= 300 && response.status < 400)) && document.file) {
    const url = new URL(request.url);
    url.pathname = document.file;
    response = await env.ASSETS.fetch(new Request(url, request));
  }
  const headers = new Headers(response.headers);
  if (document.alternate) {
    headers.set("Link", `<${document.alternate}>; rel="alternate"; type="text/markdown"`);
  }
  // The homepage is the deployment entry point: it must be fetched new so the
  // next build's versioned assets and service-worker registration are visible
  // immediately. Other HTML revalidates; versioned CSS/JS is cached by the
  // asset rules.
  if (document.sharedCache) setSharedHtmlCache(headers);
  else if (document.noStore) setNoStore(headers);
  else setHtmlCache(headers);
  mergeVary(headers);
  return addSecurityHeaders(new Response(request.method === "HEAD" ? null : response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  }));
}

export async function notFoundPage(env, request) {
  let response = null;
  // Cloudflare Pages reserves /404.html and /404: requesting either one makes
  // the assets layer redirect to /404 with an empty body. The build writes the
  // same page to an internal clean URL that is served normally, so fetch that
  // first and keep the inline page as a last-resort fallback. Using the clean
  // URL avoids Pages' .html -> extensionless redirect as well.
  try {
    response = await env.ASSETS.fetch(new Request(new URL("/404-internal", request.url), request));
  } catch {
    // Fall through to the inline page below if the assets binding is unavailable.
  }

  if (!response || !response.ok || response.headers.has("Location")) {
    response = new Response(
      "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><meta name=\"robots\" content=\"noindex\"><title>Page not found | Irish Visa Decision Tracker</title><link rel=\"stylesheet\" href=\"/pages.css\"></head><body><main class=\"notfound\" id=\"main-content\"><p class=\"notfound-code\">404 &bull; Nothing at this address</p><h1>Page not found</h1><p>This page has moved, or the link was mistyped. The tracker itself is still at the home page, and the published pages are listed in the sitemap.</p><div class=\"notfound-links\"><a href=\"/\">Back to the tracker</a><a href=\"/sitemap.xml\">Sitemap</a><a href=\"/llms.txt\">Agent guide</a><a href=\"/about\">About</a></div></main></body></html>",
      { headers: { "Content-Type": "text/html; charset=utf-8" } }
    );
  }

  const headers = new Headers(response.headers);
  headers.delete("Location");
  headers.set("Content-Type", "text/html; charset=utf-8");
  setNoStore(headers);
  headers.set("X-Robots-Tag", "noindex");
  mergeVary(headers);
  return addSecurityHeaders(new Response(request.method === "HEAD" ? null : response.body, {
    status: 404,
    statusText: "Not Found",
    headers,
  }));
}

export async function notFoundResponse(request, env, pathname) {
  const choice = negotiate(request.headers.get("Accept"));
  const requestOrigin = String(env.APP_BASE_URL || new URL(request.url).origin).replace(/\/+$/, "");
  if (choice === "markdown") {
    return markdownResponse(notFoundMarkdown(pathname), 404, request.method, requestOrigin);
  }
  if (choice === "not-acceptable") {
    return markdownResponse(NOT_ACCEPTABLE_MARKDOWN, 406, request.method, requestOrigin);
  }
  return notFoundPage(env, request);
}

export async function agentDocumentResponse(request, env, document, origin = "") {
  const choice = negotiate(request.headers.get("Accept"));
  if (choice === "not-acceptable") {
    return markdownResponse(NOT_ACCEPTABLE_MARKDOWN, 406, request.method, origin);
  }
  if (choice === "markdown") {
    return markdownResponse(document.markdown, 200, request.method, origin);
  }
  return fetchDocument(env, request, {
    file: document.file,
    alternate: document.alternate,
    noStore: document.noStore,
    sharedCache: document.sharedCache,
  });
}

// Main request handler
