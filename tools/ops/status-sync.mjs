#!/usr/bin/env node
/**
 * Copy the generated status data from the build back into the committed page.
 *
 * `tools/build/deploy-pages.mjs` and `tools/build/reliability-ui.mjs` fill a few regions of
 * `.pages-dist/status.html` from data/freshness.json and
 * data/stream-freshness.json: the office table, the table timestamp and the
 * freshness and stream blocks below it. The root `status.html` is the source
 * template deploy copies, so tests that read the repository root used to assert
 * on last week's table.
 *
 * Only those regions are copied. Replacing the whole built page also brought in
 * build-only chrome (cache-busted asset URLs, bundled footer scripts), so the
 * previous version had to strip it and then rewrite the canonical header and
 * footer. Splicing the generated regions leaves every other byte of the
 * template alone: no chrome repair runs, and a build with unchanged data writes
 * nothing.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeFileIfChanged } from '../build/write-json.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DIST = path.join(ROOT, '.pages-dist', 'status.html');
const ROOT_STATUS = path.join(ROOT, 'status.html');

/** The only parts of the page a build generates. Each pattern matches the whole
 *  region, so a splice cannot touch markup outside it. */
export const GENERATED_REGIONS = Object.freeze([
  { name: 'office table', pattern: /<tbody[^>]*data-latest-reports[^>]*>[\s\S]*?<\/tbody>/i },
  { name: 'table generated time', pattern: /<time[^>]*id="latest-reports-generated"[^>]*>[\s\S]*?<\/time>/i },
  { name: 'freshness history', pattern: /<!-- freshness-history:start -->[\s\S]*?<!-- freshness-history:end -->/i },
  { name: 'freshness footer', pattern: /<!-- freshness-footer:start -->[\s\S]*?<!-- freshness-footer:end -->/i },
  { name: 'reliability streams', pattern: /<!-- reliability-streams:start -->[\s\S]*?<!-- reliability-streams:end -->/i },
  { name: 'quality scorecard', pattern: /<!-- quality-scorecard:start -->[\s\S]*?<!-- quality-scorecard:end -->/i, optional: true },
  { name: 'source fallbacks', pattern: /<!-- source-fallbacks:start -->[\s\S]*?<!-- source-fallbacks:end -->/i, optional: true },
]);

// The build stamps a new time on every run; that alone must not dirty the repo.
const VOLATILE = new Set(['table generated time']);

export function syncStatusPage({ dist = DIST, target = ROOT_STATUS } = {}) {
  if (!fs.existsSync(dist)) return { synced: false, reason: 'no-build' };
  if (!fs.existsSync(target)) return { synced: false, reason: 'no-template' };

  const built = fs.readFileSync(dist, 'utf8');
  let next = fs.readFileSync(target, 'utf8');
  const changed = [];

  for (const region of GENERATED_REGIONS) {
    const source = built.match(region.pattern);
    const existing = next.match(region.pattern);
    // A template from an older build may not carry a newly added region yet;
    // skip it instead of failing the whole sync. The original regions stay
    // required so a broken template is still reported.
    if (!source || !existing) {
      if (region.optional) continue;
      return { synced: false, reason: `missing-${region.name}` };
    }
    if (source[0] === existing[0]) continue;
    changed.push(region.name);
    // A string replacement would expand `$&`-style patterns inside the table.
    next = next.replace(region.pattern, () => source[0]);
  }

  if (!changed.some((name) => !VOLATILE.has(name))) {
    return { synced: false, reason: 'already-current', regions: changed };
  }
  writeFileIfChanged(target, next);
  return { synced: true, regions: changed };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = syncStatusPage();
  if (result.synced) {
    console.log(`status: synced ${result.regions.join(', ')} from the build`);
  } else if (result.reason === 'no-build') {
    console.log('status: no build output; left unchanged');
  } else if (result.reason === 'already-current') {
    console.log('status: already current');
  } else {
    console.log(`status: left unchanged (${result.reason})`);
  }
}
