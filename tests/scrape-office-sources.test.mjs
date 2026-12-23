import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  DUBLIN_FULL_TABLE_FLOOR,
  fetchArchivedPage,
  fetchDublinViaZenrows,
  findDublinAjaxUrl,
  ingestIrpQueue,
  ingestOffice,
  parseDublin,
  renderPageWithBrowser,
  resolveSavedPage,
  savePageNow,
  validateOfficeSource,
  validateZenrowsDublinRows,
  zenrowsApiKey,
} from '../tools/data/scrape-embassies.mjs';

/**
 * Minimal text-layer PDF fixture, the same shape the real weekly and
 * cumulative reports use: a period sentence followed by "number decision"
 * lines, which is what PDFParse hands back for both.
 */
function fixturePdf({ periodStart, periodEnd, rows }) {
  const lines = [
    'Application Decisions',
    `Decisions for period from ${periodStart} to ${periodEnd}`,
    'Application Number Decision',
    ...rows.map(([number, decision]) => `${number} ${decision}`)
  ];
  const text = lines.map((line) => `(${line}) Tj T*`).join('\n');
  const stream = `BT\n/F1 10 Tf\n72 720 Td\n12 TL\n${text}\nET\n`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}endstream`
  ];
  const header = '%PDF-1.4\n';
  let body = '';
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(header + body));
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(header + body);
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let index = 1; index <= objects.length; index++) {
    xref += `${String(offsets[index]).padStart(10, '0')} 00000 n \n`;
  }
  return Buffer.from(
    header +
      body +
      xref +
      `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  );
}

function rows(count, start = 40000000) {
  return Array.from({ length: count }, (_, index) => [
    String(start + index),
    index % 2 === 0 ? 'Approved' : 'Refused'
  ]);
}

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'irish-visa-office-sources-'));
  const dataDir = path.join(dir, 'data');
  fs.mkdirSync(path.join(dataDir, 'reports'), { recursive: true });
  return {
    dir,
    dataDir,
    manifest: { generated_at: null, offices: [] },
    reportIndex: { offices: {} },
    manifestBySlug: new Map()
  };
}

function context(state, html, files) {
  return {
    dataDir: state.dataDir,
    manifest: state.manifest,
    reportIndex: state.reportIndex,
    manifestBySlug: state.manifestBySlug,
    fetchPage: async () => ({ text: async () => html }),
    fetchFile: async (url) => {
      if (!files[url]) throw new Error(`unexpected file request: ${url}`);
      return files[url];
    }
  };
}

const BEIJING = {
  name: 'Beijing',
  page: 'https://example.test/beijing/visa-decisions/',
  kind: 'cumulative',
  official: 'Embassy of Ireland, Beijing'
};

test('office source canary refuses a thin or regressed file', () => {
  const base = {
    slug: 'abuja',
    config: { kind: 'pdf', minRows: 10, requiredMarkers: ['Decisions for period', 'Approved'] },
    text: 'Decisions for period from 01/11/2026 to 07/11/2026\nApproved',
    rows: Array.from({ length: 10 }, (_, index) => ({ number: String(40000000 + index), decision: 'Approved' })),
    reportDate: '2026-11-07',
    previous: { report_date: '2026-11-01' },
  };
  validateOfficeSource(base);
  assert.throws(() => validateOfficeSource({ ...base, rows: base.rows.slice(0, 3) }), /source shape/);
  assert.throws(() => validateOfficeSource({ ...base, text: 'no marker here' }), /missing marker/);
  assert.throws(
    () => validateOfficeSource({ ...base, reportDate: '2026-10-31' }),
    /precedes stored/
  );
});

const ABUJA = {
  name: 'Abuja',
  page: 'https://example.test/abuja/weekly-decision-reports/',
  kind: 'pdf',
  preserveHistory: true,
  probeCandidates: true,
  official: 'Embassy of Ireland, Abuja'
};

test("Beijing ingests the cumulative PDF it switched to from ODS (+2 more)", async () => {
  await (async () => {
  const state = setup();
  const pdfUrl = 'https://example.test/files/Beijing_Visa_Decisions_01_January_to_22_November_2026.pdf';
  const html =
    `<html><body><a href="/files/Beijing_Visa_Decisions_01_January_to_22_November_2026.pdf">` +
    'Beijing Visa Decisions 01 January to 22 November 2026</a></body></html>';
  const files = {
    [pdfUrl]: fixturePdf({ periodStart: '01/01/2026', periodEnd: '22/11/2026', rows: rows(12) })
  };

  try {
    const summary = await ingestOffice('beijing', BEIJING, context(state, html, files));

    assert.equal(summary.status, 'official');
    assert.equal(summary.report_date, '2026-11-22', 'report date comes from the PDF period');
    assert.equal(summary.decisions, 12);
    assert.match(summary.source_file, /\.pdf$/);

    const stored = JSON.parse(fs.readFileSync(path.join(state.dataDir, 'embassy-beijing.json'), 'utf8'));
    assert.equal(stored.decisions.length, 12);
    assert.equal(stored.decisions[0].date, '2026-11-22');
    assert.equal(stored.data_status, 'official');
  } finally {
    fs.rmSync(state.dir, { recursive: true, force: true });
  }
})();
  await (async () => {
  const state = setup();
  const html =
    '<html><body>' +
    '<a href="/files/beijing.pdf">Beijing Visa Decisions 22 November 2026</a>' +
    '<a href="/files/beijing.xlsx">Beijing Visa Decisions spreadsheet</a>' +
    '</body></html>';
  const files = {
    'https://example.test/files/beijing.pdf': fixturePdf({
      periodStart: '01/01/2026',
      periodEnd: '22/11/2026',
      rows: rows(12)
    })
  };

  try {
    // The spreadsheet is chosen, so the ingest fails on the fixture's missing
    // xlsx rather than silently falling back to the PDF.
    await assert.rejects(
      () => ingestOffice('beijing', BEIJING, context(state, html, files)),
      /unexpected file request: .*beijing\.xlsx/
    );
  } finally {
    fs.rmSync(state.dir, { recursive: true, force: true });
  }
})();
  await (async () => {
  const state = setup();
  const newerLabelUrl = 'https://example.test/5331/decision_01_to_07_novem.pdf';
  const otherUrl = 'https://example.test/5336/decision_01_to_07_novem_QqUA2e5.pdf';
  const html =
    '<html><body>' +
    `<a href="/5331/decision_01_to_07_novem.pdf">Abuja Visa Decisions 08 November to 14 November 2026</a>` +
    `<a href="/5336/decision_01_to_07_novem_QqUA2e5.pdf">Abuja Visa Decisions 01 November to 07 November 2026</a>` +
    '</body></html>';
  // Both uploads contain the 01-07 November week, exactly as the office
  // published them in November 2026.
  const week = fixturePdf({ periodStart: '01/11/2026', periodEnd: '07/11/2026', rows: rows(11) });
  const files = { [newerLabelUrl]: week, [otherUrl]: week };

  try {
    const summary = await ingestOffice('abuja', ABUJA, context(state, html, files));

    assert.equal(summary.report_date, '2026-11-07', 'the file period wins over the label');
    assert.equal(summary.decisions, 11);
    assert.match(summary.note, /labelled up to 2026-11-14/);
    assert.match(summary.note, /covers up to 2026-11-07/);
    assert.equal(summary.status, 'official');
  } finally {
    fs.rmSync(state.dir, { recursive: true, force: true });
  }
})();
  await (async () => {
  const state = setup();
  const url = 'https://example.test/abuja/week.pdf';
  const html = `<html><body><a href="/abuja/week.pdf">Abuja Visa Decisions 01 November to 07 November 2026</a></body></html>`;
  const files = { [url]: fixturePdf({ periodStart: '01/11/2026', periodEnd: '07/11/2026', rows: rows(11) }) };
  try {
    const first = await ingestOffice('abuja', ABUJA, context(state, html, files));
    const firstBytes = fs.readFileSync(path.join(state.dataDir, 'embassy-abuja.json'));
    const second = await ingestOffice('abuja', ABUJA, context(state, html, files));
    const secondBytes = fs.readFileSync(path.join(state.dataDir, 'embassy-abuja.json'));
    assert.deepEqual(secondBytes, firstBytes, 'a repeat ingest rewrote the office snapshot');
    assert.equal(second.fetched_at, first.fetched_at, 'a repeat ingest churned fetched_at');
    assert.equal(second.decisions, first.decisions);
  } finally {
    fs.rmSync(state.dir, { recursive: true, force: true });
  }
})();
});

test('Abuja picks a later week even when it is not the first link', async () => {
  const state = setup();
  const olderUrl = 'https://example.test/5331/decision_01_to_07_novem.pdf';
  const newerUrl = 'https://example.test/5340/decision_08_to_14_novem.pdf';
  const html =
    '<html><body>' +
    `<a href="/5331/decision_01_to_07_novem.pdf">Abuja Visa Decisions 01 November to 07 November 2026</a>` +
    `<a href="/5340/decision_08_to_14_novem.pdf">Abuja Visa Decisions 08 November to 14 November 2026</a>` +
    '</body></html>';
  const files = {
    [olderUrl]: fixturePdf({ periodStart: '01/11/2026', periodEnd: '07/11/2026', rows: rows(11) }),
    [newerUrl]: fixturePdf({ periodStart: '08/11/2026', periodEnd: '14/11/2026', rows: rows(13, 50000000) })
  };

  try {
    const summary = await ingestOffice('abuja', ABUJA, context(state, html, files));

    assert.equal(summary.report_date, '2026-11-14');
    assert.equal(summary.decisions, 13);
    assert.equal(summary.source_file, newerUrl);
    assert.equal(summary.note, null);
  } finally {
    fs.rmSync(state.dir, { recursive: true, force: true });
  }
});

test('Abuja picks the newest report when it is the fifth link on the page', async () => {
  const state = setup();
  const older = [
    ['/5436/old_22_11_to_29_11.pdf', 'Abuja Visa Decisions 22 November to 29 November 2026', '22/11/2026', '29/11/2026'],
    ['/5382/old_15_11_to_21_11.pdf', 'Abuja Visa Decisions 15 November to 21 November 2026', '15/11/2026', '21/11/2026'],
    ['/5381/old_08_11_to_14_11.pdf', 'Abuja Visa Decisions 08 November to 14 November 2026', '08/11/2026', '14/11/2026'],
    ['/5340/old_01_11_to_07_11.pdf', 'Abuja Visa Decisions 01 November to 07 November 2026', '01/11/2026', '07/11/2026'],
  ];
  const newestUrl = 'https://example.test/5455/Abuja_Visa_Decisions_07_December_to_13_December_2026.pdf';
  const html =
    '<html><body>' +
    older.map(([href, label]) => `<a href="${href}">${label}</a>`).join('') +
    `<a href="/5455/Abuja_Visa_Decisions_07_December_to_13_December_2026.pdf">Abuja Visa Decisions 07 December to 13 December 2026</a>` +
    '</body></html>';
  const files = {};
  for (const [href, , start, end] of older) {
    files[`https://example.test${href}`] = fixturePdf({ periodStart: start, periodEnd: end, rows: rows(11) });
  }
  files[newestUrl] = fixturePdf({ periodStart: '07/12/2026', periodEnd: '13/12/2026', rows: rows(14, 60000000) });

  try {
    const summary = await ingestOffice('abuja', ABUJA, context(state, html, files));

    assert.equal(summary.report_date, '2026-12-13');
    assert.equal(summary.decisions, 14);
    assert.equal(summary.source_file, newestUrl);
  } finally {
    fs.rmSync(state.dir, { recursive: true, force: true });
  }
});

