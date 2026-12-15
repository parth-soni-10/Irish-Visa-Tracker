#!/usr/bin/env node
/**
 * Record one published office figure per office per day.
 *
 * The source is data/data_manifest.json, after the scrape has written and
 * validated it. The history stores only the published report date and the
 * total, approved and refused counts. It never stores decision rows.
 *
 * A new day gets one entry for each office. A second run on the same day keeps
 * one entry per office and changes it only when the published figure changed;
 * the entry keeps its original date. Earlier days are never created or edited.
 *
 *   node tools/data/office-figure-history.mjs --write
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { writeJSONIfChanged } from '../build/write-json.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const HISTORY_FILE = 'data/office-figure-history.json';
export const MANIFEST_FILE = 'data/data_manifest.json';

export function todayUtc(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

/** Take only the published figures from the manifest; never copy rows. */
export function manifestFigures(manifest) {
  const offices = Array.isArray(manifest?.offices) ? manifest.offices : [];
  return offices
    .filter((office) => {
      if (!office || !office.slug || !office.report_date) return false;
      return [office.decisions, office.approved, office.refused]
        .every((value) => value != null && Number.isFinite(Number(value)));
    })
    .map((office) => ({
      office: office.slug,
      report_date: office.report_date,
      decisions: Number(office.decisions),
      approved: Number(office.approved),
      refused: Number(office.refused),
    }));
}

/**
 * Merge the figures for one run date into the history. The key is
 * (date, office), so a repeated run cannot add a second entry for the day.
 */
export function mergeOfficeFigures(history, figures, date) {
  if (!DATE_RE.test(String(date || ''))) throw new Error(`invalid history date: ${date}`);
  const entries = (Array.isArray(history?.entries) ? history.entries : []).map((entry) => ({ ...entry }));
  const index = new Map(entries.map((entry, position) => [`${entry.date}|${entry.office}`, position]));
  let added = 0;
  let updated = 0;

  for (const figure of figures) {
    const key = `${date}|${figure.office}`;
    const proposed = {
      date,
      office: figure.office,
      report_date: figure.report_date,
      decisions: Number(figure.decisions),
      approved: Number(figure.approved),
      refused: Number(figure.refused),
    };
    const position = index.get(key);
    if (position == null) {
      entries.push(proposed);
      index.set(key, entries.length - 1);
      added += 1;
      continue;
    }
    const current = entries[position];
    if (
      current.report_date !== proposed.report_date
      || Number(current.decisions) !== proposed.decisions
      || Number(current.approved) !== proposed.approved
      || Number(current.refused) !== proposed.refused
    ) {
      entries[position] = proposed;
      updated += 1;
    }
  }

  entries.sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.office).localeCompare(String(b.office)));
  return {
    history: { version: Number(history?.version) || 1, entries },
    added,
    updated,
  };
}

/** Read the manifest, merge today's figures and write only when bytes change. */
export function writeOfficeFigureHistory({ root = ROOT, date = todayUtc(), manifestPath, historyPath } = {}) {
  if (!DATE_RE.test(date)) throw new Error(`invalid history date: ${date}`);
  const manifestFile = manifestPath || path.join(root, ...MANIFEST_FILE.split('/'));
  const historyFile = historyPath || path.join(root, ...HISTORY_FILE.split('/'));
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  const figures = manifestFigures(manifest);
  if (!figures.length) throw new Error('data_manifest.json has no published office figures');

  let history = { version: 1, entries: [] };
  try {
    history = JSON.parse(fs.readFileSync(historyFile, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  const merged = mergeOfficeFigures(history, figures, date);
  const written = writeJSONIfChanged(historyFile, merged.history);
  return { date, figures: figures.length, ...merged, written };
}

function argValue(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : '';
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try {
    if (!process.argv.includes('--write')) {
      console.error('usage: node tools/data/office-figure-history.mjs --write');
      process.exit(2);
    }
    const result = writeOfficeFigureHistory({ date: todayUtc() });
    console.log(
      `Office figure history ${result.date}: ${result.figures} office(s), `
      + `${result.added} added, ${result.updated} updated, ${result.history.entries.length} total.`,
    );
    if (!result.written) console.log('No change; the same-day entries already match the published figures.');
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
