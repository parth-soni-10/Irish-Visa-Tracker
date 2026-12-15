#!/usr/bin/env node
/**
 * Country landing pages, only where the data actually differs.
 *
 * No office decision file prints nationality per application, so a country page
 * built from the tracker would be a template with an invented story. This gate
 * emits a page only when an official per-country aggregate exists at
 * `data/country-coverage.json` and has at least MIN_SAMPLES rows for a country.
 * The synthetic training set is deliberately ignored.
 *
 *   node tools/build/country-pages.mjs --write
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeJSONIfChanged } from './write-json.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'data', 'country-pages.json');
export const MIN_SAMPLES = 50;

const readJson = (file, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
};

const slugify = (value) => String(value || '')
  .toLowerCase()
  .replace(/&/g, ' and ')
  .replace(/[^a-z0-9]+/g, '-')
  .replace(/^-+|-+$/g, '');

export function buildCountryPages({ root = ROOT } = {}) {
  // Only a per-country official aggregate can justify a page. The tracker has
  // none today, so the honest output is an explicit empty list.
  const coverage = readJson(path.join(root, 'data', 'country-coverage.json'), { countries: [] });
  const countries = Array.isArray(coverage.countries) ? coverage.countries : [];
  const pages = [];
  for (const entry of countries) {
    if (!entry || !entry.country || !Number.isFinite(Number(entry.decisions))) continue;
    const decisions = Number(entry.decisions);
    if (decisions < MIN_SAMPLES) continue;
    const approved = Number(entry.approved) || 0;
    const refused = Number(entry.refused) || 0;
    pages.push({
      country: entry.country,
      slug: slugify(entry.country),
      route: '/countries/' + slugify(entry.country),
      decisions,
      approved,
      refused,
      approval_rate: decisions ? Math.round((approved / decisions) * 1000) / 10 : null,
    });
  }
  const payload = {
    generated_at: '',
    minimum_samples: MIN_SAMPLES,
    source: 'official per-country aggregate',
    pages,
    reason: pages.length
      ? 'Emitted only for countries with at least the minimum official sample.'
      : 'No official per-country aggregate exists. Office decision files do not print nationality, so a country page would repeat a template rather than describe different data.',
  };
  const previous = readJson(OUT, null);
  const unchanged = previous && previous.generated_at &&
    JSON.stringify({ ...previous, generated_at: '' }) === JSON.stringify({ ...payload, generated_at: '' });
  payload.generated_at = unchanged ? previous.generated_at : new Date().toISOString();
  return payload;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const payload = buildCountryPages();
  if (process.argv.includes('--write')) {
    writeJSONIfChanged(OUT, payload);
  }
  console.log(`Country pages: ${payload.pages.length} (minimum ${MIN_SAMPLES} official rows).`);
}