const DUBLIN = {
  name: 'Dublin',
  page: 'https://example.test/dublin/visa-decisions/',
  kind: 'html',
  preserveHistory: true,
  official: 'Immigration Service Delivery, Dublin Visa Office'
};

// The live Dublin table is a rolling page of its newest ten decisions. Fixtures
// carry the same ten rows so a read here is as short as the real page; fewer
// than five rows is a page that did not render.
const DUBLIN_ROWS = [
  ['12345678', 'Approved'],
  ['87654321', 'Refused'],
  ['12345679', 'Approved'],
  ['12345680', 'Refused'],
  ['12345681', 'Approved'],
  ['12345682', 'Refused'],
  ['12345683', 'Approved'],
  ['12345684', 'Refused'],
  ['12345685', 'Approved'],
  ['12345686', 'Refused']
];
const dublinTable = (rows) =>
  '<html><body><table>' +
  '<tr><td>Application Number</td><td>Application Decision</td></tr>' +
  rows.map(([number, decision]) => `<tr><td>${number}</td><td>${decision}</td></tr>`).join('') +
  '</table></body></html>';
const DUBLIN_HTML = dublinTable(DUBLIN_ROWS);
const storedDublinRows = (date) => DUBLIN_ROWS.map(([number, decision]) => ({
  date,
  number,
  decision,
  embassy: 'dublin',
  date_basis: 'fetched'
}));

test('Dublin falls back to a newer archive capture when the live page is blocked', async () => {
  const state = setup();
  fs.writeFileSync(
    path.join(state.dataDir, 'embassy-dublin.json'),
    JSON.stringify({
      decisions: [
        { date: '2026-11-22', number: '11111111', decision: 'Approved', embassy: 'dublin', date_basis: 'fetched' }
      ],
      report_date: '2026-11-22',
      fetched_at: '2026-11-22T15:00:00.000Z'
    })
  );
  const ctx = {
    ...context(state, '', {}),
    fetchPage: async () => {
      throw new Error('HTTP 403 for https://example.test/dublin/visa-decisions/');
    },
    fetchArchivedPage: async () => ({ html: DUBLIN_HTML, capturedAt: '2026-11-29T16:18:33.000Z' })
  };

  try {
    const summary = await ingestOffice('dublin', DUBLIN, ctx);

    assert.equal(summary.status, 'official');
    assert.equal(summary.report_date, '2026-11-29', 'rows are dated by the capture, not the run');
    assert.match(summary.note, /Internet Archive capture from 2026-11-29/);
    assert.equal(summary.decisions, 10);

    const stored = JSON.parse(fs.readFileSync(path.join(state.dataDir, 'embassy-dublin.json'), 'utf8'));
    assert.equal(stored.fetched_at, '2026-11-29T16:18:33.000Z');
    assert.equal(stored.report_date, '2026-11-29');
    assert.equal(stored.data_status, 'official');
    assert.match(stored.note, /HTTP 403/);
    // The 22 November row survives the merge; the new rows carry the capture date.
    assert.equal(stored.decisions.length, 11);
    assert.equal(stored.decisions.filter((row) => row.date === '2026-11-29').length, 10);
  } finally {
    fs.rmSync(state.dir, { recursive: true, force: true });
  }
});

test('Dublin refuses an archive capture older than the stored snapshot', async () => {
  const state = setup();
  fs.writeFileSync(
    path.join(state.dataDir, 'embassy-dublin.json'),
    JSON.stringify({ decisions: [], report_date: '2026-11-30', fetched_at: '2026-11-30T10:19:00.000Z' })
  );
  const ctx = {
    ...context(state, '', {}),
    fetchPage: async () => {
      throw new Error('HTTP 403 for https://example.test/dublin/visa-decisions/');
    },
    fetchArchivedPage: async () => ({ html: DUBLIN_HTML, capturedAt: '2026-11-22T15:26:20.000Z' }),
    savePageNow: async () => {
      throw new Error('Save Page Now refused the capture with HTTP 429 (Retry-After: 120).');
    }
  };

  try {
    await assert.rejects(
      () => ingestOffice('dublin', DUBLIN, ctx),
      /not newer than the stored snapshot \(2026-11-30\).*Save Page Now also failed/
    );
  } finally {
    fs.rmSync(state.dir, { recursive: true, force: true });
  }
});

test('Dublin accepts a later capture on the same report date', async () => {
  const state = setup();
  fs.writeFileSync(
    path.join(state.dataDir, 'embassy-dublin.json'),
    JSON.stringify({
      decisions: [
        { date: '2026-11-30', number: '11111111', decision: 'Approved', embassy: 'dublin', date_basis: 'fetched' }
      ],
      report_date: '2026-11-30',
      fetched_at: '2026-11-30T10:19:00.000Z'
    })
  );
  let saveCalls = 0;
  const ctx = {
    ...context(state, '', {}),
    fetchPage: async () => {
      throw new Error('HTTP 403 for https://example.test/dublin/visa-decisions/');
    },
    fetchArchivedPage: async () => ({ html: DUBLIN_HTML, capturedAt: '2026-11-30T16:18:33.000Z' }),
    savePageNow: async () => {
      saveCalls += 1;
      return { html: DUBLIN_HTML, capturedAt: '2026-12-01T12:00:00.000Z' };
    }
  };

  try {
    const summary = await ingestOffice('dublin', DUBLIN, ctx);

    assert.equal(summary.report_date, '2026-11-30');
    assert.equal(summary.fetched_at, '2026-11-30T16:18:33.000Z');
    assert.equal(saveCalls, 0, 'a later same-date capture is enough');
    const stored = JSON.parse(fs.readFileSync(path.join(state.dataDir, 'embassy-dublin.json'), 'utf8'));
    assert.equal(stored.fetched_at, '2026-11-30T16:18:33.000Z');
  } finally {
    fs.rmSync(state.dir, { recursive: true, force: true });
  }
});

test('an unchanged Dublin snapshot does not add a second report-index date', async () => {
  const state = setup();
  const rows = storedDublinRows('2026-11-30');
  fs.writeFileSync(
    path.join(state.dataDir, 'embassy-dublin.json'),
    JSON.stringify({
      decisions: rows,
      report_date: '2026-11-30',
      fetched_at: '2026-11-30T10:19:32.968Z',
      data_status: 'official'
    })
  );
  state.reportIndex.offices.dublin = [{
    report_date: '2026-11-30',
    fetched_at: '2026-11-30T10:19:32.968Z',
    decisions: 10,
    approved: 5,
    refused: 5,
    source_file: DUBLIN.page,
    checksum: '1234567890abcdef'
  }];
  const ctx = {
    ...context(state, '', {}),
    fetchPage: async () => {
      throw new Error('HTTP 403 for https://example.test/dublin/visa-decisions/');
    },
    fetchArchivedPage: async () => ({ html: DUBLIN_HTML, capturedAt: '2026-12-01T12:00:00.000Z' })
  };

  try {
    const summary = await ingestOffice('dublin', DUBLIN, ctx);

    assert.equal(summary.report_date, '2026-11-30', 'a re-check keeps the published snapshot date');
    assert.equal(state.reportIndex.offices.dublin.length, 1, 'the check created a second report date');
    assert.equal(state.reportIndex.offices.dublin[0].report_date, '2026-11-30');
  } finally {
    fs.rmSync(state.dir, { recursive: true, force: true });
  }
});

test('a live unchanged Dublin read keeps one report-index date', async () => {
  const state = setup();
  const rows = storedDublinRows('2026-11-30');
  fs.writeFileSync(
    path.join(state.dataDir, 'embassy-dublin.json'),
    JSON.stringify({
      decisions: rows,
      report_date: '2026-11-30',
      fetched_at: '2026-11-30T10:19:32.968Z',
      data_status: 'official'
    })
  );
  state.reportIndex.offices.dublin = [{
    report_date: '2026-11-30',
    fetched_at: '2026-11-30T10:19:32.968Z',
    decisions: 10,
    approved: 5,
    refused: 5,
    source_file: DUBLIN.page,
    checksum: '1234567890abcdef'
  }];

  try {
    const summary = await ingestOffice('dublin', DUBLIN, context(state, DUBLIN_HTML, {}));

    assert.equal(summary.report_date, '2026-11-30', 'a live re-check re-dated an unchanged snapshot');
    assert.equal(state.reportIndex.offices.dublin.length, 1, 'the live check created a second report date');
    assert.equal(state.reportIndex.offices.dublin[0].report_date, '2026-11-30');
  } finally {
    fs.rmSync(state.dir, { recursive: true, force: true });
  }
});

test('Dublin requests Save Page Now when the newest archive capture is older', async () => {
  const state = setup();
  fs.writeFileSync(
    path.join(state.dataDir, 'embassy-dublin.json'),
    JSON.stringify({
      decisions: [],
      report_date: '2026-11-30',
      fetched_at: '2026-11-30T10:19:00.000Z'
    })
  );
  let saveCalls = 0;
  const ctx = {
    ...context(state, '', {}),
    fetchPage: async () => {
      throw new Error('HTTP 403 for https://example.test/dublin/visa-decisions/');
    },
    fetchArchivedPage: async () => ({ html: DUBLIN_HTML, capturedAt: '2026-11-29T16:18:33.000Z' }),
    savePageNow: async () => {
      saveCalls += 1;
      return { html: DUBLIN_HTML, capturedAt: '2026-12-01T12:00:00.000Z' };
    }
  };

  try {
    const summary = await ingestOffice('dublin', DUBLIN, ctx);

    assert.equal(saveCalls, 1);
    assert.equal(summary.report_date, '2026-12-01');
    assert.match(summary.note, /Save Page Now capture from 2026-12-01/);
    const stored = JSON.parse(fs.readFileSync(path.join(state.dataDir, 'embassy-dublin.json'), 'utf8'));
    assert.equal(stored.fetched_at, '2026-12-01T12:00:00.000Z');
  } finally {
    fs.rmSync(state.dir, { recursive: true, force: true });
  }
});

