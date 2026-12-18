/* ---------------------------------------------------------------------------
 * The Pages Function this site is served by.
 *
 * Pages is this site's only host. `functions/[[path]].js` is the catch-all
 * route, so every request arrives here, and the router it imports -
 * `_router.js` - does the work: it records form POSTs and anonymous wait-time
 * reports in D1, serves the API routes, proxies `data/` from the repository,
 * and hands everything else to `env.ASSETS`.
 * ------------------------------------------------------------------------ */
import router from './_lib/core/_router.js';

export const onRequest = (context) => router.fetch(context.request, context.env, context);
