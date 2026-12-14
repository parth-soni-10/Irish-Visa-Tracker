/**
 * Irish Visa Tracker - the routing half of this site's Pages Function.
 *
 * Pages compiles this directory (see `functions/[[path]].js`, the catch-all
 * route) and it imports this file, so the site's whole server side is here. The
 * `_` prefix keeps it out of the routing table: the only route is the catch-all
 * route beside it, which is also why nothing here has to think about a path pattern.
 *
 * This replaces Netlify Forms. The page's forms (`suggestions`, `corrections`,
 * `feedback`) already POST urlencoded bodies to their own path with a
 * `form-name` field - Netlify used to intercept those posts and record them.
 * The same bodies arrive here.
 *
 * Behaviour, at parity with what the page's script expects:
 *   * The page's own AJAX submit only checks `res.ok`, then shows its success
 *     card - it gets a 200 JSON ack.
 *   * A no-JavaScript submit gets a 303 back to the tracker instead.
 *   * A filled `bot-field` honeypot is answered exactly like a stored
 *     submission but records nothing.
 *   * Submissions land in the `submissions` table, keyed by form name.
 */

import { handleHealthCheck } from "./health.js";
import { handleWaitTimes, WAIT_TIMES_COMPARE_PATH, WAIT_TIMES_PATH, WAIT_TIMES_JSON_PATH } from "./_wait-times.js";
import { getRequestId, logEvent, logRequest, withRequestId } from "./monitoring.js";
import { ensureSchema } from "./db-schema.js";
export { ensureSchema };
import { checkRateLimit, getClientIp } from "./rate-limit.js";
import { NOTIFIABLE_FORMS, notifyFeedback } from "./feedback-notify.js";
import { getDb } from "./db-guard.js";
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
} from "./_agent-docs.js";

const FORM_NAMES = new Set(["suggestions", "corrections", "feedback"]);
// A visitor correcting a typo submits twice, not thirty times. The budget is
// per form and per client IP, counted in the durable rate-limit table.
const FORM_SUBMISSIONS_PER_HOUR = 3;
const CORRECTION_OFFICES = new Set(["new-delhi", "beijing", "dublin", "abu-dhabi", "abuja", "ankara"]);
const CORRECTION_ISSUES = new Set(["wrong_decision", "missing_row", "wrong_date", "wrong_office", "other"]);
const FEEDBACK_TOPICS = new Set(["suggestion", "complaint"]);
// One reply-address rule for every form that accepts an optional email.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
// Read-only feed for the nightly community sync. Deliberately narrow: only the
// three timeline form names are ever returned, never `suggestions`, which holds
// a visitor's name and free text.
const TELEGRAM_PATHS = new Set(["/api/telegram/start", "/api/telegram/webhook"]);
const TELEGRAM_LINK_STATUS_PATH = "/api/telegram/link/status";
  const PREDICT_PATH = "/api/predict";
const PREDICT_FEEDBACK_PATH = "/api/predict/feedback";
const TELEGRAM_BROADCAST_PATH = "/api/telegram/broadcast";
const CALENDAR_PATH = "/api/calendar/next-update.ics";
const OFFICES_CALENDAR_PATH = "/api/calendar/offices.ics";
const LIST_DATES_PATH = "/visa-list-dates.ics";
const OFFICIAL_FEED_PATHS = new Set(["/feed.xml", "/official-file-feed.json"]);
// The newest decision list per office, newest first. Kept at /feed so it cannot
// be mistaken for the official-file feed at /feed.xml.
const NEW_LISTS_FEED_PATHS = new Set(["/feed", "/feed/"]);
const CHECKLIST_PATH = "/api/checklist";
const VFS_APPOINTMENTS_PATH = "/api/vfs/appointments";
const SEARCH_PATH = "/api/search";
const ASK_PATH = "/api/ask";
const ALERTS_PATH = "/api/alerts/run";

const CONFIG_PATH = "/api/config";
const EVENTS_PATH = "/api/events";
const CLIENT_ERRORS_PATH = "/api/client-errors";
const CSP_REPORT_PATH = "/api/csp-report";
const REPORT_PATHS = new Set([
  "/api/reports/monthly", "/api/reports/changes", "/api/reports/corrections", "/api/digest/preview",
  "/api/digest/send"
]);

const MAX_BODY = 16 * 1024;
const NOT_FOUND_PATHS = new Set(["/404", "/404/", "/404.html"]);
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
const REPO_RAW = "https://raw.githubusercontent.com/parth-soni/irish-visa-tracker/main";

