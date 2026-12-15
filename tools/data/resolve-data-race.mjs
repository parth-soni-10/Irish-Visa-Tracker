#!/usr/bin/env node
/**
 * Resolve a raw-data conflict by taking the newer report date.
 *
 * Two data runs can race: one publishes a newer office file to main while the
 * other is still waiting to merge its older file. The older branch must not
 * overwrite the newer report, and the publish must not stop for review when
 * the newer side is unambiguous.
 *
 * Only the raw files named here are eligible: an office file
 * (`data/embassy-<slug>.json`) or the office manifest (`data/data_manifest.json`).
 * The winner is the side whose newest report date is strictly newer. When the
 * dates are equal, missing or unreadable, this tool refuses to choose and the
 * publisher still stops for a person.
 *
 *   node tools/data/resolve-data-race.mjs --branch=ours.json --main=theirs.json \
 *     --file=data/embassy-new-delhi.json
 */
import fs from 'node:fs';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** True for the raw data files a race may resolve automatically. */
export function isRacePath(file) {
  const name = String(file || '').replace(/\\/g, '/');
  return /^data\/embassy-[a-z0-9-]+\.json$/.test(name) || name === 'data/data_manifest.json';
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Every valid report date carried by an office file or the office manifest. */
export function reportDatesOf(document) {
  if (!document || typeof document !== 'object') return [];
  const raw = [];
  if (typeof document.report_date === 'string') raw.push(document.report_date);
  if (Array.isArray(document.offices)) {
    for (const office of document.offices) {
      if (office && typeof office.report_date === 'string') raw.push(office.report_date);
    }
  }
  return raw.filter((value) => DATE.test(value));
}

/** The newest report date in a document, or null when it carries none. */
export function newestReportDate(document) {
  const dates = reportDatesOf(document);
  return dates.length ? dates.slice().sort().at(-1) : null;
}

/**
 * Pick the side with the strictly newer report date.
 * Returns "branch", "main" or null when there is no clear winner.
 */
export function chooseNewerReport(branchText, mainText) {
  const branch = newestReportDate(parseJson(branchText));
  const main = newestReportDate(parseJson(mainText));
  if (!branch || !main || branch === main) return null;
  return branch > main ? 'branch' : 'main';
}

function argValue(args, name, fallback = '') {
  const flag = `--${name}=`;
  const found = args.find((arg) => arg.startsWith(flag));
  return found === undefined ? fallback : found.slice(flag.length);
}

function main() {
  const args = process.argv.slice(2);
  const branchFile = argValue(args, 'branch');
  const mainFile = argValue(args, 'main');
  const file = argValue(args, 'file');
  if (!branchFile || !mainFile) {
    console.error('Usage: node tools/data/resolve-data-race.mjs --branch=<file> --main=<file> [--file=<path>]');
    process.exitCode = 2;
    return;
  }
  if (file && !isRacePath(file)) {
    console.error(`Refusing to resolve ${file}: only data/embassy-*.json and data/data_manifest.json may take the newer report date.`);
    process.exitCode = 1;
    return;
  }
  let branchText;
  let mainText;
  try {
    branchText = fs.readFileSync(branchFile, 'utf8');
    mainText = fs.readFileSync(mainFile, 'utf8');
  } catch (error) {
    console.error(`Could not read the conflicted versions: ${error.message}`);
    process.exitCode = 1;
    return;
  }
  const choice = chooseNewerReport(branchText, mainText);
  if (!choice) {
    const branch = newestReportDate(parseJson(branchText));
    const main = newestReportDate(parseJson(mainText));
    console.error(`No newer report date to take for ${file || 'the conflicted file'} (branch ${branch || 'unknown'}, main ${main || 'unknown'}); review is needed.`);
    process.exitCode = 1;
    return;
  }
  console.log(choice);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === pathToFileURL(fileURLToPath(import.meta.url)).href) {
  main();
}