test('Dublin refuses an earlier capture on the same report date', async () => {
  const state = setup();
  fs.writeFileSync(
    path.join(state.dataDir, 'embassy-dublin.json'),
    JSON.stringify({
      decisions: [],
      report_date: '2026-11-30',
      fetched_at: '2026-11-30T16:00:00.000Z'
    })
  );
  const ctx = {
    ...context(state, '', {}),
    fetchPage: async () => {
      throw new Error('HTTP 403 for https://example.test/dublin/visa-decisions/');
    },
    fetchArchivedPage: async () => ({ html: DUBLIN_HTML, capturedAt: '2026-11-30T12:00:00.000Z' }),
    savePageNow: async () => {
      throw new Error('Save Page Now refused the capture with HTTP 429.');
    }
  };

  try {
    await assert.rejects(
      () => ingestOffice('dublin', DUBLIN, ctx),
      /not newer than the stored snapshot \(2026-11-30\).*Save Page Now also failed/
    );
  } finally {
    fs.rmSync(state.dir, { recursive: true, force: true });
  }
});

const IRP_HTML =
  '<html><body><table>' +
  '<tr><td>Stamp Category</td><td>Submission Date</td></tr>' +
  '<tr><td>1G</td><td>29/09/2026</td></tr>' +
  '<tr><td>2, 2A, 1A</td><td>25/09/2026</td></tr>' +
  '</table></body></html>';

const IRP_CATEGORIES = [
  { stamp: '1G', received_date: '2026-09-29' },
  { stamp: '2, 2A, 1A', received_date: '2026-09-25' },
];

const IRP_STORED_CATEGORIES = [
  { stamp: '1G', received_date: '2026-09-15' },
  { stamp: '2, 2A, 1A', received_date: '2026-09-10' },
];

function writeStoredIrpQueue(state, overrides = {}) {
  fs.writeFileSync(
    path.join(state.dataDir, 'irp_queues.json'),
    JSON.stringify({
      as_of: '2026-11-30',
      source_url: 'https://example.test/irp-renewal/',
      categories: IRP_STORED_CATEGORIES,
      ...overrides,
    })
  );
}

function irpContext(state, { html = '', fetchPage, fetchArchivedPage, savePageNow } = {}) {
  return {
    dataDir: state.dataDir,
    manifest: state.manifest,
    fetchPage: fetchPage || (async () => ({ text: async () => html })),
    fetchArchivedPage: fetchArchivedPage || (async () => null),
    savePageNow: savePageNow || (async () => {
      throw new Error('unexpected Save Page Now request');
    }),
  };
}

function readStoredIrpQueue(state) {
  return JSON.parse(
    fs.readFileSync(path.join(state.dataDir, 'irp_queues.json'), 'utf8')
  );
}

function blockedIrpContext(state, { archived = null, saved = null } = {}) {
  const calls = { save: 0 };
  const ctx = irpContext(state, {
    fetchPage: async () => {
      throw new Error('HTTP 403 for the IRP renewal queue');
    },
    fetchArchivedPage: async () => {
      return archived;
    },
    savePageNow: async () => {
      calls.save += 1;
      return saved;
    },
  });
  return { ctx, calls };
}

test('IRP queue falls back to a newer archive capture when the live page is blocked', async () => {
  const state = setup();
  writeStoredIrpQueue(state);

  try {
    const { ctx, calls } = blockedIrpContext(state, {
      archived: { html: IRP_HTML, capturedAt: '2026-12-01T08:00:00.000Z' },
    });
    await ingestIrpQueue(ctx);

    assert.equal(calls.save, 0, 'a newer archive capture is enough');
    const stored = readStoredIrpQueue(state);
    assert.equal(stored.as_of, '2026-12-01');
    assert.equal(stored.fetched_at, '2026-12-01T08:00:00.000Z');
    assert.deepEqual(stored.categories, IRP_CATEGORIES);
    assert.equal(state.manifest.irp_queue.as_of, '2026-12-01');
    assert.equal(state.manifest.irp_queue.categories, 2);
  } finally {
    fs.rmSync(state.dir, { recursive: true, force: true });
  }
});

test('IRP queue asks Save Page Now when the newest archive capture is older', async () => {
  const state = setup();
  writeStoredIrpQueue(state);

  try {
    const { ctx, calls } = blockedIrpContext(state, {
      archived: { html: IRP_HTML, capturedAt: '2026-11-22T15:26:20.000Z' },
      saved: { html: IRP_HTML, capturedAt: '2026-12-01T12:00:00.000Z' },
    });
    await ingestIrpQueue(ctx);

    assert.equal(calls.save, 1);
    const stored = readStoredIrpQueue(state);
    assert.equal(stored.as_of, '2026-12-01');
    assert.equal(stored.fetched_at, '2026-12-01T12:00:00.000Z');
    assert.deepEqual(stored.categories, IRP_CATEGORIES);
  } finally {
    fs.rmSync(state.dir, { recursive: true, force: true });
  }
});

test('IRP queue refuses an earlier Save Page Now capture on the same date', async () => {
  const state = setup();
  writeStoredIrpQueue(state, { fetched_at: '2026-11-30T16:00:00.000Z' });
  const before = fs.readFileSync(path.join(state.dataDir, 'irp_queues.json'), 'utf8');

  try {
    const { ctx } = blockedIrpContext(state, {
      archived: { html: IRP_HTML, capturedAt: '2026-11-22T15:26:20.000Z' },
      saved: { html: IRP_HTML, capturedAt: '2026-11-30T12:00:00.000Z' },
    });
    await assert.rejects(
      () => ingestIrpQueue(ctx),
      /not newer than the stored snapshot \(2026-11-30\).*Save Page Now also failed/
    );

    assert.equal(
      fs.readFileSync(path.join(state.dataDir, 'irp_queues.json'), 'utf8'),
      before,
      'a refused capture leaves the stored queue untouched'
    );
  } finally {
    fs.rmSync(state.dir, { recursive: true, force: true });
  }
});

test('IRP queue accepts a later capture on the same report date', async () => {
  const state = setup();
  writeStoredIrpQueue(state, {
    categories: IRP_CATEGORIES,
    fetched_at: '2026-11-30T10:00:00.000Z',
  });

  try {
    const { ctx, calls } = blockedIrpContext(state, {
      archived: { html: IRP_HTML, capturedAt: '2026-11-30T16:18:33.000Z' },
    });
    await ingestIrpQueue(ctx);

    assert.equal(calls.save, 0, 'a later same-date capture is enough');
    const stored = readStoredIrpQueue(state);
    assert.equal(stored.as_of, '2026-11-30');
    assert.equal(
      stored.fetched_at,
      '2026-11-30T16:18:33.000Z',
      'the accepted capture time becomes the next comparison point'
    );
    assert.deepEqual(stored.categories, IRP_CATEGORIES);
  } finally {
    fs.rmSync(state.dir, { recursive: true, force: true });
  }
});

test('IRP queue does not touch the archive when the live page succeeds', async () => {
  const state = setup();
  writeStoredIrpQueue(state, { categories: IRP_CATEGORIES });
  let archiveCalls = 0;
  let saveCalls = 0;

  try {
    await ingestIrpQueue(irpContext(state, {
      html: IRP_HTML,
      fetchArchivedPage: async () => {
        archiveCalls += 1;
        return { html: IRP_HTML, capturedAt: '2026-12-01T08:00:00.000Z' };
      },
      savePageNow: async () => {
        saveCalls += 1;
        return { html: IRP_HTML, capturedAt: '2026-12-01T12:00:00.000Z' };
      },
    }));

    assert.equal(archiveCalls, 0);
    assert.equal(saveCalls, 0);
    const stored = readStoredIrpQueue(state);
    assert.equal(stored.as_of, '2026-11-30', 'an unchanged queue keeps its original as_of');
    assert.deepEqual(stored.categories, IRP_CATEGORIES);
  } finally {
    fs.rmSync(state.dir, { recursive: true, force: true });
  }
});

test('archive lookup picks the newest HTTP 200 capture', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url.includes('cdx/search/cdx')) {
      return {
        ok: true,
        json: async () => [
          ['timestamp', 'statuscode'],
          ['20261122152620', '200'],
          ['20261125120000', '503'],
          ['20261129161833', '200']
        ]
      };
    }
    return { ok: true, text: async () => '<html>archived</html>' };
  };

  const archived = await fetchArchivedPage('https://example.test/page', fetchImpl);

  assert.equal(archived.capturedAt, '2026-11-29T16:18:33.000Z');
  assert.equal(archived.html, '<html>archived</html>');
  assert.equal(calls.length, 2);
  assert.match(calls[1], /20261129161833id_\/https:\/\/example\.test\/page$/);
});

test('archive lookup reports a missing capture as null', async () => {
  const fetchImpl = async () => ({ ok: true, json: async () => [] });
  assert.equal(await fetchArchivedPage('https://example.test/page', fetchImpl), null);
});

test('Save Page Now follows its capture location to the raw archived page', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (calls.length === 1) {
      return {
        ok: true,
        status: 200,
        url: 'https://web.archive.org/web/20261201120000/https://example.test/page',
        headers: new Headers({
          'content-location': '/web/20261201120000/https://example.test/page'
        }),
        text: async () => ''
      };
    }
    return { ok: true, status: 200, text: async () => '<html>saved</html>' };
  };

  const saved = await savePageNow('https://example.test/page', fetchImpl);

  assert.equal(saved.capturedAt, '2026-12-01T12:00:00.000Z');
  assert.equal(saved.html, '<html>saved</html>');
  assert.match(calls[0], /web\.archive\.org\/save\/https:\/\/example\.test\/page$/);
  assert.match(calls[1], /20261201120000id_\/https:\/\/example\.test\/page$/);
});

test('Save Page Now reports a refusal with its status and Retry-After', async () => {
  const fetchImpl = async () => ({
    ok: false,
    status: 429,
    headers: new Headers({ 'retry-after': '120' }),
    text: async () => '<html><title>Wayback Machine</title><script>noisy</script>' +
      '<body>rate limited</body></html>'
  });

  await assert.rejects(() => savePageNow('https://example.test/page', fetchImpl), (error) => {
    assert.match(error.message, /Save Page Now refused the capture with HTTP 429/);
    assert.match(error.message, /Retry-After: 120/);
    assert.match(error.message, /Wayback Machine/);
    assert.match(error.message, /rate limited/);
    assert.doesNotMatch(error.message, /<script|noisy/);
    return true;
  });
});


function browserFixture({ status = 403, headers = { 'cf-mitigated': 'challenge', 'content-type': 'text/html; charset=UTF-8' }, snapshots, html, title }) {
  const calls = { evaluate: 0, waits: 0, networkIdle: 0, close: 0, context: null };
  let index = 0;
  const page = {
    goto: async () => ({
      status: () => status,
      headers: () => headers,
    }),
    evaluate: async () => {
      const snapshot = snapshots[Math.min(index, snapshots.length - 1)];
      index += 1;
      calls.evaluate += 1;
      return snapshot;
    },
    waitForTimeout: async () => { calls.waits += 1; },
    waitForLoadState: async () => { calls.networkIdle += 1; },
    title: async () => title,
    content: async () => html,
  };
  const browser = {
    newContext: async (options) => {
      calls.context = options;
      return { newPage: async () => page };
    },
    close: async () => { calls.close += 1; },
  };
  return { browser, calls, launch: async () => browser };
}

