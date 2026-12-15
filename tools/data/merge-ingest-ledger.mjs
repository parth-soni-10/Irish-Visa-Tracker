#!/usr/bin/env node
/**
 * Merge two versions of the append-only ingestion ledger.
 *
 * Two data workflows can publish at the same time (the scrape, the 1G tracker,
 * the permit tracker and the source probe all write an attempt). When main and
 * a data branch both appended a row, `data/ingest-ledger.json` conflicts and
 * the publisher stopped for review, which lost the observation: the scrape run
 * 49270455729 and the 1G run 49270459539 failed that way on 2026-12-14, and the
 * permit publishes 48598700108 (10 December) and 48908652202 (12 December)
 * before them.
 *
 * The ledger is append-only, so the safe resolution is a union, not a choice of
 * one side: keep every row from both sides, de-duplicate by the row `id` that
 * `appendIngestAttempt` assigns, order chronologically, and cap the result the
 * same way an append does. `data/ingest-attempts.json` is the latest-attempt
 * index over that ledger, so it is rebuilt from the merged rows with the same
 * "a later attempt replaces an earlier one" rule.
 *
 *   node tools/data/merge-ingest-ledger.mjs --branch=ours.json --main=theirs.json
 *   node tools/data/merge-ingest-ledger.mjs --branch=ours.json --main=theirs.json \
 *     --data-dir=/tmp/repo --dry-run
 *   node tools/data/merge-ingest-ledger.mjs --rebuild --data-dir=/tmp/repo
 *
 * `--rebuild` settles a conflict in the latest-attempt index alone: the ledger
 * on disk is already the whole truth, so the index is rewritten from it.
 *
 * Any other conflicting file still stops the publish: this tool is called for
 * this one path only.
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

import { LEDGER_LIMIT } from './reliability.mjs';

/** Read a ledger file as a list of attempts, or an empty list. */
export function ledgerAttempts(document) {
  if (Array.isArray(document)) return document.filter((row) => row && typeof row === 'object');
  if (document && Array.isArray(document.attempts)) {
    return document.attempts.filter((row) => row && typeof row === 'object');
  }
  return [];
}

/**
 * Every row from both sides once, oldest first.
 *
 * The identity is the row `id`: it is a UUID minted when the attempt was
 * recorded, so the same row arrives identical from both sides and two rows for
 * the same stream and time are still two real attempts. A row without an id is
 * kept as its own entry keyed by its content, so a hand-written row is never
 * dropped or silently merged with a different one.
 */
export function mergeAttempts(branchDocument, mainDocument, { limit = LEDGER_LIMIT } = {}) {
  const seen = new Set();
  const merged = [];
  const add = (row) => {
    const key = row.id ? `id:${row.id}` : `row:${JSON.stringify(row)}`;
    if (seen.has(key)) return;
    seen.add(key);
    merged.push({ row, order: merged.length });
  };
  for (const row of ledgerAttempts(branchDocument)) add(row);
  for (const row of ledgerAttempts(mainDocument)) add(row);
  merged.sort((left, right) => {
    const byTime = String(left.row.attempted_at || '').localeCompare(String(right.row.attempted_at || ''));
    return byTime !== 0 ? byTime : left.order - right.order;
  });
  const rows = merged.map((entry) => entry.row);
  return limit > 0 && rows.length > limit ? rows.slice(-limit) : rows;
}

/**
 * The latest attempt for each stream, each office stream and the dispatcher.
 * This mirrors `appendIngestAttempt`: an equal timestamp keeps the later row,
 * so the result depends only on the merged order.
 */
export function latestAttempts(attempts) {
  const latest = { streams: {}, offices: {}, dispatch: null };
  for (const attempt of Array.isArray(attempts) ? attempts : []) {
    if (!attempt || typeof attempt !== 'object') continue;
    const stream = String(attempt.stream || 'unknown');
    const key = attempt.office ? `${stream}:${attempt.office}` : stream;
    const map = attempt.office ? latest.offices : latest.streams;
    const previous = map[key];
    if (!previous || String(previous.attempted_at || '') <= String(attempt.attempted_at || '')) {
      map[key] = attempt;
    }
    if (stream === 'dispatch') latest.dispatch = attempt;
  }
  return latest;
}

function laterStamp(left, right) {
  const times = [left, right].filter((value) => typeof value === 'string' && value.trim() !== '');
  if (!times.length) return null;
  return times.sort((a, b) => a.localeCompare(b)).at(-1);
}

/** The merged ledger document and the latest-attempt index built from it. */
export function mergeIngestLedger(branchDocument, mainDocument, { limit = LEDGER_LIMIT } = {}) {
  const attempts = mergeAttempts(branchDocument, mainDocument, { limit });
  return {
    ledger: {
      generated_at: laterStamp(branchDocument?.generated_at, mainDocument?.generated_at),
      attempts,
    },
    latest: latestAttempts(attempts),
  };
}

function argValue(args, name, fallback = '') {
  const flag = `--${name}=`;
  const found = args.find((arg) => arg.startsWith(flag));
  return found === undefined ? fallback : found.slice(flag.length);
}

function readLedger(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return { attempts: [] };
  }
}

function main() {
  const args = process.argv.slice(2);
  const branchFile = argValue(args, 'branch');
  const mainFile = argValue(args, 'main');
  const dataDir = argValue(args, 'data-dir', '.');
  if (args.includes('--rebuild')) {
    const ledgerFile = path.join(dataDir, 'data', 'ingest-ledger.json');
    const latest = latestAttempts(ledgerAttempts(readLedger(ledgerFile)));
    fs.writeFileSync(path.join(dataDir, 'data', 'ingest-attempts.json'), `${JSON.stringify(latest, null, 2)}\n`);
    console.log(`Rebuilt the latest-attempt index from the ledger: ${Object.keys(latest.streams).length} stream(s) and ${Object.keys(latest.offices).length} office stream(s).`);
    return;
  }
  if (!branchFile || !mainFile) {
    console.error('Usage: node tools/data/merge-ingest-ledger.mjs --branch=<ours.json> --main=<theirs.json> [--data-dir=.] [--dry-run]');
    console.error('       node tools/data/merge-ingest-ledger.mjs --rebuild [--data-dir=.]');
    process.exit(2);
  }
  const { ledger, latest } = mergeIngestLedger(readLedger(branchFile), readLedger(mainFile));
  if (args.includes('--dry-run')) {
    console.log(JSON.stringify({ attempts: ledger.attempts.length, streams: Object.keys(latest.streams).length }, null, 0));
    return;
  }
  const ledgerFile = path.join(dataDir, 'data', 'ingest-ledger.json');
  const latestFile = path.join(dataDir, 'data', 'ingest-attempts.json');
  fs.writeFileSync(ledgerFile, `${JSON.stringify(ledger, null, 2)}\n`);
  fs.writeFileSync(latestFile, `${JSON.stringify(latest, null, 2)}\n`);
  console.log(`Merged the ingest ledger: ${ledger.attempts.length} attempt(s), ${Object.keys(latest.streams).length} stream(s) and ${Object.keys(latest.offices).length} office stream(s).`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
