/**
 * Read-only D1 guard for preview deployments.
 *
 * The production Pages branch is `main`. Any other Pages branch is a preview
 * and may share the production D1 binding, so writes are blocked at the
 * binding boundary. `functions/_middleware.js` installs this guard for every
 * Pages Function request; the per-route calls remain as a safety net for tests
 * and direct imports.
 */

export const PREVIEW_READ_ONLY = Symbol.for('irish-visa-tracker.preview-read-only');

const WRITE_METHODS = new Set([
  'prepare', 'exec', 'batch', 'withsession', 'run', 'insert', 'update',
  'delete', 'create', 'drop', 'alter', 'truncate'
]);

const READ_ONLY_START = /^\s*(?:select|explain)\b/i;
const READ_ONLY_PRAGMA = /^\s*pragma\s+(?:table_info|table_xinfo|index_list|index_info|foreign_key_list|database_list|compile_options)\b/i;
const MUTATING_KEYWORD = /\b(?:insert|update|delete|replace|create|drop|alter|attach|detach|vacuum|reindex|truncate)\b/i;

function isPreviewUrl(value) {
  try {
    const hostname = new URL(String(value || '')).hostname.toLowerCase();
    // Cloudflare previews use <hash>.<project>.pages.dev; the production
    // pages.dev hostname has one fewer label. Custom domains are not guessed.
    return hostname.endsWith('.pages.dev') && hostname.split('.').length > 3;
  } catch {
    return false;
  }
}

export function isPreviewEnvironment(env) {
  const branch = String((env && env.CF_PAGES_BRANCH) || '').trim();
  if (branch) return branch !== 'main';
  // Cloudflare normally injects CF_PAGES_BRANCH. If it is missing, a
  // preview-looking Pages URL still gets the guard; a production hostname
  // (including the custom domain) stays writable rather than risking an
  // outage from a missing deployment variable.
  return Boolean(env && env.CF_PAGES) && isPreviewUrl(env.CF_PAGES_URL);
}

function isReadOnlySql(sql) {
  let text = String(sql || '').trim();
  // D1 prepare() takes one statement. Reject an internal semicolon so
  // "SELECT 1; DELETE ..." cannot hide a write behind a read prefix.
  if (text.endsWith(';')) text = text.slice(0, -1).trimEnd();
  if (!text || text.includes(';')) return false;
  if (READ_ONLY_START.test(text) || READ_ONLY_PRAGMA.test(text)) return true;
  // A CTE is only read-only when it does not contain a mutating statement.
  return /^\s*with\b/i.test(text) && !MUTATING_KEYWORD.test(text);
}

function createReadOnlyProxy(db, env) {
  if (!isPreviewEnvironment(env)) return db;

  return new Proxy(db, {
    get(target, prop, receiver) {
      if (prop === PREVIEW_READ_ONLY) return true;
      const value = Reflect.get(target, prop, receiver);
      if (typeof prop !== 'string' || !WRITE_METHODS.has(prop.toLowerCase())) {
        return value;
      }

      return function blockedWrite(...args) {
        // `prepare()` is how D1 receives most reads; the SQL decides whether
        // the prepared statement is safe. Bulk exec/batch have no read-only
        // mode and are always blocked. `withSession()` returns a session with
        // its own unguarded prepare/exec/batch methods, so block the factory.
        const isRead = prop.toLowerCase() === 'prepare' && isReadOnlySql(args[0]);
        if (isRead) return Reflect.apply(target[prop], target, args);
        throw new Error(
          `Write operation "${prop}" blocked in preview environment (branch: ${env.CF_PAGES_BRANCH}). ` +
          'Deploy to production for data modifications.'
        );
      };
    }
  });
}

export function getDb(env) {
  if (!env || !env.DB) {
    throw new Error('D1 binding "DB" not found in environment');
  }
  return createReadOnlyProxy(env.DB, env);
}

/** Safe getter for optional metrics: null instead of throwing when D1 is absent. */
export async function getDbSafe(env) {
  if (!env || !env.DB) return null;
  try {
    return getDb(env);
  } catch {
    return null;
  }
}