test('Dublin falls back to headless Chromium when the plain fetch is challenged', async () => {
  const state = setup();
  const fake = browserFixture({
    snapshots: [
      { title: 'Just a moment...', body: 'Performing security verification', tables: 0, decisionRows: 0, ready: 'complete' },
      { title: 'Visa Decisions - Immigration Service Delivery', body: 'Application Number Application Decision', tables: 4, decisionRows: 10, ready: 'complete' },
    ],
    html: DUBLIN_HTML,
    title: 'Visa Decisions - Immigration Service Delivery',
  });
  const logs = [];
  let fetchPageCalls = 0;
  const ctx = {
    ...context(state, DUBLIN_HTML, {}),
    fetchPage: async () => {
      fetchPageCalls += 1;
      const error = new Error('HTTP 403 for https://example.test/dublin/visa-decisions/');
      error.status = 403;
      throw error;
    },
    browserPage: (url) => renderPageWithBrowser(url, {
      launch: fake.launch,
      waitMs: 500,
      pollMs: 1,
      settleMs: 0,
      networkIdleMs: 0,
      log: (message) => logs.push(message),
    }),
    fetchArchivedPage: async () => { throw new Error('the archive must not be used'); },
    savePageNow: async () => { throw new Error('Save Page Now must not be used'); },
  };

  try {
    const summary = await ingestOffice('dublin', DUBLIN, ctx);

    assert.equal(summary.status, 'official');
    assert.equal(summary.decisions, 10);
    assert.equal(summary.report_date, new Date().toISOString().slice(0, 10));
    assert.equal(fetchPageCalls, 1, 'the plain HTTP fetch is the first attempt');
    assert.ok(fake.calls.evaluate >= 2, 'the challenge page was polled until the table rendered');
    assert.match(logs[0], /HTTP 403.*cf-mitigated: challenge/);
    assert.equal(fake.calls.close, 1, 'the browser was closed');
    assert.match(fake.calls.context.userAgent, /Chrome\//);
    assert.equal(summary.capture_mode, 'browser');
    assert.match(summary.note, /Headless Chromium render/);
    const stored = JSON.parse(fs.readFileSync(path.join(state.dataDir, 'embassy-dublin.json'), 'utf8'));
    assert.equal(stored.data_status, 'official');
    assert.equal(stored.capture_mode, 'browser');
    assert.equal(stored.decisions.length, 10);
    assert.ok(stored.source_sha256, 'the rendered HTML is archived by SHA-256');
    const artifact = state.dataDir && fs.existsSync(path.join(state.dataDir, 'source-artifacts', 'index.json'));
    assert.ok(artifact, 'the source artifact index was written');
  } finally {
    fs.rmSync(state.dir, { recursive: true, force: true });
  }
});

test('a normal 200 response from Dublin does not open the browser', async () => {
  const state = setup();
  let browserCalls = 0;
  const summary = await ingestOffice('dublin', DUBLIN, {
    ...context(state, DUBLIN_HTML, {}),
    fetchPage: async () => ({ status: 200, text: async () => DUBLIN_HTML }),
    browserPage: async () => {
      browserCalls += 1;
      return { status: 200, text: async () => DUBLIN_HTML };
    },
  });

  try {
    assert.equal(summary.status, 'official');
    assert.equal(summary.decisions, 10);
    assert.equal(browserCalls, 0, 'the browser is only a fallback for a challenged fetch');
    assert.equal(summary.capture_mode, undefined);
  } finally {
    fs.rmSync(state.dir, { recursive: true, force: true });
  }
});

test('a 200 response that is still a challenge page triggers the browser fallback', async () => {
  const state = setup();
  let browserCalls = 0;
  const challengeHtml = '<html><head><title>Just a moment...</title></head><body>Performing security verification</body></html>';
  const summary = await ingestOffice('dublin', DUBLIN, {
    ...context(state, '', {}),
    fetchPage: async () => ({
      status: 200,
      headers: new Headers({ 'cf-mitigated': 'challenge' }),
      text: async () => challengeHtml,
    }),
    browserPage: async () => {
      browserCalls += 1;
      return { status: 200, text: async () => DUBLIN_HTML };
    },
  });

  try {
    assert.equal(browserCalls, 1);
    assert.equal(summary.status, 'official');
    assert.equal(summary.capture_mode, 'browser');
    assert.match(summary.note, /challenge/i);
  } finally {
    fs.rmSync(state.dir, { recursive: true, force: true });
  }
});

test('a page that stays challenged reports the HTTP status and cf-mitigated header', async () => {
  const fake = browserFixture({
    snapshots: [
      { title: 'Just a moment...', body: 'Performing security verification', tables: 0, decisionRows: 0, ready: 'complete' },
    ],
    html: '<html><head><title>Just a moment...</title></head><body>Performing security verification</body></html>',
    title: 'Just a moment...',
  });

  await assert.rejects(
    () => renderPageWithBrowser('https://example.test/dublin/visa-decisions/', {
      launch: fake.launch,
      waitMs: 0,
      pollMs: 1,
      settleMs: 0,
      networkIdleMs: 0,
      log: false,
    }),
    /HTTP 403 Cloudflare challenge.*cf-mitigated: challenge.*did not clear/
  );
  assert.equal(fake.calls.close, 1, 'the browser is closed on failure');
});

test('a challenge-only page from the browser is rejected and keeps the previous snapshot', async () => {
  const state = setup();
  const previousFile = path.join(state.dataDir, 'embassy-dublin.json');
  fs.writeFileSync(
    previousFile,
    JSON.stringify({ decisions: [], report_date: '2026-11-30', fetched_at: '2026-11-30T10:19:00.000Z' })
  );
  const before = fs.readFileSync(previousFile, 'utf8');
  const challengeHtml = '<html><head><title>Just a moment...</title></head><body>Performing security verification</body></html>';

  try {
    await assert.rejects(
      () => ingestOffice('dublin', DUBLIN, {
        ...context(state, '', {}),
        fetchPage: async () => {
          const error = new Error('HTTP 403 for https://example.test/dublin/visa-decisions/');
          error.status = 403;
          throw error;
        },
        browserPage: async () => ({ status: 403, text: async () => challengeHtml }),
        fetchArchivedPage: async () => null,
        savePageNow: async () => { throw new Error('Save Page Now refused the capture with HTTP 403.'); },
      }),
      /HTTP 403.*headless browser: HTTP 403 Cloudflare challenge.*Save Page Now/
    );
    assert.equal(fs.readFileSync(previousFile, 'utf8'), before, 'the challenge page is never stored');
  } finally {
    fs.rmSync(state.dir, { recursive: true, force: true });
  }
});

test('Dublin records both browser and plain-fetch failures before archive fallback', async () => {
  const state = setup();
  fs.writeFileSync(
    path.join(state.dataDir, 'embassy-dublin.json'),
    JSON.stringify({ decisions: [], report_date: '2026-11-22', fetched_at: '2026-11-22T15:00:00.000Z' })
  );
  const summary = await ingestOffice('dublin', DUBLIN, {
    ...context(state, '', {}),
    fetchPage: async () => { throw new Error('HTTP 403 for https://example.test/dublin'); },
    browserPage: async () => {
      throw new Error('HTTP 403 Cloudflare challenge for https://example.test/dublin (cf-mitigated: challenge)');
    },
    fetchArchivedPage: async () => ({ html: DUBLIN_HTML, capturedAt: '2026-12-16T12:00:00.000Z' }),
  });

  try {
    assert.equal(summary.status, 'official');
    assert.match(summary.note, /HTTP 403/);
    assert.match(summary.note, /headless browser: HTTP 403 Cloudflare challenge/);
    assert.match(summary.note, /cf-mitigated: challenge/);
  } finally {
    fs.rmSync(state.dir, { recursive: true, force: true });
  }
});

test('a human-saved Dublin page refreshes the snapshot without any request', async () => {
  const state = setup();
  fs.writeFileSync(
    path.join(state.dataDir, 'embassy-dublin.json'),
    JSON.stringify({
      decisions: [
        { date: '2026-11-22', number: '11111111', decision: 'Approved', embassy: 'dublin', date_basis: 'fetched' }
      ],
      report_date: '2026-11-22',
      fetched_at: '2026-11-22T15:00:00.000Z',
      data_status: 'official'
    })
  );
  const ctx = {
    ...context(state, '', {}),
    fetchPage: async () => {
      throw new Error('a saved page must not make a live request');
    },
    fetchArchivedPage: async () => {
      throw new Error('a saved page must not consult the archive');
    },
    savePageNow: async () => {
      throw new Error('a saved page must not submit a capture');
    },
    savedPage: { html: DUBLIN_HTML, capturedAt: '2026-12-09T10:30:00.000Z' }
  };

  try {
    const summary = await ingestOffice('dublin', DUBLIN, ctx);

    assert.equal(summary.status, 'official');
    assert.equal(summary.report_date, '2026-12-09', 'the saved page is dated by its capture time');
    assert.equal(summary.capture_mode, 'saved-page');
    assert.match(summary.note, /Human-saved copy/);
    assert.match(summary.note, /2026-12-09T10:30:00\.000Z/);
    assert.match(summary.note, /no live request was made/);
    assert.equal(summary.decisions, 10);

    const stored = JSON.parse(fs.readFileSync(path.join(state.dataDir, 'embassy-dublin.json'), 'utf8'));
    assert.equal(stored.report_date, '2026-12-09');
    assert.equal(stored.fetched_at, '2026-12-09T10:30:00.000Z');
    assert.equal(stored.capture_mode, 'saved-page');
    assert.ok(stored.source_sha256, 'the exact saved bytes are archived by checksum');
    // The 22 November row survives the merge; the new rows carry the capture date.
    assert.equal(stored.decisions.length, 11);
    assert.equal(stored.decisions.filter((row) => row.date === '2026-12-09').length, 10);
  } finally {
    fs.rmSync(state.dir, { recursive: true, force: true });
  }
});

test('a saved page older than the snapshot is a no-op', async () => {
  const state = setup();
  const file = path.join(state.dataDir, 'embassy-dublin.json');
  fs.writeFileSync(
    file,
    JSON.stringify({
      decisions: [],
      report_date: '2026-11-30',
      fetched_at: '2026-11-30T10:19:00.000Z',
      data_status: 'official'
    })
  );
  const before = fs.readFileSync(file, 'utf8');

  try {
    const summary = await ingestOffice('dublin', DUBLIN, {
      ...context(state, '', {}),
      savedPage: { html: DUBLIN_HTML, capturedAt: '2026-11-25T10:00:00.000Z' }
    });

    assert.notEqual(summary.status, 'error', 'a stale download is not an outage');
    assert.equal(summary.report_date, '2026-11-30');
    assert.equal(fs.readFileSync(file, 'utf8'), before, 'the snapshot is byte-identical');
  } finally {
    fs.rmSync(state.dir, { recursive: true, force: true });
  }
});

test('a same-day saved page earlier than the stored check is a no-op', async () => {
  const state = setup();
  const file = path.join(state.dataDir, 'embassy-dublin.json');
  fs.writeFileSync(
    file,
    JSON.stringify({
      decisions: [],
      report_date: '2026-12-09',
      fetched_at: '2026-12-09T12:00:00.000Z',
      data_status: 'official'
    })
  );
  const before = fs.readFileSync(file, 'utf8');

  try {
    const summary = await ingestOffice('dublin', DUBLIN, {
      ...context(state, '', {}),
      savedPage: { html: DUBLIN_HTML, capturedAt: '2026-12-09T10:00:00.000Z' }
    });

    assert.notEqual(summary.status, 'error');
    assert.equal(summary.fetched_at, '2026-12-09T12:00:00.000Z');
    assert.equal(fs.readFileSync(file, 'utf8'), before, 'the snapshot is byte-identical');
  } finally {
    fs.rmSync(state.dir, { recursive: true, force: true });
  }
});

test('saved-page arguments require one HTML office, a file and a real capture time', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'irish-visa-saved-page-'));
  const file = path.join(dir, 'visa-decisions.html');
  fs.writeFileSync(file, DUBLIN_HTML);
  const offices = { dublin: DUBLIN, beijing: BEIJING };

  try {
    const resolved = resolveSavedPage({
      slug: 'dublin',
      file,
      capturedAt: '2026-12-09T10:30:00Z',
      offices,
      now: Date.parse('2026-12-10T00:00:00Z')
    });
    assert.equal(resolved.slug, 'dublin');
    assert.equal(resolved.capturedAt, '2026-12-09T10:30:00.000Z');

    assert.throws(
      () => resolveSavedPage({ file, capturedAt: '2026-12-09T10:30:00Z', offices }),
      /needs --office/
    );
    assert.throws(
      () => resolveSavedPage({ slug: 'beijing', file, capturedAt: '2026-12-09T10:30:00Z', offices }),
      /HTML-table offices/
    );
    assert.throws(
      () => resolveSavedPage({ slug: 'dublin', file, offices }),
      /needs --captured-at/
    );
    assert.throws(
      () => resolveSavedPage({ slug: 'dublin', file, capturedAt: 'not-a-date', offices }),
      /not a valid timestamp/
    );
    assert.throws(
      () => resolveSavedPage({
        slug: 'dublin',
        file,
        capturedAt: '2026-12-11T00:00:00Z',
        offices,
        now: Date.parse('2026-12-10T00:00:00Z')
      }),
      /in the future/
    );
    assert.throws(
      () => resolveSavedPage({ slug: 'dublin', file: path.join(dir, 'missing.html'), capturedAt: '2026-12-09T10:30:00Z', offices }),
      /not found/
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});


