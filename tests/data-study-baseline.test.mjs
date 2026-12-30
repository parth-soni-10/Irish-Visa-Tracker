import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  BASELINE_FILE,
  FRESHNESS_FILE,
  PAGE_FILE,
  checkDesignStudyBaseline,
  extractAttemptRegion,
} from "../tools/qa/check-design-study-baseline.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const PAGE = fs.readFileSync(path.join(ROOT, PAGE_FILE), "utf8");
const FRESHNESS = JSON.parse(fs.readFileSync(path.join(ROOT, FRESHNESS_FILE), "utf8"));
const BASELINE = JSON.parse(fs.readFileSync(path.join(ROOT, BASELINE_FILE), "utf8"));

test("the saved /data-study Last attempt baseline matches the current page and freshness data", () => {
  const result = checkDesignStudyBaseline({ root: ROOT });
  assert.equal(result.ok, true, result.errors.join("\n"));
  assert.equal(result.current.rows.length, 6);
  assert.equal(result.current.rows.length, FRESHNESS.offices.length);
  assert.equal(result.current.summary.datetime, BASELINE.last_attempt_at);
  assert.equal(result.current.fingerprint, BASELINE.fingerprint);
  assert.equal(result.current.summary.datetime, [...FRESHNESS.offices.map((o) => o.last_attempt_at)].sort().at(-1));
  for (const office of FRESHNESS.offices) {
    const row = result.current.rows.find((candidate) => candidate.slug === office.slug);
    assert.ok(row, `${office.slug} row exists`);
    assert.equal(row.datetime, office.last_attempt_at);
    assert.equal(row.label, office.last_attempt_label);
  }
});

test("a stale saved baseline fails loudly instead of passing silently", () => {
  // The Dec 27 baseline recorded the previous generated run (12:29 UTC).
  const stale = {
    ...BASELINE,
    freshness_generated_at: "2026-12-27T12:29:53.312Z",
    last_attempt_at: "2026-12-27T12:29:53.312Z",
    last_attempt_label: "27 Dec 2026, 12:29 UTC",
    fingerprint: "0000000000000000",
  };
  const result = checkDesignStudyBaseline({ root: ROOT, baseline: stale });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((line) => /stale data-study baseline/i.test(line)), result.errors.join("\n"));
  assert.ok(result.errors.some((line) => /fingerprint/i.test(line)), result.errors.join("\n"));
  assert.ok(result.errors.some((line) => /freshness build/i.test(line)), result.errors.join("\n"));
});

test("a missing baseline file cannot pass silently", () => {
  const result = checkDesignStudyBaseline({
    root: ROOT,
    baselineFile: "ui-check-shots/does-not-exist-baseline.json",
  });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((line) => /stale data-study baseline: .*missing or unreadable/i.test(line)), result.errors.join("\n"));
});

test("the Last attempt region fails when one office row or the summary drifts", () => {
  const beijing = FRESHNESS.offices.find((office) => office.slug === "beijing");
  const beijingRow = /(<tr data-freshness-slug="beijing"[\s\S]*?<td data-label="Last attempt">)<time\b[^>]*>[^<]*<\/time>(<\/td>)/;
  assert.match(PAGE, beijingRow);
  const staleRow = PAGE.replace(
    beijingRow,
    `$1<time datetime="${beijing.last_attempt_at}" data-iv-time="${beijing.last_attempt_at}" data-iv-time-format="full">27 Dec 2026, 12:29 UTC</time>$2`,
  );
  assert.notEqual(staleRow, PAGE);
  const rowResult = checkDesignStudyBaseline({ root: ROOT, html: staleRow });
  assert.equal(rowResult.ok, false);
  assert.ok(rowResult.errors.some((line) => new RegExp(`freshness: beijing Last attempt row`).test(line)), rowResult.errors.join("\n"));

  const summaryStale = PAGE.replace(
    /(<strong>Last attempt:<\/strong>\s*)<time\b([^>]*)>[^<]*<\/time>/,
    `$1<time datetime="2026-12-27T12:29:53.312Z" data-iv-time="2026-12-27T12:29:53.312Z" data-iv-time-format="full">27 Dec 2026, 12:29 UTC</time>`,
  );
  assert.notEqual(summaryStale, PAGE);
  const summaryResult = checkDesignStudyBaseline({ root: ROOT, html: summaryStale });
  assert.equal(summaryResult.ok, false);
  assert.ok(summaryResult.errors.some((line) => /freshness: summary Last attempt/i.test(line)), summaryResult.errors.join("\n"));

  const missingRow = PAGE.replace(
    /<tr data-freshness-slug="dublin" data-freshness-view="footer">[\s\S]*?<\/tr>/,
    "",
  );
  const missingResult = extractAttemptRegion(missingRow);
  assert.ok(missingResult.problems.some((line) => /expected 6 office Last attempt rows, found 5/.test(line)), missingResult.problems.join("\n"));
  const missingCheck = checkDesignStudyBaseline({ root: ROOT, html: missingRow });
  assert.equal(missingCheck.ok, false);
  assert.ok(missingCheck.errors.some((line) => /freshness: dublin row is missing/i.test(line)), missingCheck.errors.join("\n"));
});
