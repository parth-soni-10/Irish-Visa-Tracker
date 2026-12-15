#!/usr/bin/env node
/**
 * Build a Wikidata proposal for the dataset.
 *
 * This does not edit Wikidata. It turns the public dataset identity and the
 * manifest into a small, reviewable statement list so a human can decide
 * whether the item is notable, then add it with a conflict-of-interest note and
 * the official sources. Every QID below is a candidate to confirm before use.
 *
 *   node tools/data/wikidata-proposal.mjs --write
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { SITE_ORIGIN } from '../build/site-config.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'data', 'wikidata-proposal.json');

const readJson = (file, fallback) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
};

export function buildWikidataProposal({ root = ROOT } = {}) {
  const identity = readJson(path.join(root, 'data', 'dataset-identity.json'), {});
  const manifest = readJson(path.join(root, 'data', 'data_manifest.json'), { offices: [] });
  const latest = (manifest.offices || [])
    .map((office) => String(office.report_date || '').slice(0, 10))
    .filter(Boolean)
    .sort()
    .at(-1) || null;

  const statements = [
    {
      property: 'P31',
      propertyLabel: 'instance of',
      value: 'Q1172284',
      valueLabel: 'dataset',
      source: 'https://www.wikidata.org/wiki/Q1172284',
    },
    {
      property: 'P1476',
      propertyLabel: 'title',
      value: identity.title || 'Irish Visa Decision Tracker',
      source: `${SITE_ORIGIN}/data-study`,
    },
    {
      property: 'P856',
      propertyLabel: 'official website',
      value: identity.citationUrl || `${SITE_ORIGIN}/data`,
      source: `${SITE_ORIGIN}/data`,
    },
    {
      property: 'P17',
      propertyLabel: 'country',
      value: 'Q27',
      valueLabel: 'Ireland',
      source: 'https://www.wikidata.org/wiki/Q27',
    },
    {
      property: 'P407',
      propertyLabel: 'language of work or name',
      value: 'Q1860',
      valueLabel: 'English',
      source: 'https://www.wikidata.org/wiki/Q1860',
    },
    ...(latest ? [{
      property: 'P577',
      propertyLabel: 'publication date',
      value: latest,
      source: `${SITE_ORIGIN}/data/data_manifest.json`,
    }] : []),
  ];

  return {
    generated_at: '',
    status: 'proposal',
    note: 'No Wikidata edit has been made. Confirm notability, every QID and the conflict-of-interest disclosure before adding the item.',
    item: {
      label: identity.title || 'Irish Visa Decision Tracker',
      description: 'Independent dataset of published Irish visa decisions by office',
      aliases: ['Irish Visa Decision Tracker'],
    },
    statements,
    identifiers: {
      doi: identity.doi || null,
      doiUrl: identity.doiUrl || null,
    },
    sources: [
      `${SITE_ORIGIN}/data`,
      `${SITE_ORIGIN}/data-study`,
      `${SITE_ORIGIN}/methodology`,
      ...((manifest.offices || []).map((office) => office.source_url).filter(Boolean)),
    ],
    openQuestions: [
      'Does the dataset meet Wikidata notability, or should it be used only as a reference/source?',
      'Which licence item matches the data reuse terms (the code is MIT; the data is attributed reuse)?',
      'Should the item be a dataset or a website?',
    ],
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const payload = buildWikidataProposal();
  const previous = readJson(OUT, null);
  const unchanged = previous && previous.generated_at &&
    JSON.stringify({ ...previous, generated_at: '' }) === JSON.stringify({ ...payload, generated_at: '' });
  payload.generated_at = unchanged ? previous.generated_at : new Date().toISOString();
  if (process.argv.includes('--write')) fs.writeFileSync(OUT, JSON.stringify(payload, null, 2) + '\n');
  console.log(`Wikidata proposal: ${payload.statements.length} statement(s), status ${payload.status}.`);
}