test('re-ingesting the same saved page is a no-op, not an outage', async () => {
  const state = setup();
  const snapshot = {
    decisions: [
      { date: '2026-12-05', number: '12345678', decision: 'Approved', embassy: 'dublin', date_basis: 'fetched' },
      { date: '2026-12-05', number: '87654321', decision: 'Refused', embassy: 'dublin', date_basis: 'fetched' }
    ],
    report_date: '2026-12-05',
    fetched_at: '2026-12-05T10:30:00.000Z',
    data_status: 'official',
    capture_mode: 'saved-page',
    note: 'Human-saved copy, captured 2026-12-05T10:30:00.000Z; no live request was made.'
  };
  const file = path.join(state.dataDir, 'embassy-dublin.json');
  fs.writeFileSync(file, JSON.stringify(snapshot));
  const before = fs.readFileSync(file, 'utf8');

  try {
    const summary = await ingestOffice('dublin', DUBLIN, {
      ...context(state, '', {}),
      fetchPage: async () => {
        throw new Error('a no-op must not make a live request');
      },
      savedPage: { html: DUBLIN_HTML, capturedAt: '2026-12-05T10:30:00.000Z' }
    });

    assert.notEqual(summary.status, 'error', 'a retry must not mark Dublin unavailable');
    assert.equal(summary.report_date, '2026-12-05');
    assert.equal(fs.readFileSync(file, 'utf8'), before, 'the snapshot is byte-identical');
  } finally {
    fs.rmSync(state.dir, { recursive: true, force: true });
  }
});

test('a later same-day saved copy advances the recorded check time', async () => {
  const state = setup();
  fs.writeFileSync(
    path.join(state.dataDir, 'embassy-dublin.json'),
    JSON.stringify({
      decisions: [
        { date: '2026-12-05', number: '12345678', decision: 'Approved', embassy: 'dublin', date_basis: 'fetched' },
        { date: '2026-12-05', number: '87654321', decision: 'Refused', embassy: 'dublin', date_basis: 'fetched' }
      ],
      report_date: '2026-12-05',
      fetched_at: '2026-12-05T10:30:00.000Z',
      data_status: 'official'
    })
  );

  try {
    const summary = await ingestOffice('dublin', DUBLIN, {
      ...context(state, '', {}),
      savedPage: { html: DUBLIN_HTML, capturedAt: '2026-12-05T12:00:00.000Z' }
    });

    assert.equal(summary.fetched_at, '2026-12-05T12:00:00.000Z');
    assert.match(summary.note, /2026-12-05T12:00:00\.000Z/);
    const stored = JSON.parse(fs.readFileSync(path.join(state.dataDir, 'embassy-dublin.json'), 'utf8'));
    assert.equal(stored.fetched_at, '2026-12-05T12:00:00.000Z', 'the note and the file agree');
    assert.equal(stored.report_date, '2026-12-05');
    const entries = state.reportIndex.offices.dublin;
    assert.equal(entries[0].capture_mode, 'saved-page');
    assert.equal(entries[0].fetched_at, '2026-12-05T12:00:00.000Z');
  } finally {
    fs.rmSync(state.dir, { recursive: true, force: true });
  }
});


test('a newer save of an unchanged list keeps the report date', async () => {
  const state = setup();
  const rows = storedDublinRows('2026-12-05');
  fs.writeFileSync(
    path.join(state.dataDir, 'embassy-dublin.json'),
    JSON.stringify({
      decisions: rows,
      report_date: '2026-12-05',
      fetched_at: '2026-12-05T10:30:00.000Z',
      data_status: 'official'
    })
  );

  try {
    const summary = await ingestOffice('dublin', DUBLIN, {
      ...context(state, '', {}),
      savedPage: { html: DUBLIN_HTML, capturedAt: '2026-12-12T09:00:00.000Z' }
    });

    assert.equal(summary.report_date, '2026-12-05', 'the list did not change, so neither does the report date');
    assert.equal(summary.fetched_at, '2026-12-12T09:00:00.000Z', 'the check time advances');
    const stored = JSON.parse(fs.readFileSync(path.join(state.dataDir, 'embassy-dublin.json'), 'utf8'));
    assert.equal(stored.report_date, '2026-12-05');
    assert.equal(stored.fetched_at, '2026-12-12T09:00:00.000Z');
    assert.equal(stored.decisions.length, 10, 'rows are not duplicated or re-dated');
    assert.deepEqual(
      [...new Set(stored.decisions.map((row) => row.date))],
      ['2026-12-05']
    );
    assert.match(summary.note, /2026-12-12T09:00:00\.000Z/);
  } finally {
    fs.rmSync(state.dir, { recursive: true, force: true });
  }
});

test('a no-op still registers the office in the manifest', async () => {
  const state = setup();
  fs.writeFileSync(
    path.join(state.dataDir, 'embassy-dublin.json'),
    JSON.stringify({
      decisions: [],
      report_date: '2026-12-05',
      fetched_at: '2026-12-05T10:30:00.000Z',
      data_status: 'official'
    })
  );

  try {
    const summary = await ingestOffice('dublin', DUBLIN, {
      ...context(state, '', {}),
      savedPage: { html: DUBLIN_HTML, capturedAt: '2026-12-04T10:00:00.000Z' }
    });

    assert.equal(summary.status, 'official');
    const registered = state.manifestBySlug.get('dublin');
    assert.ok(registered, 'main assembles the manifest from this map');
    assert.equal(registered.report_date, '2026-12-05');
  } finally {
    fs.rmSync(state.dir, { recursive: true, force: true });
  }
});

test('a live Dublin read of the newest table page keeps every stored decision', async () => {
  const state = setup();
  const file = path.join(state.dataDir, 'embassy-dublin.json');
  const previous = Array.from({ length: 120 }, (_, index) => ({
    date: '2026-11-22',
    number: String(40000000 + index),
    decision: index % 2 === 0 ? 'Approved' : 'Refused',
    embassy: 'dublin',
    date_basis: 'fetched'
  }));
  fs.writeFileSync(file, JSON.stringify({
    decisions: previous,
    report_date: '2026-11-22',
    fetched_at: '2026-11-22T15:00:00.000Z',
    data_status: 'official'
  }));
  const livePage =
    '<html><body><table>' +
    '<tr><td>Application Number</td><td>Application Decision</td></tr>' +
    Array.from({ length: 10 }, (_, index) =>
      `<tr><td>${50000000 + index}</td><td>${index % 2 === 0 ? 'Approved' : 'Refused'}</td></tr>`
    ).join('') +
    '</table></body></html>';

  try {
    const summary = await ingestOffice('dublin', DUBLIN, context(state, livePage, {}));

    assert.equal(summary.status, 'official', 'a rolling page is not a failed source');
    assert.equal(summary.decisions, 10, 'the current page holds its newest ten rows');
    assert.match(
      summary.note,
      /newest 10 rows; the tracker keeps 120 stored decisions/,
      'the note explains why the current list is shorter than the archive'
    );
    const stored = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(stored.decisions.length, 130, 'the rolling read does not shrink the archive');
    assert.equal(stored.decisions.filter((row) => row.date === summary.report_date).length, 10);
    assert.equal(
      fs.existsSync(path.join(state.dataDir, 'source-artifacts', 'dublin')),
      true,
      'an accepted read is archived for the replay check'
    );
  } finally {
    fs.rmSync(state.dir, { recursive: true, force: true });
  }
});

