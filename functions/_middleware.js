/**
 * Pages middleware: give every Function the same D1 binding guard.
 *
 * Static assets are excluded by `_routes.json`, so this runs where a Function
 * can touch data. Pages passes the original env object to downstream handlers,
 * so the preview guard must replace `env.DB` on that object rather than
 * assigning a new `context.env`. Production (`main`) keeps the raw binding.
 */
import { getDb } from './db-guard.js';

export async function onRequest(context) {
  const env = context && context.env;
  if (env && env.DB) {
    const guarded = getDb(env);
    if (guarded !== env.DB) env.DB = guarded;
  }
  return context.next();
}
