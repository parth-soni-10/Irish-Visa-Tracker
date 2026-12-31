/**
 * The files a data PR may safely reset to main and rebuild.
 *
 * `tools/build/generated-in-step.mjs` owns the full regeneration. This list is the
 * narrower contract for the publisher: when main and a data branch both edit a
 * generated page or derived JSON file, main's copy can be taken and regenerated
 * from the branch's raw data. Anything else is a real conflict and must be
 * reviewed; in particular, raw observations and append-only ingestion ledgers
 * are never auto-resolved.
 *
 * Run it as a shell predicate:
 *   node tools/build/generated-paths.mjs status.html          # exit 0
 *   node tools/build/generated-paths.mjs data/stamp_1g.json   # exit 1
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';

const GENERATED = [
  /^README\.md$/,
  /^status\.html$/,
  /^sitemap\.xml$/,
  /^(?:approval-list|approved-or-refused|check|daily-summaries|data-study|data|decisions|embed|forecast-scoreboard|how-to-read-irish-visa-decision-list|ireland-visa-decision-check|ireland-visa-decision-list|ireland-visa-tracking-india|irish-visa-decision-dates-2026|irish-visa-decisions-today|methodology|monthly-report|my-place|reports|visa-decisions-archive|when-are-visa-decisions-published)\.html$/,
  /^monthly-report\/[^/]+\.html$/,
  /^visa-decisions-archive\/[^/]+\/[^/]+\.html$/,
  /^decisions\/[^/]+\.html$/,
  /^reports\/(?:[^/]+\/)?[^/]+\.html$/,
  /^badges\/[^/]+\.svg$/,
  /^content\/merged\/[^/]+\.html$/,
  /^[a-z-]+-visa-decisions\.html$/,
  /^when-will-i-hear-[a-z0-9-]+\.html$/,
  /^functions\/_lib\/content\/_content-dates\.js$/,
  /^functions\/_lib\/http\/_csp-inline-style\.js$/,
  /^data\/(?:freshness|last-updated|stream-freshness|run-slo|anomalies|source-contract-status|build-audit|wikidata-proposal|cohort-analysis|country-pages|verified-summaries|design-tokens|data-science)\.json$/,
  /^data\/search_index(?:\.json|\/[^/]+\.json)$/,
  /^ui-check-shots\/data-study-baseline\.json$/,
];

export function isGeneratedPath(file) {
  const normalized = String(file || '').replace(/\\/g, '/').replace(/^\.\//, '');
  return GENERATED.some((pattern) => pattern.test(normalized));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const file = process.argv[2];
  if (!file) {
    console.error('Usage: node tools/build/generated-paths.mjs <path>');
    process.exit(2);
  }
  process.exit(isGeneratedPath(file) ? 0 : 1);
}