test('a live Dublin read that did not render is refused and leaves the snapshot untouched', async () => {
  const state = setup();
  const file = path.join(state.dataDir, 'embassy-dublin.json');
  const previous = Array.from({ length: 120 }, (_, index) => ({
    date: '2026-11-22',
    number: String(40000000 + index),
    decision: index % 2 === 0 ? 'Approved' : 'Refused',
    embassy: 'dublin',
    date_basis: 'fetched'
  }));
  fs.writeFileSync(file, JSON.stringify({
    decisions: previous,
    report_date: '2026-11-22',
    fetched_at: '2026-11-22T15:00:00.000Z',
    data_status: 'official'
  }));
  const before = fs.readFileSync(file, 'utf8');
  const livePage =
    '<html><body><table>' +
    '<tr><td>Application Number</td><td>Application Decision</td></tr>' +
    `<tr><td>${previous[0].number}</td><td>${previous[0].decision}</td></tr>` +
    '</table></body></html>';

  try {
    await assert.rejects(
      () => ingestOffice('dublin', DUBLIN, context(state, livePage, {})),
      /returned 1 decision rows/
    );
    assert.equal(fs.readFileSync(file, 'utf8'), before, 'a refused live read leaves the snapshot untouched');
    assert.equal(
      fs.existsSync(path.join(state.dataDir, 'source-artifacts', 'dublin')),
      false,
      'a refused live read is not archived for the replay check'
    );
  } finally {
    fs.rmSync(state.dir, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------------ */
/* Dublin ZenRows full-table fallback                                   */
/* ------------------------------------------------------------------ */

const ZENROWS_PAGE_URL = 'https://example.test/dublin/visa-decisions/';
const ZENROWS_AJAX_URL =
  'https://www.irishimmigration.ie/wp-json/tablepress/v1/ssp/22?r=fresh-request-token&n=fresh-nonce';

const zenrowsTableRows = (count, start = 50000000) =>
  Array.from({ length: count }, (_, index) => [
    String(start + index),
    index % 3 === 0 ? 'Approved' : 'Refused',
  ]);

// The ZenRows page HTML carries the server-rendered first ten rows and the
// TablePress AJAX URL with its fresh tokens, exactly like the real page.
const zenrowsPageHtml = (rows) =>
  '<html><head><title>Visa Decisions - Immigration Service Delivery</title></head><body>' +
  '<h1>Visa Decisions</h1>' +
  '<table id="tablepress-22" data-tp-nonce="abc"><thead><tr><th>Application</th><th>Decision</th></tr></thead><tbody>' +
  rows.slice(0, 10).map(([number, decision]) => `<tr><td>${number}</td><td>${decision}</td></tr>`).join('') +
  '</tbody></table>' +
  '<div id="tablepress-22_info">Showing 1 to 10 of 10 entries</div>' +
  `<script>var DT_TP={}; jQuery(($)=>{ DT_TP['22']=new DataTable('#tablepress-22',` +
  `{serverSide:true,ajax:'${ZENROWS_AJAX_URL}'}); });</script>` +
  '</body></html>';

// The live ZenRows page markup: classed body rows, nonce before id and no
// DataTables info node until the script runs.
const zenrowsCurrentPageHtml = (rows, ajaxUrl = ZENROWS_AJAX_URL) =>
  '<html><head><title>Visa Decisions - Immigration Service Delivery</title></head><body>' +
  '<table data-tp-nonce="abc" id="tablepress-22" class="tablepress tablepress-id-22">' +
  '<thead><tr class="row-1"><th class="column-1">Application</th><th class="column-2">Decision</th></tr></thead>' +
  '<tbody class="row-striping">' +
  rows.slice(0, 10).map(([number, decision]) =>
    `<tr class="row-2"><td class="column-1">${number}</td><td class="column-2">${decision}</td></tr>`
  ).join('') +
  '</tbody></table>' +
  '<script id="tablepress-datatables-js-after">var DT_TP = {}; jQuery(($)=>{ ' +
  `DT_TP['22']=new DataTable('#tablepress-22',{serverSide:true,ajax:'${ajaxUrl}'}); });</script>` +
  '</body></html>';

const zenrowsInlineTableHtml = (rows, className = '') =>
  '<html><head><title>Visa Decisions - Immigration Service Delivery</title></head><body>' +
  `<table ${className}id="tablepress-22"><thead><tr class="row-1">` +
  '<th class="column-1">Application</th><th class="column-2">Decision</th></tr></thead>' +
  '<tbody class="row-striping">' +
  rows.map(([number, decision]) =>
    `<tr class="row-2"><td class="column-1">${number}</td><td class="column-2">${decision}</td></tr>`
  ).join('') +
  '</tbody></table></body></html>';

/** Fake ZenRows API that serves the page and slices the TablePress rows. */
function zenrowsFetchMock({ pageHtml, recordsTotal, rows, credits = 5, calls = [] }) {
  return async (url) => {
    const api = new URL(url);
    const target = api.searchParams.get('url');
    calls.push({
      target,
      mode: api.searchParams.get('mode'),
      key: api.searchParams.get('apikey'),
    });
    if (target === ZENROWS_PAGE_URL) {
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'x-request-credits': String(credits) }),
        text: async () => pageHtml,
      };
    }
    if (target && target.startsWith(ZENROWS_AJAX_URL)) {
      const targetUrl = new URL(target);
      const start = Number(targetUrl.searchParams.get('start') || 0);
      const length = Number(targetUrl.searchParams.get('length') || 10);
      const data = rows.slice(start, start + length);
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'x-request-credits': String(credits) }),
        text: async () => JSON.stringify({ draw: 1, recordsTotal, recordsFiltered: recordsTotal, data }),
      };
    }
    throw new Error(`unexpected ZenRows target: ${target}`);
  };
}

const fullDublinTableHtml = (rows) =>
  '<html><body><table>' +
  '<tr><td>Application Number</td><td>Application Decision</td></tr>' +
  rows.map(([number, decision]) => `<tr><td>${number}</td><td>${decision}</td></tr>`).join('') +
  '</table></body></html>';

test('ZenRows reads the rendered page and every row from the TablePress endpoint', async () => {
  const rows = zenrowsTableRows(1205);
  const calls = [];
  const fetchImpl = zenrowsFetchMock({
    pageHtml: zenrowsPageHtml(rows),
    recordsTotal: rows.length,
    rows,
    calls,
  });
  const capture = await fetchDublinViaZenrows(ZENROWS_PAGE_URL, {
    apiKey: 'test-key',
    fetchImpl,
    now: Date.parse('2026-12-22T13:30:00Z'),
    log: false,
  });

  assert.equal(calls.length, 2, 'one rendered page request and one table request');
  assert.equal(calls[0].target, ZENROWS_PAGE_URL);
  assert.equal(calls[0].mode, 'auto');
  assert.equal(calls[0].key, 'test-key');
  const tableCall = new URL(calls[1].target);
  assert.equal(tableCall.origin + tableCall.pathname, 'https://www.irishimmigration.ie/wp-json/tablepress/v1/ssp/22');
  assert.equal(tableCall.searchParams.get('r'), 'fresh-request-token', 'tokens from the fresh page are used');
  assert.equal(tableCall.searchParams.get('n'), 'fresh-nonce');
  assert.equal(tableCall.searchParams.get('start'), '0');
  assert.equal(tableCall.searchParams.get('length'), '10000', 'the table is requested in one page, not ten rows');
  assert.equal(tableCall.searchParams.get('columns[0][data]'), '0');
  assert.equal(tableCall.searchParams.get('columns[1][data]'), '1');
  assert.equal(tableCall.searchParams.get('draw'), '1');
  assert.equal(capture.recordsTotal, rows.length);
  assert.equal(capture.rows, rows.length);
  assert.equal(capture.credits, 10, 'two Free-plan requests at 5 credits each');
  assert.equal(capture.requests, 2);
  assert.equal(capture.mode, 'zenrows');
  assert.equal(capture.capturedAt, '2026-12-22T13:30:00.000Z');
  const parsed = parseDublin(capture.html);
  assert.equal(parsed.decisions.length, rows.length, 'every row is in the returned HTML');
  assert.deepEqual(parsed.decisions[0], { number: rows[0][0], decision: rows[0][1] });
  assert.deepEqual(parsed.decisions.at(-1), { number: rows.at(-1)[0], decision: rows.at(-1)[1] });
  assert.match(capture.html, /Showing 1 to 1,205 of 1,205 entries/);
});

test('ZenRows reads another table page when a page holds fewer rows than the table', async () => {
  const rows = zenrowsTableRows(2300, 60000000);
  const calls = [];
  const fetchImpl = zenrowsFetchMock({
    pageHtml: zenrowsPageHtml(rows),
    recordsTotal: rows.length,
    rows,
    calls,
  });
  const capture = await fetchDublinViaZenrows(ZENROWS_PAGE_URL, {
    apiKey: 'k',
    fetchImpl,
    pageSize: 1000,
    log: false,
  });

  assert.equal(calls.length, 4, 'the page request plus three table pages');
  assert.equal(new URL(calls[1].target).searchParams.get('start'), '0');
  assert.equal(new URL(calls[2].target).searchParams.get('start'), '1000');
  assert.equal(new URL(calls[3].target).searchParams.get('start'), '2000');
  assert.equal(capture.rows, 2300);
  assert.equal(capture.credits, 20);
  assert.equal(capture.requests, 4);
});

test('the ZenRows row-count guard refuses partial tables and accepts the collapse override', () => {
  const rows = zenrowsTableRows(1205);
  assert.equal(DUBLIN_FULL_TABLE_FLOOR, 1000);
  assert.equal(validateZenrowsDublinRows({ recordsTotal: rows.length, rows, previousRows: 1100 }), 1205);
  assert.throws(
    () => validateZenrowsDublinRows({ recordsTotal: 5805, rows: rows.slice(0, 10) }),
    /returned 10 of 5805 rows; refusing a partial list/
  );
  assert.throws(
    () => validateZenrowsDublinRows({ recordsTotal: 10, rows: rows.slice(0, 10) }),
    /returned only 10 rows.*refusing a partial list/
  );
  assert.equal(
    validateZenrowsDublinRows({ recordsTotal: 10, rows: rows.slice(0, 10), allowSmallerCapture: true }),
    10,
    'a confirmed collapse can still be ingested explicitly'
  );
  assert.throws(
    () => validateZenrowsDublinRows({ recordsTotal: 1205, rows, previousRows: 5577 }),
    /returned 1205 rows against 5577 stored current rows; refusing a partial list/
  );
  assert.throws(
    () => validateZenrowsDublinRows({ recordsTotal: 0, rows: [] }),
    /reported no row total/
  );
});

test('ZenRows refuses an AJAX response that carries fewer rows than it reports', async () => {
  const rows = zenrowsTableRows(1205);
  const calls = [];
  const fetchImpl = zenrowsFetchMock({
    pageHtml: zenrowsPageHtml(rows),
    recordsTotal: 5805,
    rows: rows.slice(0, 10),
    calls,
  });
  await assert.rejects(
    () => fetchDublinViaZenrows(ZENROWS_PAGE_URL, { apiKey: 'k', fetchImpl, log: false }),
    /returned 10 of 5805 rows; refusing a partial list/
  );
});

