#!/usr/bin/env node
/**
 * Classify a pull request or main push as data-only or code.
 *
 * Parth's rule (16 December 2026): a data pull request must not be tested.
 * Scraped data and the pages generated from it change figures on every
 * publish, so a test pinned to a figure would block the publish. This helper
 * keeps the split narrow: a change is data-only only when every changed file
 * is scraped data or generated output AND at least one file is raw data.
 * Anything else (a tool, workflow, test or static page edit) is a code change
 * and runs the full test suite.
 *
 * CI calls this from a scope job and reads `data_only=true|false` from
 * GITHUB_OUTPUT. It never fails the workflow for an unknown event: an unknown
 * or unreadable diff falls back to `data_only=false`, which runs the tests.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DATA_PREFIXES = [
  'data/',
  'docs/backups/decisions/',
  'decisions/',
  'reports/',
  'monthly-report/',
  'badges/',
  'assets/social/',
  'content/merged/',
  'visa-decisions-archive/',
];

const DATA_FILES = [
  /^[^/]+\.html$/,
  /^sitemap\.xml$/,
  /^README\.md$/,
  /^functions\/_lib\/content\/_content-dates\.js$/,
  /^functions\/_lib\/http\/_csp-inline-style\.js$/,
  /^ui-check-shots\/data-study-baseline\.json$/,
];

/** Raw data anchors; generated pages alone are never treated as data-only. */
const RAW_DATA_FILES = [
  /^data\//,
  /^docs\/backups\/decisions\//,
];

export function normalizeChangedFile(file) {
  return String(file || '').replace(/\\/g, '/').replace(/^\.\//, '');
}

export function isDataOnlyFile(file) {
  const normalized = normalizeChangedFile(file);
  if (!normalized) return false;
  if (DATA_PREFIXES.some((prefix) => normalized.startsWith(prefix))) return true;
  return DATA_FILES.some((pattern) => pattern.test(normalized));
}

export function isDataOnlyChange(files) {
  const list = (Array.isArray(files) ? files : [])
    .map(normalizeChangedFile)
    .filter(Boolean);
  if (!list.length) return false;
  if (!list.some((file) => RAW_DATA_FILES.some((pattern) => pattern.test(file)))) return false;
  return list.every(isDataOnlyFile);
}

function gitChangedFiles(args) {
  const output = execFileSync('git', ['diff', '--name-only', '-z', ...args], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return output.split('\0').filter(Boolean);
}

function commitExists(sha) {
  try {
    execFileSync('git', ['cat-file', '-e', `${sha}^{commit}`], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function changedFilesForEvent(env) {
  const event = String(env.EVENT_NAME || '');
  if (event === 'pull_request') {
    const base = String(env.PR_BASE || '');
    const head = String(env.PR_HEAD || '');
    if (base && head && commitExists(base) && commitExists(head)) {
      return gitChangedFiles([`${base}...${head}`]);
    }
    // Fallback for a fork PR whose head ref is not fetched: the checkout is
    // the synthetic merge commit, so its first-parent diff is the PR change.
    try {
      const parents = execFileSync('git', ['rev-list', '--parents', '-n', '1', 'HEAD'], {
        encoding: 'utf8',
      }).trim().split(/\s+/);
      if (parents.length >= 3) return gitChangedFiles([`${parents[1]}`, 'HEAD']);
    } catch {
      // fall through to the conservative answer
    }
    return null;
  }
  if (event === 'push') {
    const before = String(env.PUSH_BEFORE || '');
    const after = String(env.PUSH_AFTER || '');
    if (!before || /^0+$/.test(before) || !after) return null;
    if (!commitExists(before) || !commitExists(after)) return null;
    return gitChangedFiles([before, after]);
  }
  return null;
}

function main() {
  let files = null;
  try {
    files = changedFilesForEvent(process.env);
  } catch (error) {
    console.error(`::warning::data-change classifier could not read the diff: ${error.message}`);
  }
  const dataOnly = files ? isDataOnlyChange(files) : false;
  // stdout is appended directly to GITHUB_OUTPUT, so only key=value lines go
  // there; the human-readable scope message goes to the job log on stderr.
  if (dataOnly) {
    console.error(`Data-only change (${files.length} file(s)); test suites will skip.`);
  } else if (files) {
    console.error(`Code change (${files.length} file(s)); the full test suites run.`);
  } else {
    console.error('Change scope is not a data-only pull request or push; the full test suites run.');
  }
  console.log(`data_only=${dataOnly ? 'true' : 'false'}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
