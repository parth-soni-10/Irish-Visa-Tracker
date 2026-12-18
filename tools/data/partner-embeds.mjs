#!/usr/bin/env node
/**
 * Validate the opt-in partner directory.
 *
 *   node tools/data/partner-embeds.mjs          # check
 *   node tools/data/partner-embeds.mjs --write  # sort and normalise
 *
 * An entry is a public page URL, a display name and a type. No person, email or
 * private contact is stored, and a listing is not an endorsement.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeJSONIfChanged } from '../build/write-json.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FILE = path.join(ROOT, 'data', 'partner-embeds.json');
const TYPES = new Set(['university', 'adviser', 'community', 'media']);

export function validatePartners(data) {
  const issues = [];
  const partners = Array.isArray(data && data.partners) ? data.partners : null;
  if (!partners) return { ok: false, issues: ['partners must be an array'] };
  const seen = new Set();
  partners.forEach((partner, index) => {
    if (!partner || typeof partner !== 'object') {
      issues.push(`entry ${index} is not an object`);
      return;
    }
    if (!String(partner.name || '').trim()) issues.push(`entry ${index} has no name`);
    if (!TYPES.has(partner.type)) issues.push(`entry ${index} has an unknown type`);
    let url;
    try { url = new URL(String(partner.url || '')); } catch { url = null; }
    if (!url || url.protocol !== 'https:') issues.push(`entry ${index} needs an https URL`);
    else if (seen.has(url.href)) issues.push(`entry ${index} duplicates ${url.href}`);
    else seen.add(url.href);
    for (const key of ['email', 'contact', 'person']) {
      if (partner[key]) issues.push(`entry ${index} must not store ${key}`);
    }
  });
  return { ok: issues.length === 0, issues };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  const report = validatePartners(data);
  if (!report.ok) {
    for (const issue of report.issues) console.error(`FAIL ${issue}`);
    process.exit(1);
  }
  if (process.argv.includes('--write')) {
    data.partners.sort((a, b) => String(a.name).localeCompare(String(b.name)));
    writeJSONIfChanged(FILE, data);
  }
  console.log(`Partner directory: ${data.partners.length} entr${data.partners.length === 1 ? 'y' : 'ies'}, valid.`);
}
