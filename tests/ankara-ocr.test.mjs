import test from 'node:test';
import assert from 'node:assert/strict';
import { parseOcrDecisionText, parseReportPeriodEnd, parseTesseractTsv } from '../tools/lib/ankara-ocr.mjs';

test("parses the Ankara OCR table and deduplicates application numbers (+1 more)", async () => {
  await (async () => {
  const text = [
    'Application Decisions:',
    'Decisions for period from 24/10/2026 to 01/11/2026',
    'Application Number | Decision',
    '| 74576782 | Approved |',
    '81703362   Refused',
    '85744882 Approved',
    '85744882 Refused',
    'not a decision row',
  ].join('\n');

  assert.deepEqual(parseOcrDecisionText(text), [
    { number: '74576782', decision: 'Approved' },
    { number: '81703362', decision: 'Refused' },
    { number: '85744882', decision: 'Refused' },
  ]);
})();
  await (async () => {
  assert.equal(
    parseReportPeriodEnd('Decisions for period from 24/10/2026 to 01/11/2026'),
    '2026-11-01'
  );
  assert.equal(parseReportPeriodEnd('Report date 2026-11-01'), '2026-11-01');
})();
  await (async () => {
  const header = 'level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext';
  const word = (line, conf, text) => `5\t1\t1\t1\t${line}\t1\t0\t0\t10\t10\t${conf}\t${text}`;
  const tsv = [
    header,
    word(1, 95, 'Application'),
    word(1, 94, 'Decisions'),
    word(2, 88, '74576782'),
    word(2, 92, 'Approved'),
    word(3, 40, '81703362'),
    word(3, 38, 'Refused'),
  ].join('\n');
  const parsed = parseTesseractTsv(tsv);
  assert.match(parsed.text, /74576782 Approved/);
  assert.ok(parsed.confidence > 70);
  assert.equal(parsed.decisionConfidence, 39, 'the weakest decision line is the gate');
  assert.deepEqual(parsed.lowConfidenceWords, ['81703362', 'Refused']);
})();
});