test('ZenRows surfaces an API or TablePress refusal with its real message', async () => {
  const rows = zenrowsTableRows(1205);
  const pageHtml = zenrowsPageHtml(rows);
  const apiRefusal = async () => ({
    ok: false,
    status: 402,
    headers: new Headers({ 'x-request-credits': '0' }),
    text: async () => JSON.stringify({
      code: 'AUTH010',
      detail: 'Js_instructions is not available on the Free plan',
      status: 402,
      title: 'Js_instructions is not available on the Free plan (AUTH010)',
    }),
  });
  await assert.rejects(
    () => fetchDublinViaZenrows(ZENROWS_PAGE_URL, { apiKey: 'k', fetchImpl: apiRefusal, log: false }),
    /ZenRows HTTP 402 AUTH010: Js_instructions is not available on the Free plan/
  );

  let call = 0;
  const endpointRefusal = async (url) => {
    call += 1;
    if (call === 1) {
      return { ok: true, status: 200, headers: new Headers(), text: async () => pageHtml };
    }
    return {
      ok: true,
      status: 200,
      headers: new Headers({ 'x-request-credits': '5' }),
      text: async () => JSON.stringify({ error: 'The REST API request parameter "columns" is invalid.' }),
    };
  };
  await assert.rejects(
    () => fetchDublinViaZenrows(ZENROWS_PAGE_URL, { apiKey: 'k', fetchImpl: endpointRefusal, log: false }),
    /TablePress AJAX refused the request: The REST API request parameter "columns" is invalid/
  );

  const missingTokens = async () => ({
    ok: true,
    status: 200,
    headers: new Headers(),
    text: async () => '<html><head><title>Visa Decisions</title></head><body><table id="tablepress-22"></table></body></html>',
  });
  await assert.rejects(
    () => fetchDublinViaZenrows(ZENROWS_PAGE_URL, { apiKey: 'k', fetchImpl: missingTokens, log: false }),
    /no TablePress AJAX URL/
  );
});

test('ZenRows parses the live page markup with classed rows and a single-quoted endpoint', async () => {
  const rows = zenrowsTableRows(1205);
  const calls = [];
  const fetchImpl = zenrowsFetchMock({
    pageHtml: zenrowsCurrentPageHtml(rows),
    recordsTotal: rows.length,
    rows,
    calls,
  });
  const capture = await fetchDublinViaZenrows(ZENROWS_PAGE_URL, {
    apiKey: 'k',
    fetchImpl,
    now: Date.parse('2026-12-23T09:30:00Z'),
    log: false,
  });

  assert.equal(calls.length, 2);
  const tableCall = new URL(calls[1].target);
  assert.equal(tableCall.searchParams.get('r'), 'fresh-request-token');
  assert.equal(tableCall.searchParams.get('n'), 'fresh-nonce');
  assert.equal(capture.rows, 1205);
  assert.equal(capture.recordsTotal, 1205);
  assert.equal(parseDublin(capture.html).decisions.length, 1205);
  assert.deepEqual(parseDublin(capture.html).decisions[0], { number: rows[0][0], decision: rows[0][1] });
});

test('findDublinAjaxUrl accepts the endpoint in the variants a render can return', () => {
  assert.equal(findDublinAjaxUrl(zenrowsCurrentPageHtml([['50000000', 'Approved']])), ZENROWS_AJAX_URL);
  assert.equal(
    findDublinAjaxUrl('ajax: "https:\\/\\/www.irishimmigration.ie\\/wp-json\\/tablepress\\/v1\\/ssp\\/22?r=a\\u0026n=b"'),
    'https://www.irishimmigration.ie/wp-json/tablepress/v1/ssp/22?r=a&n=b'
  );
  assert.equal(
    findDublinAjaxUrl("ajax:'https://www.irishimmigration.ie/wp-json/tablepress/v1/ssp/22?r=a&amp;n=b'"),
    'https://www.irishimmigration.ie/wp-json/tablepress/v1/ssp/22?r=a&n=b'
  );
  assert.equal(
    findDublinAjaxUrl('<script>var x="/wp-json/tablepress/v1/ssp/22?r=a&n=b";</script>'),
    '/wp-json/tablepress/v1/ssp/22?r=a&n=b'
  );
  assert.equal(findDublinAjaxUrl('<html><body>no table</body></html>'), '');
});

test('ZenRows resolves a relative TablePress endpoint against the page URL', async () => {
  const rows = zenrowsTableRows(1205);
  const calls = [];
  const relative = '/wp-json/tablepress/v1/ssp/22?r=fresh-request-token&n=fresh-nonce';
  const fetchImpl = async (url) => {
    const api = new URL(url);
    const target = api.searchParams.get('url');
    calls.push(target);
    if (target === ZENROWS_PAGE_URL) {
      return { ok: true, status: 200, headers: new Headers({ 'x-request-credits': '5' }), text: async () => zenrowsCurrentPageHtml(rows, relative) };
    }
    if (target && target.startsWith(`${new URL(ZENROWS_PAGE_URL).origin}${relative}`)) {
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'x-request-credits': '5' }),
        text: async () => JSON.stringify({ draw: 1, recordsTotal: rows.length, recordsFiltered: rows.length, data: rows }),
      };
    }
    throw new Error(`unexpected ZenRows target: ${target}`);
  };
  const capture = await fetchDublinViaZenrows(ZENROWS_PAGE_URL, { apiKey: 'k', fetchImpl, log: false });

  assert.equal(calls.length, 2);
  assert.match(calls[1], /^https:\/\/example\.test\/wp-json\/tablepress\/v1\/ssp\/22\?r=fresh-request-token&n=fresh-nonce&/);
  assert.equal(capture.rows, 1205);
});

test('ZenRows reads a fully inline decisions table when the page has no AJAX URL', async () => {
  const rows = zenrowsTableRows(1205);
  const calls = [];
  const fetchImpl = async (url) => {
    const api = new URL(url);
    calls.push(api.searchParams.get('url'));
    return {
      ok: true,
      status: 200,
      headers: new Headers({ 'x-request-credits': '5' }),
      text: async () => zenrowsInlineTableHtml(rows),
    };
  };
  const capture = await fetchDublinViaZenrows(ZENROWS_PAGE_URL, {
    apiKey: 'k',
    fetchImpl,
    previousRows: 1200,
    log: false,
  });

  assert.equal(calls.length, 1, 'no AJAX request is made when every row is already inline');
  assert.equal(capture.recordsTotal, 1205);
  assert.equal(capture.rows, 1205);
  assert.equal(capture.credits, 5);
  assert.equal(capture.requests, 1);
  assert.equal(capture.mode, 'zenrows');
  assert.equal(parseDublin(capture.html).decisions.length, 1205);
});

test('ZenRows retries the page once when a render has no usable table endpoint', async () => {
  const rows = zenrowsTableRows(1205);
  const calls = [];
  let pageCalls = 0;
  const fetchImpl = async (url) => {
    const api = new URL(url);
    const target = api.searchParams.get('url');
    calls.push(target);
    if (target === ZENROWS_PAGE_URL) {
      pageCalls += 1;
      const body = pageCalls === 1
        ? '<html><head><title>Visa Decisions</title></head><body><table id="tablepress-22"></table></body></html>'
        : zenrowsCurrentPageHtml(rows);
      return { ok: true, status: 200, headers: new Headers({ 'x-request-credits': '5' }), text: async () => body };
    }
    if (target && target.startsWith(ZENROWS_AJAX_URL)) {
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'x-request-credits': '5' }),
        text: async () => JSON.stringify({ draw: 1, recordsTotal: rows.length, recordsFiltered: rows.length, data: rows }),
      };
    }
    throw new Error(`unexpected ZenRows target: ${target}`);
  };
  const capture = await fetchDublinViaZenrows(ZENROWS_PAGE_URL, { apiKey: 'k', fetchImpl, log: false });

  assert.equal(pageCalls, 2, 'the page is requested once more after the unusable render');
  assert.equal(calls.length, 3);
  assert.equal(capture.rows, 1205);
  assert.equal(capture.credits, 15);
  assert.equal(capture.requests, 3);
});

test('ZenRows stops after the retry and reports the honest missing-endpoint error', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    const api = new URL(url);
    calls.push(api.searchParams.get('url'));
    return {
      ok: true,
      status: 200,
      headers: new Headers({ 'x-request-credits': '5' }),
      text: async () => '<html><head><title>Visa Decisions</title></head><body><table id="tablepress-22"></table></body></html>',
    };
  };
  await assert.rejects(
    () => fetchDublinViaZenrows(ZENROWS_PAGE_URL, { apiKey: 'k', fetchImpl, log: false }),
    /no TablePress AJAX URL/
  );
  assert.equal(calls.length, 2, 'one page request plus one retry, then an honest failure');
});

test('ZenRows refuses an incomplete inline table even after the page retry', async () => {
  const rows = zenrowsTableRows(10);
  const calls = [];
  const fetchImpl = async (url) => {
    const api = new URL(url);
    calls.push(api.searchParams.get('url'));
    return {
      ok: true,
      status: 200,
      headers: new Headers({ 'x-request-credits': '5' }),
      text: async () => zenrowsInlineTableHtml(rows),
    };
  };
  await assert.rejects(
    () => fetchDublinViaZenrows(ZENROWS_PAGE_URL, { apiKey: 'k', fetchImpl, log: false }),
    /no TablePress AJAX URL.*only 10 rows.*refusing a partial list/
  );
  assert.equal(calls.length, 2);
});

test('Dublin uses ZenRows after the plain fetch and headless browser are challenged', async () => {
  const state = setup();
  const file = path.join(state.dataDir, 'embassy-dublin.json');
  const previous = Array.from({ length: 1200 }, (_, index) => ({
    date: '2026-12-18',
    number: String(40000000 + index),
    decision: index % 2 === 0 ? 'Approved' : 'Refused',
    embassy: 'dublin',
    date_basis: 'fetched',
  }));
  fs.writeFileSync(file, JSON.stringify({
    decisions: previous,
    report_date: '2026-12-18',
    fetched_at: '2026-12-22T09:30:00.000Z',
    data_status: 'official',
  }));
  const rows = zenrowsTableRows(1205);
  const calls = [];
  const fetchImpl = zenrowsFetchMock({
    pageHtml: zenrowsPageHtml(rows),
    recordsTotal: rows.length,
    rows,
    calls,
  });
  const capturedAt = '2026-12-22T14:00:00.000Z';
  let browserCalls = 0;
  const ctx = {
    ...context(state, '', {}),
    fetchPage: async () => {
      const error = new Error('HTTP 403 for https://example.test/dublin/visa-decisions/ (cf-mitigated: challenge)');
      error.status = 403;
      throw error;
    },
    browserPage: async () => {
      browserCalls += 1;
      throw new Error('HTTP 403 Cloudflare challenge for https://example.test/dublin/visa-decisions/ (cf-mitigated: challenge)');
    },
    zenrowsKey: 'test-key',
    fetchImpl,
    zenrowsPage: (url) => fetchDublinViaZenrows(url, {
      apiKey: 'test-key',
      fetchImpl,
      previousRows: 1200,
      now: Date.parse(capturedAt),
      log: false,
    }),
    fetchArchivedPage: async () => { throw new Error('the archive must not be used when ZenRows succeeds'); },
    savePageNow: async () => { throw new Error('Save Page Now must not be used when ZenRows succeeds'); },
  };

  try {
    const summary = await ingestOffice('dublin', DUBLIN, ctx);

    assert.equal(browserCalls, 1, 'the headless browser is still tried before ZenRows');
    assert.equal(calls.length, 2, 'ZenRows made one page request and one table request');
    assert.equal(summary.status, 'official');
    assert.equal(summary.report_date, '2026-12-22');
    assert.equal(summary.decisions, 1205, 'the full table is stored, not the first ten rows');
    assert.equal(summary.capture_mode, 'zenrows');
    assert.match(summary.note, /ZenRows full-table read of https:\/\/example\.test\/dublin\/visa-decisions\/ \(1205 rows, 10 credits\), captured 2026-12-22T14:00:00\.000Z/);
    assert.match(summary.note, /headless Chromium failed/);
    assert.equal(summary.as_of, '2026-12-22');

    const stored = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(stored.data_status, 'official');
    assert.equal(stored.capture_mode, 'zenrows');
    assert.equal(stored.fetched_at, capturedAt);
    assert.equal(stored.decisions.length, 2405, 'the earlier archive is kept beside the full current table');
    assert.equal(stored.decisions.filter((row) => row.date === '2026-12-22').length, 1205);
    assert.equal(stored.note.includes('newest'), false, 'a full-table read is not described as a short rolling page');
    assert.ok(stored.source_sha256, 'the full-table HTML is archived by checksum');
    assert.equal(state.manifestBySlug.get('dublin').status, 'official');
    assert.equal(state.manifestBySlug.get('dublin').capture_mode, 'zenrows');
  } finally {
    fs.rmSync(state.dir, { recursive: true, force: true });
  }
});

