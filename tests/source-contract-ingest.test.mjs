import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { assertAcceptedSourceType, ingestOffice } from '../tools/data/scrape-embassies.mjs';

// The scraper chooses its parser from the served file type. A type no accepted
// contract covers is a review gate, not a refresh: ingesting it would publish
// rows parsed by guesswork under a manifest that data/source-contracts.json no
// longer describes, and the required suite then blocks every office's data.

const BEIJING = {
  name: 'Beijing',
  page: 'https://example.test/beijing/visa-decisions/',
  kind: 'cumulative',
  official: 'Embassy of Ireland, Beijing',
};

const PDF_PAGE =
  '<html><body>' +
  '<a href="/files/Beijing_Visa_Decisions_01_January_to_02_December_2026.pdf">' +
  'Beijing Visa Decisions 01 January to 02 December 2026</a>' +
  '</body></html>';

function scratch({ contract } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'source-contract-ingest-'));
  const dataDir = path.join(root, 'data');
  fs.mkdirSync(path.join(dataDir, 'reports'), { recursive: true });
  if (contract) {
    fs.writeFileSync(
      path.join(dataDir, 'source-contracts.json'),
      JSON.stringify({ generated_at: '2026-12-05T00:00:00.000Z', offices: contract }),
    );
  }
  return { root, dataDir };
}

function context(state) {
  return {
    dataDir: state.dataDir,
    manifest: { generated_at: null, offices: [] },
    reportIndex: { offices: {} },
    manifestBySlug: new Map(),
    fetchPage: async () => ({ text: async () => PDF_PAGE }),
    // Reaching the fetch proves the contract check passed; the PDF itself is
    // irrelevant to what this file tests.
    fetchFile: async (url) => {
      throw new Error(`unexpected file request: ${url}`);
    },
  };
}

test('the accepted file type is the one the office contract declares', () => {
  const contracts = {
    offices: {
      beijing: { file_extension: '.ODS' },
      dublin: { file_extension: null },
    },
  };
  assert.doesNotThrow(() => assertAcceptedSourceType({
    slug: 'beijing',
    sourceFile: 'https://example.test/files/decisions.ods',
    contracts,
  }));
  assert.throws(
    () => assertAcceptedSourceType({
      slug: 'beijing',
      sourceFile: 'https://example.test/files/decisions.pdf',
      contracts,
    }),
    /source contract: beijing now serves \.pdf but the accepted contract is \.ods/,
  );
  assert.doesNotThrow(() => assertAcceptedSourceType({
    slug: 'dublin',
    sourceFile: 'https://example.test/visa-decisions/',
    contracts,
  }), 'a page office has no file type to compare');
  assert.doesNotThrow(() => assertAcceptedSourceType({
    slug: 'abu-dhabi',
    sourceFile: 'https://example.test/files/decisions.pdf',
    contracts,
  }), 'a missing baseline is the probe\'s failure, not a reason to stop the scrape');
});

test('a file type no accepted contract covers is refused before it is fetched', async () => {
  const state = scratch({
    contract: {
      beijing: {
        file_extension: '.ods',
        content_type: 'application/vnd.oasis.opendocument.spreadsheet',
      },
    },
  });
  const ctx = context(state);
  try {
    await assert.rejects(
      () => ingestOffice('beijing', BEIJING, ctx),
      (error) => {
        assert.match(error.message, /source contract: beijing now serves \.pdf but the accepted contract is \.ods/);
        assert.match(error.message, /source-contract-probe\.mjs --accept --office beijing/);
        assert.match(error.message, /next scrape ingests the new type/);
        assert.doesNotMatch(error.message, /HTTP 403|Cloudflare challenge|Internet Archive/,
          'a transition is a review failure, not an upstream block');
        return true;
      },
    );
    assert.equal(
      fs.existsSync(path.join(state.dataDir, 'embassy-beijing.json')),
      false,
      'no snapshot is written for a file type nobody has reviewed',
    );
    assert.equal(ctx.manifestBySlug.size, 0, 'the manifest keeps its previous entry');
  } finally {
    fs.rmSync(state.root, { recursive: true, force: true });
  }
});

test('the accepted file type is still ingested', async () => {
  const state = scratch({ contract: { beijing: { file_extension: '.pdf' } } });
  try {
    await assert.rejects(
      () => ingestOffice('beijing', BEIJING, context(state)),
      /unexpected file request/,
      'matching the accepted type must reach the download, not the contract gate',
    );
  } finally {
    fs.rmSync(state.root, { recursive: true, force: true });
  }
});
