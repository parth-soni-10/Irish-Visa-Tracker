/**
 * Pages middleware: give every Function the same preview request and D1 guards.
 *
 * Static assets are excluded by `_routes.json`, so this runs where a Function
 * can touch data or an external service. Pages passes the original env object
 * to downstream handlers, so the D1 guard must replace `env.DB` on that object
 * rather than assigning a new `context.env`. Production (`main`) keeps the raw
 * binding.
 *
 * The request guard is the outer boundary for the chosen read-only preview
 * model. Blocking only D1 writes would still let preview code trigger Telegram,
 * push, admin, alert, digest or scraper side effects. The three POST APIs below
 * are read-only computations; preview search may attempt a D1 metrics write,
 * which the binding guard rejects without changing the search response.
 */
import { getDb, isPreviewEnvironment } from './db-guard.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const READ_ONLY_POST_PATHS = new Set([
  '/api/search',
  '/api/predict',
  '/api/checklist'
]);
const BLOCKED_PREVIEW_PATHS = new Set([
  // A GET that deletes a push subscription is still a write.
  '/api/push/unsubscribe'
]);

function blockedPreviewRequest(pathname) {
  const body = JSON.stringify({
    error: 'Preview deployment is read-only. Use production for writes.',
    path: pathname
  });
  return new Response(body, {
    status: 405,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Allow': 'GET, HEAD, OPTIONS'
    }
  });
}

function isReadOnlyPreviewRequest(request) {
  if (!request) return true;
  let pathname;
  try {
    pathname = new URL(request.url).pathname;
  } catch {
    return false;
  }
  if (pathname === '/api/admin' || pathname.startsWith('/api/admin/')) return false;
  if (BLOCKED_PREVIEW_PATHS.has(pathname)) return false;
  if (SAFE_METHODS.has(request.method)) return true;
  return READ_ONLY_POST_PATHS.has(pathname);
}

export async function onRequest(context) {
  const env = context && context.env;
  const request = context && context.request;

  if (isPreviewEnvironment(env) && !isReadOnlyPreviewRequest(request)) {
    let pathname = '';
    try {
      pathname = request ? new URL(request.url).pathname : '';
    } catch {
      pathname = '';
    }
    return blockedPreviewRequest(pathname);
  }

  if (env && env.DB) {
    const guarded = getDb(env);
    if (guarded !== env.DB) env.DB = guarded;
  }
  return context.next();
}
