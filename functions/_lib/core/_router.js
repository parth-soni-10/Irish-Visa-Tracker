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

import { FORM_NAMES, FORM_SUBMISSIONS_PER_HOUR, CORRECTION_OFFICES, CORRECTION_ISSUES, FEEDBACK_TOPICS, EMAIL_PATTERN, TELEGRAM_PATHS, TELEGRAM_LINK_STATUS_PATH, PREDICT_PATH, PREDICT_FEEDBACK_PATH, TELEGRAM_BROADCAST_PATH, CALENDAR_PATH, OFFICES_CALENDAR_PATH, LIST_DATES_PATH, OFFICIAL_FEED_PATHS, NEW_LISTS_FEED_PATHS, CHECKLIST_PATH, VFS_APPOINTMENTS_PATH, SEARCH_PATH, ASK_PATH, ALERTS_PATH, CONFIG_PATH, EVENTS_PATH, CLIENT_ERRORS_PATH, CSP_REPORT_PATH, REPORT_PATHS, MAX_BODY, NOT_FOUND_PATHS, LEGACY_REDIRECTS, REPO_RAW, NO_STORE, HTML_CACHE, SHARED_HTML_CACHE, SHARED_HTML_CDN, ASSET_CACHE, STATIC_CACHE, IMMUTABLE_ROOTS, NO_STORE_ASSETS, PRECOMPRESSED_DATA, setNoStore, setSharedHtmlCache, setHtmlCache, isImmutableAsset, setAssetCache, setStaticCache, contentSecurityPolicy, addSecurityHeaders, handleCspReport, mergeVary, ack, SPAM_PATTERN, looksLikeSpam, invalidField, isISODate, isHttpUrl, rateLimited, submissionId, json, fetchDocument, notFoundPage, notFoundResponse, agentDocumentResponse } from './_router-shared.js';
export { LEGACY_REDIRECTS, contentSecurityPolicy, handleCspReport } from './_router-shared.js';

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
    const { checkPageResponse } = await import("../content/_check-page.js");
    return addSecurityHeaders(await checkPageResponse(request, env));
  }

  // How often the site's wait estimate covered a reported wait. The table is
  // written into the served HTML, so it works with JavaScript off.
  if ((request.method === "GET" || request.method === "HEAD") && pathname === "/accuracy") {
    const { accuracyPageResponse } = await import("../content/_accuracy-page.js");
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
      : await (await import('../telegram/telegram.js')).telegramBotUsername(env);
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
    const { officialFeedResponse } = await import('../content/official-feed.js');
    return officialFeedResponse(env, request);
  }

  if (NEW_LISTS_FEED_PATHS.has(pathname)) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method not allowed', { status: 405 });
    }
    const { newListsFeedResponse } = await import('../content/new-lists-feed.js');
    return newListsFeedResponse(env, request);
  }

  if (pathname === CALENDAR_PATH) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method not allowed', { status: 405 });
    }
    const { calendarResponse } = await import('../content/calendar.js');
    return calendarResponse(new Date(), request.method === 'HEAD');
  }

  if (pathname === OFFICES_CALENDAR_PATH) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method not allowed', { status: 405 });
    }
    const { officesCalendarResponse } = await import('../content/calendar.js');
    return officesCalendarResponse(env, request);
  }

  if (pathname === LIST_DATES_PATH) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method not allowed', { status: 405 });
    }
    const { listDatesCalendarResponse } = await import('../content/_visa-list-dates.js');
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
    const { handleEvents } = await import('../http/events.js');
    return handleEvents(request, env);
  }

  // Browser failure beacon. Fixed vocabulary only; see client-errors.js.
  if (pathname === CLIENT_ERRORS_PATH) {
    const { handleClientError } = await import('../http/client-errors.js');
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
    const { handleAlertsRun } = await import('../http/alerts-run.js');
    return handleAlertsRun(request, env);
  }

  // Prediction route (published baseline + model card)
  if (pathname === PREDICT_PATH) {
    const { onRequest } = await import("../../api/predict.js");
    const handler = onRequest[request.method] || onRequest.POST;
    return handler({ request, env });
  }

  if (pathname === PREDICT_FEEDBACK_PATH) {
    const { onRequest } = await import("../../api/predict-feedback.js");
    const handler = onRequest[request.method];
    if (!handler) return new Response("Method not allowed", { status: 405 });
    return handler({ request, env });
  }

  if (pathname === TELEGRAM_BROADCAST_PATH) {
    const { handleTelegramBroadcast } = await import("../telegram/telegram-broadcast.js");
    return handleTelegramBroadcast(request, env);
  }

  // Document Checklist Generator
  if (pathname === CHECKLIST_PATH) {
    const { onRequest } = await import("../../api/checklist.js");
    const handler = onRequest[request.method] || onRequest.POST;
    return handler({ request, env });
  }

  // VFS Appointments
  if (pathname === VFS_APPOINTMENTS_PATH) {
    const { handleVFSAppointments } = await import("../http/vfs-appointments.js");
    return handleVFSAppointments(request, env);
  }

  // Advanced Search
  if (pathname === SEARCH_PATH) {
    const { onRequest } = await import("../../api/search.js");
    const handler = onRequest[request.method] || onRequest.POST;
    return handler({ request, env });
  }

  // Natural-language search with citations
  if (pathname === ASK_PATH) {
    const { onRequest } = await import("../../api/ask.js");
    const handler = onRequest[request.method] || onRequest.POST;
    return handler({ request, env });
  }

  // Telegram decision alerts (anonymous subscriptions linked through the bot)
  if (pathname === TELEGRAM_LINK_STATUS_PATH) {
    const { handleTelegramLinkStatus } = await import("../telegram/telegram.js");
    return handleTelegramLinkStatus(request, env);
  }
  if (TELEGRAM_PATHS.has(pathname)) {
    const { handleTelegramStart, handleTelegramWebhook } = await import("../telegram/telegram.js");
    if (pathname === "/api/telegram/start" && request.method === "POST") {
      return handleTelegramStart(request, env);
    }
    if (pathname === "/api/telegram/webhook" && request.method === "POST") {
      return handleTelegramWebhook(request, env);
    }
    return new Response("Method not allowed", { status: 405 });
  }

  if (REPORT_PATHS.has(pathname)) {
    const { handleReports } = await import("../content/reports.js");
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
          const { parseODS } = await import("../../../tools/parsers/ods-cumulative.js");
          decisions = await parseODS(embassy.url, embassy.slug);
        } else if (embassy.parser === "html") {
          const { parseHTML } = await import("../../../tools/parsers/html-paginated.js");
          decisions = await parseHTML(embassy.url, embassy.slug);
        } else if (embassy.parser === "pdf") {
          const { parsePDFWeekly } = await import("../../../tools/parsers/pdf-weekly.js");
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