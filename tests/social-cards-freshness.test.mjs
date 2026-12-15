import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import {
  CARD_FIGURES_KEYWORD,
  buildSocialCards,
  embedOfficeFigures,
  loadCanvasFactory,
  officeCardFigures,
  readCardFigures,
} from '../tools/build/social-cards.mjs';
import { readTextChunk } from '../tools/lib/png-text.mjs';
import { compareCardFigures, describeFailure } from '../tools/qa/verify-social-cards.mjs';

// A valid 1×1 PNG. The figures are compared, not the pixels, so a fixture card
// keeps the test independent of the host's fonts.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

const ROOT = new URL('../', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('data/data_manifest.json', ROOT), 'utf8'));
const offices = manifest.offices.filter((office) => office?.slug);
const target = offices[0];

function cardFrom(office) {
  return {
    slug: office.slug,
    name: office.name,
    file: `office-${office.slug}.png`,
    figures: readCardFigures(embedOfficeFigures(PNG, office)),
    missing: false,
  };
}

test('a share card that matches the figures the site serves passes', () => {
  const cards = offices.map(cardFrom);
  assert.deepEqual(compareCardFigures(cards, offices), []);

  const recorded = cards[0].figures;
  assert.equal(recorded.office, target.slug);
  assert.equal(recorded.report_date, target.report_date);
  assert.equal(recorded.decisions, Number(target.decisions));
  assert.equal(recorded.approved, Number(target.approved));
  assert.equal(recorded.refused, Number(target.refused));
});

test('a share card built from older figures fails and names the office and the figure', () => {
  const older = {
    ...target,
    report_date: '2026-01-01',
    decisions: Number(target.decisions) - 12,
  };
  const failure = compareCardFigures([cardFrom(older)], [target]);

  assert.equal(failure.length, 1);
  assert.equal(failure[0].slug, target.slug);
  assert.equal(failure[0].name, target.name);

  const line = describeFailure(failure[0]);
  assert.match(line, new RegExp(`${target.name} \\(office-${target.slug}\\.png\\)`));
  assert.ok(line.includes('report date 2026-01-01 on the card'), line);
  assert.ok(line.includes(`${target.report_date} on the site`), line);
  assert.ok(line.includes('decisions'), line);
  assert.ok(line.includes((Number(target.decisions) - 12).toLocaleString('en-IE')), line);
  assert.ok(line.includes(Number(target.decisions).toLocaleString('en-IE')), line);
});

test('the recorded figures are a PNG text chunk and leave the image decodable', () => {
  const card = embedOfficeFigures(PNG, target);
  assert.equal(readTextChunk(card, CARD_FIGURES_KEYWORD), JSON.stringify(officeCardFigures(target)));
  const chunks = [];
  let offset = 8;
  while (offset < card.length) {
    const length = card.readUInt32BE(offset);
    chunks.push(card.subarray(offset + 4, offset + 8).toString('latin1'));
    offset += 12 + length;
  }
  assert.equal(chunks.at(-1), 'IEND');
  assert.equal(chunks.at(-2), 'tEXt');
  assert.deepEqual(card.subarray(0, 8), PNG.subarray(0, 8));
});

test('every committed office card records the figures the site serves', () => {
  // The check the data refresh job runs, on the files the deploy serves: a card
  // left behind by a data change carries older figures and fails here.
  for (const office of offices) {
    const png = readFileSync(new URL(`assets/social/office-${office.slug}.png`, ROOT));
    const failure = compareCardFigures(
      [{ slug: office.slug, name: office.name, file: `office-${office.slug}.png`, figures: readCardFigures(png) }],
      [office],
    );
    assert.deepEqual(failure, [], `assets/social/office-${office.slug}.png`);
  }
});

test('a card that records no figures fails with the office named', () => {
  const failure = compareCardFigures([{ slug: target.slug, name: target.name, file: `office-${target.slug}.png`, figures: null }], [target]);
  assert.equal(failure.length, 1);
  assert.match(describeFailure(failure[0]), new RegExp(target.name));
  assert.match(describeFailure(failure[0]), /no recorded figures/);
});

test('a missing canvas names the package instead of skipping cards', async () => {
  assert.throws(
    () => loadCanvasFactory(() => { throw new Error("Cannot find module 'canvas'"); }),
    /cannot draw social cards: the canvas package is missing or could not be loaded \(Cannot find module 'canvas'\)/,
  );
  const outDir = path.join(os.tmpdir(), `iv-social-missing-${process.pid}`);
  await assert.rejects(
    () => buildSocialCards({
      outDir,
      force: true,
      getCanvasFactory: () => loadCanvasFactory(() => { throw new Error("Cannot find module 'canvas'"); }),
    }),
    /canvas package is missing/,
  );
  rmSync(outDir, { recursive: true, force: true });
});
