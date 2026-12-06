#!/usr/bin/env node
/**
 * Are the committed generated artifacts what their generators produce?
 *
 * The repository commits the output of the daily data pipeline (office pages,
 * insight pages, growth pages, report permalinks, decision date pages, monthly
 * reports, the sitemap, the derived data files, the README facts and the build
 * audit) so a checkout is servable without a build step. That only works while
 * the copies match the generators. A generator change that is not regenerated
 * leaves the committed page describing the old site, and nothing fails,
 * because the PR test job regenerates before it tests.
 *
 * This runs the generation on a clean checkout and fails when a tracked file
 * would change. Two stamps legitimately move on every run and are compared
 * with their values masked:
 *
 *   data/anomalies.json              "generated_at"
 *   irish-visa-decisions-today.html  "Page built: <time> ... Dublin time"
 *
 * Everything else is content. A failure means the artifacts are stale; the fix
 * is `npm run rebuild:pages` (or `node tools/generated-in-step.mjs --write`)
 * and committing the result, never editing the artifact by hand.
 *
 * Not covered on purpose:
 *   - assets/social/*.png: canvas renders with the host's fonts, so the bytes
 *     are not portable; refresh them with `npm run social:cards`.
 *   - docs/scorecards, docs/community, docs/newsletter, docs/outreach and
 *     data/wikidata-proposal.json: point-in-time publications, regenerated on
 *     their own cadence rather than tracking every data commit.
 *
 *   node tools/generated-in-step.mjs          # check; exit 1 when stale
 *   node tools/generated-in-step.mjs --write  # regenerate and leave it staged
 */

import { execFileSync, execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Everything that must track the committed data and sources. */
const STEPS = [
  { name: 'pages', command: 'npm run rebuild:pages' },
  { name: 'readme', command: 'node tools/readme-facts.mjs --write' },
  { name: 'audit', command: 'node tools/build-audit.mjs --write' },
];

/** Stamps that legitimately move between two runs on the same data. */
const VOLATILE = [
  [/"generated_at":\s*"[^"]*"/g, '"generated_at": "<stamp>"'],
  [
    /<strong>Page built:<\/strong> <time datetime="[^"]*">[^<]*<\/time> Dublin time/g,
    '<strong>Page built:</strong> <time datetime="<stamp>"><stamp></time> Dublin time',
  ],
];

/**
 * Mask the stamps that are expected to change on every run, and normalise line
 * endings so a Windows checkout is not reported as stale.
 */
export function normalizeGenerated(input) {
  let text = String(input).replace(/\r\n/g, '\n');
  for (const [pattern, replacement] of VOLATILE) {
    text = text.replace(pattern, replacement);
  }
  return text;
}

/** Files the generators own, used only to make the failure message actionable. */
export function ownerOf(file) {
  if (file === 'README.md') return 'readme-facts';
  if (file === 'data/build-audit.json') return 'build-audit';
  if (file.startsWith('data/')) return 'a data generator';
  if (file === 'status.html') return 'status-sync';
  if (file.endsWith('-visa-decisions.html')) return 'office-pages';
  if (file.startsWith('monthly-report')) return 'monthly-pages';
  if (file.startsWith('reports/') || file === 'reports.html' || file.startsWith('badges/')) {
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
  const parts = raw.split('\0');
  const entries = [];
  for (let i = 0; i < parts.length; i += 1) {
    const entry = parts[i];
    if (!entry) continue;
    const xy = entry.slice(0, 2);
    const file = entry.slice(3);
    entries.push({ xy, file });
    // A rename records the source path in the next NUL-separated field.
    if (xy.includes('R')) i += 1;
  }
  return entries;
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
  const worktree = fs.readFileSync(path.join(ROOT, file));
  if (head.equals(worktree)) return true;
  // Binary artifacts have no stamps to mask; a byte difference is a difference.
  if (head.includes(0) || worktree.includes(0)) return false;
  return normalizeGenerated(head.toString('utf8')) === normalizeGenerated(worktree.toString('utf8'));
}

function regenerate() {
  const started = Date.now();
  for (const step of STEPS) {
    execSync(step.command, { cwd: ROOT, stdio: 'pipe', encoding: 'utf8' });
  }
  return Date.now() - started;
}

function restore(entries, preexisting) {
  const modified = entries.filter((entry) => !entry.xy.includes('?')).map((entry) => entry.file);
  if (modified.length) {
    git(['checkout', '--', ...modified]);
  }
  for (const entry of entries) {
    if (!entry.xy.includes('?') || preexisting.has(entry.file)) continue;
    fs.rmSync(path.join(ROOT, entry.file), { force: true, recursive: true });
  }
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
  const elapsed = regenerate();
  const after = statusEntries();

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

  const stale = [];
  const volatile = [];
  for (const entry of after) {
    if (entry.xy.includes('?')) {
      if (preexisting.has(entry.file)) continue;
      stale.push({ file: entry.file, reason: 'untracked output' });
      continue;
    }
    if (sameAfterNormalizing(entry.file)) {
      volatile.push(entry.file);
    } else {
      stale.push({ file: entry.file, reason: 'content differs' });
    }
  }

  restore(after, preexisting);

  if (!stale.length) {
    const note = volatile.length
      ? `; ${volatile.length} stamp-only update(s) ignored (${volatile.join(', ')})`
      : '';
    console.log(`generated-in-step: ${after.length} file(s) regenerated, all in step${note}.`);
    return;
  }

  console.error(
    `generated-in-step: ${stale.length} committed artifact(s) are not what the generators produce.`,
  );
  for (const item of stale) {
    console.error(`  ${item.file} (${ownerOf(item.file)})`);
  }
  console.error(
    '\nFix: run `npm run rebuild:pages` (or `node tools/generated-in-step.mjs --write`),'
      + ' then commit the regenerated files. Do not edit them by hand.',
  );
  process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
