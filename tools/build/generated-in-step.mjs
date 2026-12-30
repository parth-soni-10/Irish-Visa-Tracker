#!/usr/bin/env node
/**
 * Are the committed generated artifacts what their generators produce?
 *
 * The repository commits the output of the daily data pipeline (office pages,
 * insight pages, growth pages, report permalinks, decision date pages, monthly
 * reports, the sitemap, the derived data files, the README facts, the build
 * audit and the Wikidata proposal) so a checkout is servable without a build
 * step. That only works while the copies match the generators. A generator
 * change that is not regenerated leaves the committed page describing the old
 * site, and nothing fails, because the PR test job regenerates before it tests.
 *
 * This runs the generation on a clean checkout and fails when a tracked file
 * would change. Two things keep the comparison deterministic:
 *
 *  - The regeneration is pinned to the committed today page's build moment
 *    (`GENERATED_NOW`), so a check run after Dublin midnight does not report a
 *    day-relative page as stale.
 *  - `data/anomalies.json`'s `generated_at` is masked; it is a run stamp, not
 *    content.
 *
 * A failure means the artifacts are stale. `node tools/build/generated-in-step.mjs
 * --write` regenerates everything (the data pipeline and the build) for a
 * commit; never edit a generated artifact by hand.
 *
 * Not covered on purpose:
 *   - assets/social/*.png: canvas renders with the host's fonts, so the bytes
 *     are not portable; refresh them with `npm run social:cards`.
 *   - docs/scorecards, docs/community, docs/newsletter and docs/outreach:
 *     point-in-time publications, regenerated on their own cadence rather than
 *     tracking every data commit.
 *
 *   node tools/build/generated-in-step.mjs          # check; exit 1 when stale
 *   node tools/build/generated-in-step.mjs --write  # regenerate and leave it in the tree
 */

import { execFileSync, execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const TODAY_PAGE = 'irish-visa-decisions-today.html';

/** Everything that must track the committed data and sources. */
const STEPS = [
  'npm run rebuild:pages',
  'node tools/qa/check-design-study-baseline.mjs --write',
  'node tools/lib/readme-facts.mjs --write',
  'node tools/build/build-audit.mjs --write',
  'node tools/data/wikidata-proposal.mjs --write',
  // Last: the build reads the regenerated pages and writes status.html and the
  // functions/ modules. Without it, a stale build output could still merge,
  // because the build-clean job is not a required check.
  'npm run build',
];

/** Stamps that are run metadata, not content. */
const VOLATILE = [
  [/"generated_at":\s*"[^"]*"/g, '"generated_at": "<stamp>"'],
  [
    /<strong>Page built:<\/strong> <time datetime="[^"]*">[^<]*<\/time> Dublin time/g,
    '<strong>Page built:</strong> <time datetime="<stamp>"><stamp></time> Dublin time',
  ],
  // data/freshness.json embeds the current time in operational_status;
  // it is refreshed by rebuild:pages before data PRs are published.
  [/"operational_status":\s*"[^"]*"/g, '"operational_status": "<stamp>"'],
  [/"operational_status_label":\s*"[^"]*"/g, '"operational_status_label": "<stamp>"'],
];

/**
 * Mask the stamps that are run metadata, and normalise line endings so a
 * Windows checkout is not reported as stale.
 */
export function normalizeGenerated(input, file = '') {
  let text = String(input).replace(/\r\n/g, '\n');
  for (const [pattern, replacement] of VOLATILE) {
    text = text.replace(pattern, replacement);
  }
  // The last-updated state records when the content-derived stamp moved; the
  // hash and report date are content and still have to match. Only this file
  // gets the mask: data/processing-times.json has its own real "checked" date.
  if (file === 'data/last-updated.json') {
    text = text.replace(/"checked":\s*"[^"]*"/g, '"checked": "<stamp>"');
  }
  return text;
}

/** The moment the committed today page was generated, if it records one. */
export function buildStampOf(html) {
  const match = /<strong>Page built:<\/strong> <time datetime="([^"]+)">/.exec(String(html));
  return match && !Number.isNaN(Date.parse(match[1])) ? match[1] : null;
}

/** Files the generators own, used only to make the failure message actionable. */
export function ownerOf(file) {
  if (file === 'README.md') return 'readme-facts';
  if (file === 'data/build-audit.json') return 'build-audit';
  if (file === 'forecast-scoreboard.html' || file.startsWith('data/forecast-')) return 'forecast-scoreboard';
  if (file === 'data/wikidata-proposal.json') return 'wikidata-proposal';
  if (file === 'data/last-updated.json') return 'last-updated';
  if (file === 'ui-check-shots/data-study-baseline.json') return 'data-study baseline';
  if (file.startsWith('data/')) return 'a data generator';
  if (file === 'status.html') return 'status-sync';
  if (file.startsWith('functions/')) return 'deploy-pages';
  if (file === 'daily-summaries.html') return 'daily-recent';
  if (file === 'sitemap.xml') return 'sitemap-lastmod';
  if (file.endsWith('-visa-decisions.html')) return 'office-pages';
  if (file.startsWith('when-will-i-hear-')) return 'when-pages';
  if (file.startsWith('monthly-report')) return 'monthly-pages';
  if (file === 'visa-decisions-archive.html' || file.startsWith('visa-decisions-archive/')) return 'archive-pages';
  if (
    file.startsWith('reports/')
    || file.startsWith('badges/')
    || ['reports.html', 'data-study.html', 'data.html', 'embed.html', TODAY_PAGE].includes(file)
  ) {
    return 'insight-pages';
  }
  return 'growth-pages';
}