// A deployment must be visible on the next request. Never let a browser, a
// CDN, or a stale service worker reuse a response from an earlier build.
const NO_STORE = "no-store, no-cache, must-revalidate, max-age=0";
const HTML_CACHE = "no-cache, must-revalidate, max-age=0";
// The homepage is the one page with enough traffic to benefit from an edge
// copy. The browser still revalidates, so a deploy is visible on the next
// navigation; only the CDN may reuse the HTML for a minute.
const SHARED_HTML_CACHE = "no-cache, must-revalidate, max-age=0";
const SHARED_HTML_CDN = "public, s-maxage=60, stale-while-revalidate=300";
const ASSET_CACHE = "public, max-age=31536000, immutable";
const STATIC_CACHE = "public, max-age=3600, must-revalidate";
const IMMUTABLE_ROOTS = new Set([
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
const NO_STORE_ASSETS = new Set(["/sw.js", "/scripts/index-sw.js"]);
// The build writes brotli and gzip siblings for the three large search files.
// Serving the precompressed bytes skips per-request compression and keeps the
// transfer small; the plain file remains the fallback.
const PRECOMPRESSED_DATA = new Set([
  "/data/search_preview.json",
  "/data/search_fallback.json",
  "/data/search_index.json",
]);

function setNoStore(headers) {
  headers.set("Cache-Control", NO_STORE);
  headers.set("Pragma", "no-cache");
  headers.set("Expires", "0");
  headers.set("CDN-Cache-Control", "no-store");
  return headers;
}

/** Homepage only: a browser revalidates a cached copy before using it, while
 *  the edge may serve its minute-old copy without a round trip. */
function setSharedHtmlCache(headers) {
  headers.set("Cache-Control", SHARED_HTML_CACHE);
  headers.set("Pragma", "no-cache");
  headers.set("Expires", "0");
  headers.set("CDN-Cache-Control", SHARED_HTML_CDN);
  return headers;
}

/** HTML revalidates on every visit, so a deploy is visible immediately while
 *  ETag/Last-Modified still avoid re-sending an unchanged page. */
function setHtmlCache(headers) {
  headers.set("Cache-Control", HTML_CACHE);
  headers.set("Pragma", "no-cache");
  headers.set("Expires", "0");
  headers.set("CDN-Cache-Control", "no-cache");
  return headers;
}

function isImmutableAsset(pathname) {
  return pathname.startsWith("/styles/")
    || pathname.startsWith("/scripts/")
    || pathname.startsWith("/fonts/")
    || pathname.startsWith("/assets/")
    || IMMUTABLE_ROOTS.has(pathname);
}

function setAssetCache(headers) {
  headers.set("Cache-Control", ASSET_CACHE);
  headers.set("CDN-Cache-Control", ASSET_CACHE);
  headers.delete("Pragma");
  headers.delete("Expires");
  return headers;
}

function setStaticCache(headers) {
  headers.set("Cache-Control", STATIC_CACHE);
  headers.set("CDN-Cache-Control", STATIC_CACHE);
  headers.delete("Pragma");
  headers.delete("Expires");
  return headers;
}

import { INLINE_STYLE_SHA256S } from './_csp-inline-style.js';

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
function addSecurityHeaders(response) {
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

function mergeVary(headers) {  const existing = headers.get("Vary");
  const varies = new Set(existing ? existing.split(",").map((v) => v.trim()) : []);
  varies.add("Accept");
  varies.add("Accept-Encoding");
  headers.set("Vary", Array.from(varies).join(", "));
}

/** Success response shaped for either caller: the page's fetch, or a plain form submit. */
function ack(request) {
  const wantsHtml = (request.headers.get("Accept") || "").includes("text/html");
  if (wantsHtml) return addSecurityHeaders(Response.redirect(new URL("/", request.url).href, 303));
  return addSecurityHeaders(new Response(JSON.stringify({ ok: true }), {
    headers: { "Content-Type": "application/json" }
  }));
}

/** Returns the name of the first invalid field, or null when the payload is acceptable. */
const SPAM_PATTERN = /\b(viagra|casino|crypto|payday loan|seo services|backlinks?|porn)\b/i;
/** A cheap content check beside the honeypot and the per-IP budget. */
function looksLikeSpam(fields) {
  const text = [fields.name, fields.message, fields.suggestion, fields.details]
    .filter(Boolean)
    .join(' ');
  const links = (text.match(/https?:\/\//gi) || []).length;
  if (links > 3) return true;
  return SPAM_PATTERN.test(text);
}

function invalidField(formName, fields) {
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

function isISODate(value) {
  const raw = String(value || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return false;
  const date = new Date(raw + "T00:00:00Z");
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === raw;
}

function isHttpUrl(value) {
  try {
    const url = new URL(String(value || ""));
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function rateLimited(retryAfter) {
  const headers = new Headers({ "Content-Type": "application/json", "Retry-After": String(retryAfter) });
  setNoStore(headers);
  return addSecurityHeaders(new Response(
    JSON.stringify({ error: "Too many submissions. Please try again later." }),
    { status: 429, headers }
  ));
}

/** D1 reports the inserted row id on the statement's meta; SQLite-mock paths do not. */
function submissionId(result) {
  const id = result && result.meta && result.meta.last_row_id;
  return Number.isInteger(id) && id > 0 ? id : null;
}

const json = (body, status = 200) => {
  const headers = new Headers({ "Content-Type": "application/json" });
  setNoStore(headers);
  return addSecurityHeaders(new Response(JSON.stringify(body), { status, headers }));
};

/** Serve the timeline rows the sync job reads. No credential: the same rows are
 *  committed to a public data file, so this exposes nothing the pipeline does
 *  not already publish. */
/** Fetch a negotiated HTML document, falling back to its .html file if the
 *  assets layer does not resolve the clean URL itself. */
async function fetchDocument(env, request, document) {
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

async function notFoundPage(env, request) {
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

async function notFoundResponse(request, env, pathname) {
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

async function agentDocumentResponse(request, env, document, origin = "") {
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
async function handleRequest(request, env, ctx) {
  const requestUrl = new URL(request.url);
  const { pathname } = requestUrl;

  // After the custom-domain cutover, point the old pages.dev hostname at the
  // branded origin with a permanent redirect. Only GET/HEAD are redirected:
  // POST bodies must not be replayed across origins. Set
  // PAGES_DEV_REDIRECT_ORIGIN=https://your-domain.example in Pages variables.
  if ((request.method === "GET" || request.method === "HEAD")
      && requestUrl.hostname === "irishvisaupdatetracker.pages.dev") {
    let redirectOrigin = "";
    try {
      const configured = new URL(String(env.PAGES_DEV_REDIRECT_ORIGIN || ""));
      if (configured.protocol === "https:") redirectOrigin = configured.origin;
    } catch {
      // Leave pages.dev serving normally when the variable is absent/invalid.
    }
    if (redirectOrigin) {
      return addSecurityHeaders(new Response(null, {
        status: 301,
        headers: { Location: `${redirectOrigin}${requestUrl.pathname}${requestUrl.search}` },
      }));
    }
  }

  if ((request.method === "GET" || request.method === "HEAD") && LEGACY_REDIRECTS.has(pathname)) {
    const target = new URL(LEGACY_REDIRECTS.get(pathname), request.url);
    return addSecurityHeaders(new Response(null, {
      status: 301,
      headers: { Location: target.href },
    }));
  }

  // One case-check page. The answer is written into the served HTML, so the
  // box returns a real page when JavaScript is off.
  if ((request.method === "GET" || request.method === "HEAD") && pathname === "/check") {
    const { checkPageResponse } = await import("./_check-page.js");
    return addSecurityHeaders(await checkPageResponse(request, env));
  }

  // How often the site's wait estimate covered a reported wait. The table is
  // written into the served HTML, so it works with JavaScript off.
  if ((request.method === "GET" || request.method === "HEAD") && pathname === "/accuracy") {
    const { accuracyPageResponse } = await import("./_accuracy-page.js");
    return addSecurityHeaders(await accuracyPageResponse(request, env));
  }

  // Health check endpoint (no rate limiting)
  if (pathname === '/api/health' || pathname === '/health') {
    return handleHealthCheck(env, request);
  }

  // Anonymous community wait-time reports. D1-backed and rate-limited inside
  // the handler; no personal data is accepted or stored.
  if (pathname === WAIT_TIMES_PATH || pathname === WAIT_TIMES_JSON_PATH || pathname === WAIT_TIMES_COMPARE_PATH) {
    return handleWaitTimes(request, env);
  }

  // Public browser configuration. Only publishable values belong here; every
  // secret stays server-side.
  if (pathname === CONFIG_PATH && (request.method === 'GET' || request.method === 'HEAD')) {
    const channel = String(env.TELEGRAM_CHANNEL_URL || '').trim();
    // A configured handle wins; otherwise resolve it once per isolate through
    // getMe, so the office deep links work without a second deployment secret.
    const configuredBot = String(env.TELEGRAM_BOT_USERNAME || '').replace(/^@/, '').trim();
    const botUsername = /^[A-Za-z0-9_]{3,64}$/.test(configuredBot)
      ? configuredBot
      : await (await import('./telegram.js')).telegramBotUsername(env);
    return json({
      brand_name: env.BRAND_NAME || 'Irish Visa Decision Tracker',
      brand_color: env.BRAND_COLOR || '#047857',
      support_email: env.SUPPORT_EMAIL || '',
      telegram_channel_url: /^https:\/\/t\.me\/[A-Za-z0-9_]{3,64}\/?$/.test(channel) ? channel : '',
      telegram_bot_username: botUsername,
      official_feed_url: '/feed.xml',
      official_feed_json_url: '/official-file-feed.json',
      offices_calendar_url: '/api/calendar/offices.ics'
    });
  }

  // Public official-file feeds. These are intentionally outside /api/ so feed
  // readers and aggregators can use them without an API key or CORS dance.
  if (OFFICIAL_FEED_PATHS.has(pathname)) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method not allowed', { status: 405 });
    }
    const { officialFeedResponse } = await import('./official-feed.js');
    return officialFeedResponse(env, request);
  }

  if (NEW_LISTS_FEED_PATHS.has(pathname)) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method not allowed', { status: 405 });
    }
    const { newListsFeedResponse } = await import('./new-lists-feed.js');
    return newListsFeedResponse(env, request);
  }

  if (pathname === CALENDAR_PATH) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method not allowed', { status: 405 });
    }
    const { calendarResponse } = await import('./calendar.js');
    return calendarResponse(new Date(), request.method === 'HEAD');
  }

  if (pathname === OFFICES_CALENDAR_PATH) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method not allowed', { status: 405 });
    }
    const { officesCalendarResponse } = await import('./calendar.js');
    return officesCalendarResponse(env, request);
  }

  if (pathname === LIST_DATES_PATH) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method not allowed', { status: 405 });
    }
    const { listDatesCalendarResponse } = await import('./_visa-list-dates.js');
    return listDatesCalendarResponse(env, request);
  }

  // Rate limiting for API endpoints. D1 is the shared counter, so one client
  // cannot get a fresh budget by landing on another edge isolate.
  if (pathname.startsWith('/api/')) {
    const decision = await checkRateLimit(env, {
      bucket: 'api',
      subject: getClientIp(request),
      limit: Math.max(1, Number(env.API_RATE_LIMIT_MAX) || 300),
      windowSeconds: 60
    });
    if (!decision.allowed) {
      return new Response(JSON.stringify({ error: 'Rate limit exceeded' }), {
        status: 429,
        headers: {
          'Content-Type': 'application/json',
          'Retry-After': String(decision.retryAfter || 60)
        }
      });
    }
  }

  // Conversion funnel. Public, anonymous and deliberately narrow; the global
  // API limiter above already throttles it.
  if (pathname === EVENTS_PATH && request.method === 'POST') {
    const { handleEvents } = await import('./events.js');
    return handleEvents(request, env);
  }

  // Browser failure beacon. Fixed vocabulary only; see client-errors.js.
  if (pathname === CLIENT_ERRORS_PATH) {
    const { handleClientError } = await import('./client-errors.js');
    return handleClientError(request, env);
  }

  // CSP violation reports. Content is sanitized to a path and an origin; the
  // report body is never stored or echoed.
  if (pathname === CSP_REPORT_PATH) {
    if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
    return handleCspReport(request);
  }

  // Scheduled decision-alert runner. This is deliberately separate from the
  // public subscription endpoints: it requires X-Cron-Secret and is safe to
  // re-run because each subscription records the decision date it last sent.
  if (pathname === ALERTS_PATH) {
    if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
    const { handleAlertsRun } = await import('./alerts-run.js');
    return handleAlertsRun(request, env);
  }

  // Prediction route (published baseline + model card)
  if (pathname === PREDICT_PATH) {
    const { onRequest } = await import("./api/predict.js");
    const handler = onRequest[request.method] || onRequest.POST;
    return handler({ request, env });
  }

  if (pathname === PREDICT_FEEDBACK_PATH) {
    const { onRequest } = await import("./api/predict-feedback.js");
    const handler = onRequest[request.method];
    if (!handler) return new Response("Method not allowed", { status: 405 });
    return handler({ request, env });
  }

  if (pathname === TELEGRAM_BROADCAST_PATH) {
    const { handleTelegramBroadcast } = await import("./telegram-broadcast.js");
    return handleTelegramBroadcast(request, env);
  }

  // Document Checklist Generator
  if (pathname === CHECKLIST_PATH) {
    const { onRequest } = await import("./api/checklist.js");
    const handler = onRequest[request.method] || onRequest.POST;
    return handler({ request, env });
  }

  // VFS Appointments
  if (pathname === VFS_APPOINTMENTS_PATH) {
    const { handleVFSAppointments } = await import("./vfs-appointments.js");
    return handleVFSAppointments(request, env);
  }

  // Advanced Search
  if (pathname === SEARCH_PATH) {
    const { onRequest } = await import("./api/search.js");
    const handler = onRequest[request.method] || onRequest.POST;
    return handler({ request, env });
  }

  // Natural-language search with citations
  if (pathname === ASK_PATH) {
    const { onRequest } = await import("./api/ask.js");
    const handler = onRequest[request.method] || onRequest.POST;
    return handler({ request, env });
  }

  // Telegram decision alerts (anonymous subscriptions linked through the bot)
  if (pathname === TELEGRAM_LINK_STATUS_PATH) {
    const { handleTelegramLinkStatus } = await import("./telegram.js");
    return handleTelegramLinkStatus(request, env);
  }
  if (TELEGRAM_PATHS.has(pathname)) {
    const { handleTelegramStart, handleTelegramWebhook } = await import("./telegram.js");
    if (pathname === "/api/telegram/start" && request.method === "POST") {
      return handleTelegramStart(request, env);
    }
    if (pathname === "/api/telegram/webhook" && request.method === "POST") {
      return handleTelegramWebhook(request, env);
    }
    return new Response("Method not allowed", { status: 405 });
  }

  if (REPORT_PATHS.has(pathname)) {
    const { handleReports } = await import("./reports.js");
    return handleReports(request, env);
  }



  // There is deliberately no /api/scraper/trigger route. An earlier version
  // authenticated the request and returned success without starting a scrape,
  // which made a cron caller believe work had happened. Real ingestion is
  // dispatched by GitHub Actions (scrape.yml) only.

  // API routes are handled explicitly above. Only the legacy HTML form posts
  // should reach the generic form handler below.
  if (request.method === "POST" && !pathname.startsWith("/api/")) {
    const contentType = request.headers.get("Content-Type") || "";
    if (!contentType.includes("application/x-www-form-urlencoded")) {
      return json({ error: "Unsupported content type" }, 415);
    }
    if (Number(request.headers.get("Content-Length") || 0) > MAX_BODY) {
      return json({ error: "Payload too large" }, 413);
    }

    let form;
    try {
      form = await request.formData();
    } catch {
      return json({ error: "Malformed body" }, 400);
    }

    const formName = String(form.get("form-name") || "");
    if (!FORM_NAMES.has(formName)) {
      // Netlify answered 404 for posts that matched no registered form.
      return new Response("Not found", { status: 404 });
    }

    // Spam: same answer as a stored submission, nothing recorded.
    if (String(form.get("bot-field") || "").trim() !== "") return ack(request);

    const fields = {};
    for (const [key, value] of form.entries()) {
      if (key === "bot-field") continue;
      fields[key] = String(value).slice(0, 4000);
    }

    const invalid = invalidField(formName, fields);
    if (invalid) return json({ error: `Invalid ${invalid}` }, 400);

    // Content spam gets the same quiet ack as the honeypot and records nothing.
    if (looksLikeSpam(fields)) return ack(request);

    // Only the two forms a person writes by hand are rate limited. Timeline
    // rows are structured, public by design and synced nightly, so a budget
    // there would only punish someone correcting their own dates.
    const notifiable = NOTIFIABLE_FORMS.has(formName);
    if (notifiable) {
      const gate = await checkRateLimit(env, {
        bucket: "form",
        subject: `${formName}:${getClientIp(request)}`,
        limit: FORM_SUBMISSIONS_PER_HOUR,
        windowSeconds: 3600
      });
      if (!gate.allowed) return rateLimited(gate.retryAfter);
    }

    let stored = null;

    try {
      const db = getDb(env);
      await ensureSchema(db);
      stored = await db.prepare("INSERT INTO submissions (form, fields) VALUES (?, ?)")
        .bind(formName, JSON.stringify(fields))
        .run();
    } catch (error) {
      console.error("submission store failed:", error);
      return json({ error: "Could not store submission" }, 500);
    }

    // The row is the record; the DM is a pointer to it. Delivery problems are
    // swallowed here so a stored submission never becomes an error page.
    if (notifiable) {
      const task = notifyFeedback(env, {
        formName,
        fields,
        rowId: submissionId(stored)
      }).catch((error) => console.error("feedback notification failed:", error));
      if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(task);
      else await task;
    }

    return ack(request);
  }



  // Agent-facing representations: explicit Markdown, negotiated documents,
  // and the status-carrying 404 page.
  if (request.method === "GET" || request.method === "HEAD") {
    const requestOrigin = String(env.APP_BASE_URL || new URL(request.url).origin).replace(/\/+$/, "");
    const officeSlug = OFFICE_MARKDOWN_PATHS.get(pathname);
    if (officeSlug) {
      const choice = negotiate(request.headers.get("Accept"));
      if (pathname.endsWith(".md") || choice === "markdown") {
        // Office Markdown is built from the current manifest so its counts and
        // report date match the HTML page, not a constant frozen at authoring.
        const body = await liveOfficeMarkdown(env, officeSlug, request, requestOrigin);
        return markdownResponse(body, 200, request.method, requestOrigin);
      }
      if (choice === "not-acceptable") {
        return markdownResponse(NOT_ACCEPTABLE_MARKDOWN, 406, request.method, requestOrigin);
      }
    }
    if (STATUS_MARKDOWN_PATHS.has(pathname)) {
      const choice = negotiate(request.headers.get("Accept"));
      if (pathname.endsWith(".md") || choice === "markdown") {
        const body = await liveStatusMarkdown(env, request, requestOrigin);
        return markdownResponse(body, 200, request.method, requestOrigin);
      }
      if (choice === "not-acceptable") {
        return markdownResponse(NOT_ACCEPTABLE_MARKDOWN, 406, request.method, requestOrigin);
      }
    }
    const alias = MARKDOWN_ALIASES.get(pathname);
    if (alias) return markdownResponse(alias, 200, request.method, requestOrigin);

    if (NOT_FOUND_PATHS.has(pathname)) {
      return notFoundResponse(request, env, pathname);
    }

    const agentDocument = DOCUMENTS.get(pathname);
    if (agentDocument) {
      return agentDocumentResponse(request, env, agentDocument, requestOrigin);
    }
  }

  // Static assets and SPA fallback
  const documents = [
    { path: "/", file: "index.html", sharedCache: true },
    { path: "/about", file: "about.html" },
    { path: "/help", file: "help.html" },
    { path: "/vfs-tracking", file: "vfs-tracking.html" },
    { path: "/contact", file: "contact.html" },
    { path: "/corrections", file: "corrections.html" },
    { path: "/privacy", file: "privacy.html" },
    { path: "/terms", file: "terms.html" },
    { path: "/daily-summaries", file: "daily-summaries.html" },
    { path: "/irish-visa-decisions-today", file: "irish-visa-decisions-today.html" },
    { path: "/new-delhi-visa-decisions", file: "new-delhi-visa-decisions.html" },
    { path: "/beijing-visa-decisions", file: "beijing-visa-decisions.html" },
    { path: "/abu-dhabi-visa-decisions", file: "abu-dhabi-visa-decisions.html" },
    { path: "/abuja-visa-decisions", file: "abuja-visa-decisions.html" },
    { path: "/ankara-visa-decisions", file: "ankara-visa-decisions.html" },
    { path: "/dublin-visa-decisions", file: "dublin-visa-decisions.html" },
    { path: "/stamp-1g-processing-dates", file: "stamp-1g-processing-dates.html" },
    { path: "/employment-permit-processing-dates", file: "employment-permit-processing-dates.html" },
    { path: "/visa-processing-times", file: "visa-processing-times.html" },
    { path: "/monthly-report", file: "monthly-report.html" },
    // /status is static HTML that changes only with a deploy, but it is the
    // largest remaining mobile LCP outlier (p95 5,460 ms over 11 sessions,
    // TTFB ~4.95 s). Give the edge the same 60 s shared copy as the homepage;
    // the browser still revalidates and Vary: Accept keeps Markdown separate.
    { path: "/status", file: "status.html", sharedCache: true },
    { path: "/data", file: "data.html" },
    { path: "/when-are-visa-decisions-published", file: "when-are-visa-decisions-published.html" },
    { path: "/embed", file: "embed.html" },
    { path: "/reports", file: "reports.html" },
    { path: "/check", file: "check.html" },
    { path: "/decisions", file: "decisions.html" },
    { path: "/search-coverage", file: "search-coverage.html" },
  ];

  // Quality-gated date archives live in decisions/<YYYY-MM-DD>.html.
  const decisionDateMatch = pathname.match(/^\/decisions\/(\d{4}-\d{2}-\d{2})$/);
  if (decisionDateMatch) {
    return fetchDocument(env, request, { file: `decisions/${decisionDateMatch[1]}.html` });
  }

  // Report permalinks live in reports/<office>/<date>.html and office report
  // indexes in reports/<office>.html. A generic asset fetch cannot be relied on
  // to resolve both clean-URL shapes, so try the exact HTML file too.
  const reportMatch = pathname.match(/^\/reports\/([a-z0-9-]+)(?:\/(\d{4}-\d{2}-\d{2}))?$/);
  if (reportMatch) {
    const file = `reports/${reportMatch[1]}${reportMatch[2] ? `/${reportMatch[2]}` : ''}.html`;
    return fetchDocument(env, request, { file });
  }

  // Monthly archive pages live in monthly-report/<YYYY-MM>.html and are
  // self-canonical. The latest report keeps the interactive /monthly-report
  // shell.
  const monthlyMatch = pathname.match(/^\/monthly-report\/(\d{4}-\d{2})$/);
  if (monthlyMatch) {
    return fetchDocument(env, request, { file: `monthly-report/${monthlyMatch[1]}.html` });
  }

  // Serve data files (embassy JSON files) - with cache headers
  if (pathname.startsWith("/data/")) {
    const url = new URL(request.url);
    // Prefer the build-time brotli/gzip sibling for the large search payloads.
    // The sidecar is a real asset; if it is missing (an older deploy or a local
    // run) fall through to the plain JSON.
    let assetPath = pathname;
    let encoding = "";
    if (PRECOMPRESSED_DATA.has(pathname)) {
      const accept = request.headers.get("Accept-Encoding") || "";
      if (/\bbr\b/.test(accept)) {
        assetPath = pathname + ".br";
        encoding = "br";
      } else if (/\bgzip\b/.test(accept)) {
        assetPath = pathname + ".gz";
        encoding = "gzip";
      }
    }
    url.pathname = assetPath;
    let response = await env.ASSETS.fetch(new Request(url, request));
    if (!response.ok && encoding) {
      // The sidecar was not deployed; serve the uncompressed original.
      encoding = "";
      url.pathname = pathname;
      response = await env.ASSETS.fetch(new Request(url, request));
    }
    if (response.ok) {
      const headers = new Headers(response.headers);
      // Data is mostly JSON, but generated study CSVs and chart SVGs also live
      // under /data/ and must keep the content type the assets layer assigned.
      if (pathname.endsWith(".json")) headers.set("Content-Type", "application/json; charset=utf-8");
      if (encoding) headers.set("Content-Encoding", encoding);
      // Data changes with a deploy or scrape; always read the current files.
      setNoStore(headers);
      mergeVary(headers);
      return addSecurityHeaders(new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      }));
    }
  }

  const document = documents.find((d) => d.path === pathname);
  if (document) {
    return fetchDocument(env, request, document);
  }

  // Static files other than the clean-URL documents above (CSS, JS, icons,
  // fonts, images and manifests) also live in the assets binding. Without
  // this fallback the catch-all function returns 404 for them.
  const assetResponse = await env.ASSETS.fetch(request);
  if (assetResponse.status !== 404) {
    const headers = new Headers(assetResponse.headers);
    if (pathname === "/index.html") setSharedHtmlCache(headers);
    else if (NO_STORE_ASSETS.has(pathname)) setNoStore(headers);
    else if (isImmutableAsset(pathname)) setAssetCache(headers);
    // A .html to clean-URL redirect is not an immutable asset: it carries the
    // page's robots policy and can change on the next deploy, so an hour of
    // cache would keep serving a stale redirect after the policy changed.
    else if (assetResponse.status >= 300 && assetResponse.status < 400) setHtmlCache(headers);
    else setStaticCache(headers);
    mergeVary(headers);
    return addSecurityHeaders(new Response(request.method === "HEAD" ? null : assetResponse.body, {
      status: assetResponse.status,
      statusText: assetResponse.statusText,
      headers,
    }));
  }

  return notFoundResponse(request, env, pathname);
}


export default {
  async fetch(request, env, ctx) {
    const startedAt = Date.now();
    const requestId = getRequestId(request);
    try {
      const response = await handleRequest(request, env, ctx);
      logRequest({ request, response, requestId, startedAt });
      return withRequestId(response, requestId, request);
    } catch (error) {
      logRequest({ request, requestId, startedAt, error });
      return new Response(JSON.stringify({ error: 'Internal server error' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json', 'X-Request-Id': requestId }
      });
    }
  },

  // Scheduled handler for cron triggers (multi-embassy scraping)
  async scheduled(controller, env, ctx) {
    const { cron } = controller;
    const startedAt = Date.now();
    logEvent('info', 'scheduled_start', { cron });

    // Map cron patterns to embassies
    const cronToEmbassy = {
      "30 5 * * *": "new-delhi",      // Daily at 11:00 IST (05:30 UTC)
      "0 6 * * 1": "beijing",         // Weekly Monday 06:00 UTC
      "0 6 * * 2": "dublin",          // Weekly Tuesday 06:00 UTC
      "0 6 * * 5": "abu-dhabi",       // Weekly Friday 06:00 UTC
      "0 6 * * 0": ["abuja", "ankara"], // Weekly Sunday 06:00 UTC
    };

    const embassies = cronToEmbassy[cron] || [];
    const embassyList = Array.isArray(embassies) ? embassies : [embassies];

    // Load embassy config
    const configResp = await fetch(`${REPO_RAW}/embassy-config.json`);
    if (!configResp.ok) {
      logEvent('error', 'scheduled_config_error', { cron, status: configResp.status });
      return;
    }
    const embassyConfig = await configResp.json();

    const scrapeEmbassy = async (embassy) => {
      try {
        let decisions = [];
        
        if (embassy.parser === "ods") {
          const { parseODS } = await import("../tools/parsers/ods-cumulative.js");
          decisions = await parseODS(embassy.url, embassy.slug);
        } else if (embassy.parser === "html") {
          const { parseHTML } = await import("../tools/parsers/html-paginated.js");
          decisions = await parseHTML(embassy.url, embassy.slug);
        } else if (embassy.parser === "pdf") {
          const { parsePDFWeekly } = await import("../tools/parsers/pdf-weekly.js");
          const pdfUrl = await getLatestPDFUrl(embassy.url);
          if (!pdfUrl) return [];
          decisions = await parsePDFWeekly(pdfUrl, embassy.slug);
        }
        
        const existing = await loadExistingDecisions(embassy.slug);
        return mergeDecisions(existing, decisions);
      } catch (error) {
        logEvent('error', 'scheduled_embassy_error', {
          cron,
          embassy: embassy.slug,
          error: { name: String(error.name || 'Error'), message: String(error.message || error).slice(0, 500) }
        });
        return [];
      }
    };

    const getLatestPDFUrl = async (listingUrl) => {
      try {
        const response = await fetch(listingUrl, {
          headers: {
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          },
          cf: { cacheTtl: 300, cacheEverything: true },
        });
        if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
        const html = await response.text();
        
        // Find the latest PDF link
        const pdfLinkRegex = /href=["']([^"']+\.pdf)["']/gi;
        let match;
        const pdfLinks = [];
        while ((match = pdfLinkRegex.exec(html)) !== null) {
          pdfLinks.push(match[1]);
        }
        
        if (pdfLinks.length === 0) return null;
        
        // Return the first (latest) PDF link, make it absolute
        const pdfUrl = pdfLinks[0];
        return pdfUrl.startsWith('http') ? pdfUrl : new URL(pdfUrl, listingUrl).href;
      } catch (error) {
        console.error(`[Scheduled] Failed to get PDF URL:`, error);
        return null;
      }
    };

    const loadExistingDecisions = async (slug) => {
      try {
        const response = await fetch(`${REPO_RAW}/data/embassy-${slug}.json`);
        if (!response.ok) return [];
        const data = await response.json();
        return data.decisions || [];
      } catch {
        return [];
      }
    };

    const mergeDecisions = (existing, incoming) => {
      const seen = new Map();
      for (const d of existing) seen.set(d.number, d);
      for (const d of incoming) seen.set(d.number, d);
      return Array.from(seen.values()).sort((a, b) => b.number.localeCompare(a.number));
    };

    for (const embassySlug of embassyList) {
      const embassy = embassyConfig.embassies.find(e => e.slug === embassySlug);
      if (!embassy || !embassy.enabled) continue;

      const decisions = await scrapeEmbassy(embassy);
      console.log(`[Scheduled][${embassySlug}] Scraped ${decisions.length} decisions`);

      // Note: In production, you'd push the updated data to GitHub via API
      // For now, the GitHub Actions workflow will pick up the changes on next run
      // or you can use a GitHub token to commit the updated JSON files
    }

    logEvent('info', 'scheduled_complete', {
      cron,
      duration_ms: Date.now() - startedAt,
      embassies: embassyList.length
    });
  },
};