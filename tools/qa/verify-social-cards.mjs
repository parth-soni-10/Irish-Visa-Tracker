#!/usr/bin/env node
/**
 * Do the committed share cards show the figures the site serves?
 *
 * The office cards are PNGs built by `npm run social:cards` and committed; the
 * deploy copies the committed files. Each card records the figures it was
 * drawn from (see png-text.mjs), so a card that predates a data change can be
 * found by comparing that record with data/data_manifest.json, which is the
 * same source the office pages read. The check names the office and each figure
 * that differs, so a stale image cannot ship quietly.
 *
 *   node tools/qa/verify-social-cards.mjs
 *   node tools/qa/verify-social-cards.mjs --cards assets/social --manifest data/data_manifest.json
 *
 * Exit 0 when every card agrees, 1 when one does not, 2 when the input is
 * missing or unreadable.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { readCardFigures } from '../build/social-cards.mjs';
import { MANIFEST_FILE } from '../data/office-figure-history.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const CARDS_DIR = 'assets/social';

/** The figures a card must agree with, and how to name each one. */
export const CARD_FIGURES = [
  { field: 'report_date', label: 'report date' },
  { field: 'decisions', label: 'decisions' },
  { field: 'approved', label: 'approved' },
  { field: 'refused', label: 'refused' },
];

function comparable(field, value) {
  if (field === 'report_date') return String(value ?? '').slice(0, 10);
  if (value == null || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

/**
 * Compare cards with the figures the site serves.
 *
 * `cards` is what each card records: `{ slug, file, figures }`, where `figures`
 * is null for a card that records none (or a missing file). `offices` is the
 * manifest's office list. Returns one entry per card that disagrees.
 */
export function compareCardFigures(cards, offices) {
  const byOffice = new Map((offices || []).filter((office) => office?.slug).map((office) => [office.slug, office]));
  const failures = [];

  for (const card of cards || []) {
    const slug = card?.slug;
    const office = byOffice.get(slug);
    const name = office?.name || card?.name || slug || 'unknown office';
    const file = card?.file || `office-${slug}.png`;
    if (!office) {
      failures.push({
        slug,
        name,
        file,
        missing: false,
        differences: [{ field: 'office', label: 'office', card: 'not in the manifest', site: 'listed or removed' }],
      });
      continue;
    }
    if (!card.figures) {
      failures.push({
        slug,
        name,
        file,
        missing: card.missing === true,
        differences: [{
          field: 'figures',
          label: 'figures',
          card: card.missing ? 'file is missing' : 'no recorded figures',
          site: `${office.report_date} with ${Number(office.decisions).toLocaleString('en-IE')} decisions`,
        }],
      });
      continue;
    }
    const differences = [];
    for (const { field, label } of CARD_FIGURES) {
      const cardValue = comparable(field, card.figures[field]);
      const siteValue = comparable(field, office[field]);
      if (cardValue !== siteValue) differences.push({ field, label, card: cardValue, site: siteValue });
    }
    if (differences.length) failures.push({ slug, name, file, missing: false, differences });
  }
  return failures;
}

function show(field, value) {
  if (value == null) return 'missing';
  if (field === 'decisions' || field === 'approved' || field === 'refused') {
    return Number(value).toLocaleString('en-IE');
  }
  return String(value);
}

/** One line that names the office and every figure that differs. */
export function describeFailure(failure) {
  const parts = (failure.differences || []).map((difference) => {
    if (difference.field === 'office') {
      return 'the card is not for an office in the manifest';
    }
    if (difference.field === 'figures') {
      return `${difference.card}; the site serves ${difference.site}`;
    }
    return `${difference.label} ${show(difference.field, difference.card)} on the card, `
      + `${show(difference.field, difference.site)} on the site`;
  });
  return `Share card for ${failure.name} (${failure.file}) is stale: ${parts.join('; ')}.`;
}

/**
 * Read the committed cards and compare them with the manifest.
 * `root` is the repository root; tests point it at a fixture.
 */
export function verifySocialCards({ root = ROOT, cardsDir, manifestPath } = {}) {
  const cardRoot = cardsDir ? path.resolve(cardsDir) : path.join(root, ...CARDS_DIR.split('/'));
  const manifestFile = manifestPath
    ? path.resolve(manifestPath)
    : path.join(root, ...MANIFEST_FILE.split('/'));
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  const offices = (manifest.offices || []).filter((office) => office?.slug);
  const cards = offices.map((office) => {
    const file = `office-${office.slug}.png`;
    const full = path.join(cardRoot, file);
    if (!fs.existsSync(full)) return { slug: office.slug, name: office.name, file, figures: null, missing: true };
    return {
      slug: office.slug,
      name: office.name,
      file,
      figures: readCardFigures(fs.readFileSync(full)),
      missing: false,
    };
  });
  const failures = compareCardFigures(cards, offices);
  return { checked: cards.length, cards, failures, cardsDir: cardRoot, manifestFile };
}

function argValue(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : '';
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const report = verifySocialCards({
      cardsDir: argValue('--cards') || undefined,
      manifestPath: argValue('--manifest') || undefined,
    });
    if (!report.failures.length) {
      console.log(`Share cards: ${report.checked} office card(s) match the figures the site serves.`);
    } else {
      for (const failure of report.failures) console.error(`::error::${describeFailure(failure)}`);
      console.error(
        `Share cards: ${report.failures.length} of ${report.checked} office card(s) do not match `
          + `${path.relative(ROOT, report.manifestFile)}. Run \`npm run social:cards\` and commit the result.`,
      );
      process.exitCode = 1;
    }
  } catch (error) {
    console.error(`::error::Could not check the share cards: ${error.message}`);
    process.exitCode = 2;
  }
}