test('a partial ZenRows table is refused and the archive fallback still runs', async () => {
  const state = setup();
  const file = path.join(state.dataDir, 'embassy-dublin.json');
  const previous = Array.from({ length: 1200 }, (_, index) => ({
    date: '2026-12-18',
    number: String(40000000 + index),
    decision: index % 2 === 0 ? 'Approved' : 'Refused',
    embassy: 'dublin',
    date_basis: 'fetched',
  }));
  fs.writeFileSync(file, JSON.stringify({
    decisions: previous,
    report_date: '2026-12-18',
    fetched_at: '2026-12-22T09:30:00.000Z',
    data_status: 'official',
  }));
  const partialRows = zenrowsTableRows(1205).slice(0, 10);
  const fetchImpl = zenrowsFetchMock({
    pageHtml: zenrowsPageHtml(partialRows),
    recordsTotal: 5805,
    rows: partialRows,
  });
  const archivedRows = zenrowsTableRows(1205);
  const ctx = {
    ...context(state, '', {}),
    fetchPage: async () => {
      const error = new Error('HTTP 403 for https://example.test/dublin/visa-decisions/');
      error.status = 403;
      throw error;
    },
    browserPage: async () => {
      throw new Error('HTTP 403 Cloudflare challenge for https://example.test/dublin/visa-decisions/');
    },
    zenrowsKey: 'test-key',
    fetchImpl,
    zenrowsPage: (url) => fetchDublinViaZenrows(url, {
      apiKey: 'test-key',
      fetchImpl,
      previousRows: 1200,
      log: false,
    }),
    fetchArchivedPage: async () => ({
      html: fullDublinTableHtml(archivedRows),
      capturedAt: '2026-12-22T15:00:00.000Z',
    }),
  };

  try {
    const summary = await ingestOffice('dublin', DUBLIN, ctx);

    assert.equal(summary.status, 'official');
    assert.equal(summary.report_date, '2026-12-22');
    assert.equal(summary.decisions, 1205, 'the archive copy is whole; the ten-row ZenRows answer was not stored');
    assert.match(summary.note, /Internet Archive capture from 2026-12-22/);
    assert.match(summary.note, /ZenRows: ZenRows Dublin table returned 10 of 5805 rows; refusing a partial list/);
    assert.equal(summary.capture_mode, undefined, 'an archive fallback is not labelled as a ZenRows read');
    const stored = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(stored.decisions.filter((row) => row.date === '2026-12-22').length, 1205);
  } finally {
    fs.rmSync(state.dir, { recursive: true, force: true });
  }
});

test('a partial ZenRows table with no usable archive leaves the snapshot untouched and reports the error', async () => {
  const state = setup();
  const file = path.join(state.dataDir, 'embassy-dublin.json');
  const previous = Array.from({ length: 1200 }, (_, index) => ({
    date: '2026-12-18',
    number: String(40000000 + index),
    decision: index % 2 === 0 ? 'Approved' : 'Refused',
    embassy: 'dublin',
    date_basis: 'fetched',
  }));
  fs.writeFileSync(file, JSON.stringify({
    decisions: previous,
    report_date: '2026-12-18',
    fetched_at: '2026-12-22T09:30:00.000Z',
    data_status: 'official',
  }));
  const before = fs.readFileSync(file, 'utf8');
  const partialRows = zenrowsTableRows(1205).slice(0, 10);
  const fetchImpl = zenrowsFetchMock({
    pageHtml: zenrowsPageHtml(partialRows),
    recordsTotal: 5805,
    rows: partialRows,
  });
  const ctx = {
    ...context(state, '', {}),
    fetchPage: async () => {
      const error = new Error('HTTP 403 for https://example.test/dublin/visa-decisions/');
      error.status = 403;
      throw error;
    },
    browserPage: async () => {
      throw new Error('HTTP 403 Cloudflare challenge for https://example.test/dublin/visa-decisions/');
    },
    zenrowsKey: 'test-key',
    fetchImpl,
    zenrowsPage: (url) => fetchDublinViaZenrows(url, {
      apiKey: 'test-key',
      fetchImpl,
      previousRows: 1200,
      log: false,
    }),
    fetchArchivedPage: async () => null,
    savePageNow: async () => { throw new Error('Save Page Now refused the capture with HTTP 403.'); },
  };

  try {
    await assert.rejects(
      () => ingestOffice('dublin', DUBLIN, ctx),
      /ZenRows: ZenRows Dublin table returned 10 of 5805 rows; refusing a partial list.*Save Page Now also failed/
    );
    assert.equal(fs.readFileSync(file, 'utf8'), before, 'the stored snapshot is byte-identical');
    assert.equal(
      fs.existsSync(path.join(state.dataDir, 'source-artifacts', 'dublin')),
      false,
      'a refused partial read is not archived'
    );
  } finally {
    fs.rmSync(state.dir, { recursive: true, force: true });
  }
});

test('ZenRows is a last fallback: skipped when the plain read or browser succeeds, and without a key', async () => {
  const state = setup();
  let zenrowsCalls = 0;
  const ctxPlain = {
    ...context(state, DUBLIN_HTML, {}),
    zenrowsKey: 'test-key',
    fetchImpl: async () => { throw new Error('ZenRows API must not be called when the plain read succeeds'); },
  };
  const plainSummary = await ingestOffice('dublin', DUBLIN, ctxPlain);
  assert.equal(plainSummary.status, 'official');
  assert.equal(plainSummary.capture_mode, undefined);

  const browserSummary = await ingestOffice('dublin', DUBLIN, {
    ...context(state, '', {}),
    fetchPage: async () => {
      const error = new Error('HTTP 403 for https://example.test/dublin/visa-decisions/');
      error.status = 403;
      throw error;
    },
    browserPage: async () => ({
      status: 200,
      headers: new Headers({ 'content-type': 'text/html' }),
      text: async () => DUBLIN_HTML,
    }),
    zenrowsKey: 'test-key',
    fetchImpl: async () => { throw new Error('ZenRows API must not be called when the browser succeeds'); },
  });
  assert.equal(browserSummary.capture_mode, 'browser');
  assert.equal(zenrowsCalls, 0);

  // The plain read above stored today's snapshot at the real clock time. Use
  // the end of today for the mock archive so it is newer whenever the test runs.
  const today = new Date().toISOString().slice(0, 10);
  const noKeySummary = await ingestOffice('dublin', DUBLIN, {
    ...context(state, '', {}),
    fetchPage: async () => {
      const error = new Error('HTTP 403 for https://example.test/dublin/visa-decisions/');
      error.status = 403;
      throw error;
    },
    browserPage: async () => {
      throw new Error('HTTP 403 Cloudflare challenge for https://example.test/dublin/visa-decisions/');
    },
    zenrowsKey: '',
    fetchImpl: async () => {
      zenrowsCalls += 1;
      throw new Error('ZenRows API must not be called without a key');
    },
    fetchArchivedPage: async () => ({
      html: fullDublinTableHtml([...DUBLIN_ROWS, ['99999999', 'Approved']]),
      capturedAt: `${today}T23:59:59.000Z`,
    }),
  });
  assert.equal(zenrowsCalls, 0, 'no key means no ZenRows request');
  assert.equal(noKeySummary.status, 'official');
  assert.equal(noKeySummary.report_date, today);
  assert.match(noKeySummary.note, new RegExp(`Internet Archive capture from ${today}`));
  assert.equal(noKeySummary.capture_mode, undefined);
});

test('the ZenRows key is read from ZENROWS_API_KEY only when set', () => {
  assert.equal(zenrowsApiKey({}), '');
  assert.equal(zenrowsApiKey({ ZENROWS_API_KEY: '  ' }), '');
  assert.equal(zenrowsApiKey({ ZENROWS_API_KEY: 'abc123' }), 'abc123');
});

test('a full-size archive recovery of 4,841 rows is accepted, not refused as a shrink', async () => {
  // The live page was blocked and the archive carries the whole table, but the
  // published copy lost a few rows since the stored snapshot (4,848). A guard
  // that refused any shrink would throw a legitimate recovery away.
  const state = setup();
  const file = path.join(state.dataDir, 'embassy-dublin.json');
  const numbers = (count) => Array.from({ length: count }, (_, index) => String(40000000 + index));
  const stored = numbers(4848).map((number, index) => ({
    date: '2026-11-22',
    number,
    decision: index % 2 === 0 ? 'Approved' : 'Refused',
    embassy: 'dublin',
    date_basis: 'fetched'
  }));
  fs.writeFileSync(file, JSON.stringify({
    decisions: stored,
    report_date: '2026-11-22',
    fetched_at: '2026-11-22T15:00:00.000Z',
    data_status: 'official'
  }));
  const html =
    '<html><body><table>' +
    '<tr><td>Application Number</td><td>Application Decision</td></tr>' +
    numbers(4841)
      .map((number, index) => `<tr><td>${number}</td><td>${index % 2 === 0 ? 'Approved' : 'Refused'}</td></tr>`)
      .join('') +
    '</table></body></html>';
  const ctx = {
    ...context(state, '', {}),
    fetchPage: async () => {
      throw new Error('HTTP 403 for https://example.test/dublin/visa-decisions/');
    },
    fetchArchivedPage: async () => ({ html, capturedAt: '2026-12-04T10:30:00.000Z' })
  };

  try {
    const summary = await ingestOffice('dublin', DUBLIN, ctx);

    assert.equal(summary.status, 'official', 'a recovery this close to the stored size is not a shrink');
    assert.equal(summary.decisions, 4841);
    assert.equal(summary.report_date, '2026-12-04');
    assert.match(summary.note, /Internet Archive capture from 2026-12-04/);

    const storedFile = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(storedFile.decisions.length, 4848, 'the seven rows that left the table stay in the archive');
    assert.equal(
      storedFile.decisions.filter((row) => row.date === '2026-12-04').length,
      4841,
      'every captured row is recorded under the capture date'
    );
  } finally {
    fs.rmSync(state.dir, { recursive: true, force: true });
  }
});