function git(args, options = {}) {
  return execFileSync('git', args, { cwd: ROOT, maxBuffer: 64 * 1024 * 1024, ...options });
}

function worktreeIsClean() {
  return git(['status', '--porcelain', '--untracked-files=no'], { encoding: 'utf8' }).trim() === '';
}

function statusEntries() {
  const raw = git(['status', '--porcelain', '-z'], { encoding: 'utf8' });
  return raw
    .split('\0')
    .filter(Boolean)
    .map((entry) => ({ xy: entry.slice(0, 2), file: entry.slice(3) }));
}

function headContent(file) {
  try {
    return git(['show', `HEAD:${file}`]);
  } catch {
    return null;
  }
}

function sameAfterNormalizing(file) {
  const head = headContent(file);
  const full = path.join(ROOT, file);
  if (!head || !fs.existsSync(full)) return false;
  const worktree = fs.readFileSync(full);
  if (head.equals(worktree)) return true;
  // Binary artifacts have no stamps to mask; a byte difference is a difference.
  if (head.includes(0) || worktree.includes(0)) return false;
  return normalizeGenerated(head.toString('utf8'), file) === normalizeGenerated(worktree.toString('utf8'), file);
}

function regenerate() {
  const head = headContent(TODAY_PAGE);
  const pinned = head ? buildStampOf(head.toString('utf8')) : null;
  const env = { ...process.env, ...(pinned ? { GENERATED_NOW: pinned } : {}) };
  const started = Date.now();
  for (const command of STEPS) {
    execSync(command, { cwd: ROOT, stdio: 'pipe', encoding: 'utf8', env });
  }
  return Date.now() - started;
}

function restore(preexisting) {
  // The check refuses a dirty tree, so everything tracked can go back to HEAD.
  git(['checkout', '--', '.']);
  for (const entry of statusEntries()) {
    if (!entry.xy.includes('?') || preexisting.has(entry.file)) continue;
    fs.rmSync(path.join(ROOT, entry.file), { force: true, recursive: true });
  }
}

function classify(entries, preexisting) {
  const stale = [];
  const volatile = [];
  for (const entry of entries) {
    if (entry.xy.includes('?')) {
      if (preexisting.has(entry.file)) continue;
      stale.push(`${entry.file} (${ownerOf(entry.file)}) — new file the generator creates`);
      continue;
    }
    const exists = fs.existsSync(path.join(ROOT, entry.file));
    if (!exists) {
      stale.push(`${entry.file} (${ownerOf(entry.file)}) — the generator deletes it`);
    } else if (sameAfterNormalizing(entry.file)) {
      volatile.push(entry.file);
    } else {
      stale.push(`${entry.file} (${ownerOf(entry.file)})`);
    }
  }
  return { stale, volatile };
}

function main() {
  const write = process.argv.includes('--write');
  if (!write && !worktreeIsClean()) {
    console.error(
      'generated-in-step: the working tree has changes. Commit or stash them first,'
        + ' so the comparison is against the committed artifacts and not your edits.',
    );
    process.exit(2);
  }

  const preexisting = new Set(
    statusEntries().filter((entry) => entry.xy.includes('?')).map((entry) => entry.file),
  );

  let elapsed = 0;
  let result = { stale: [], volatile: [] };
  let after = [];
  try {
    elapsed = regenerate();
    after = statusEntries();
    if (!write) result = classify(after, preexisting);
  } finally {
    if (!write) restore(preexisting);
  }

  if (write) {
    const touched = after.filter(
      (entry) => !entry.xy.includes('?') || !preexisting.has(entry.file),
    );
    if (!touched.length) {
      console.log(`generated-in-step: nothing to do, the artifacts already match (${elapsed} ms).`);
      return;
    }
    console.log(`generated-in-step: regenerated ${touched.length} file(s); review and commit them.`);
    for (const entry of touched) console.log(`  ${entry.file}`);
    return;
  }

  if (!result.stale.length) {
    const note = result.volatile.length
      ? `; ${result.volatile.length} stamp-only update(s) ignored (${result.volatile.join(', ')})`
      : '';
    console.log(`generated-in-step: ${after.length} file(s) regenerated, all in step${note}.`);
    return;
  }

  console.error(
    `generated-in-step: ${result.stale.length} committed artifact(s) are not what the generators produce.`,
  );
  for (const line of result.stale) console.error(`  ${line}`);
  console.error(
    '\nFix: `node tools/build/generated-in-step.mjs --write` runs `npm run rebuild:pages` and'
      + ' `npm run build`; commit the result. Do not edit a generated file by hand.',
  );
  process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
