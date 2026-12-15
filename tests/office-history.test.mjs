import assert from "node:assert/strict";
import { test } from "node:test";

import {
  deriveOfficeHistory,
  officeFileKind,
  summarizeDecisions,
} from "../tools/data/office-history.mjs";

const bucket = (approved, refused) => ({
  total: approved + refused,
  approved,
  refused,
});

test("decision summaries ignore notice rows and group valid rows by date", () => {
  const byDate = summarizeDecisions([
    ["2026-12-03", "1", "Approved"],
    ["2026-12-03", "2", "Refused"],
    ["2026-12-03", "3", "NO_FILE_2026-12-03"],
    ["2026-12-02", "4", "Approved"],
    ["not-a-date", "5", "Approved"],
  ]);

  assert.deepEqual([...byDate.keys()], ["2026-12-03", "2026-12-02"]);
  assert.deepEqual(byDate.get("2026-12-03"), bucket(1, 1));
  assert.equal(byDate.get("2026-12-02").total, 1);
});

test("New Delhi history uses singular grammar and the official cutoff", () => {
  const state = deriveOfficeHistory({
    slug: "new-delhi",
    dates: ["2026-12-03"],
    byDate: new Map([["2026-12-03", bucket(1, 0)]]),
    officialDate: "2026-12-03",
  });

  assert.equal(state.history, "1 day with published decisions");
  assert.equal(state.archive, "1 day with published decisions, from 3 December 2026");
  assert.equal(state.latestDay, "3 December 2026: 1 decision (1 approved, 0 refused)");
  assert.equal(state.trackerLatest, "No later tracker rows beyond the latest official file.");
});

test("New Delhi keeps later tracker rows out of the official-file day", () => {
  const state = deriveOfficeHistory({
    slug: "new-delhi",
    dates: ["2026-12-03", "2026-12-04"],
    byDate: new Map([
      ["2026-12-03", bucket(189, 7)],
      ["2026-12-04", bucket(50, 4)],
    ]),
    officialDate: "2026-12-03",
  });

  assert.equal(state.latestDay, "3 December 2026: 196 decisions (189 approved, 7 refused)");
  assert.equal(
    state.trackerLatest,
    "4 December 2026: 54 decisions (50 approved, 4 refused; partial day, not in the 3 December 2026 official file)",
  );
});

test("a missing count or an empty New Delhi history fails closed", () => {
  assert.throws(
    () => deriveOfficeHistory({ slug: "new-delhi", dates: [] }),
    /New Delhi has no dated decisions/,
  );
  assert.throws(
    () => deriveOfficeHistory({ slug: "beijing", snapshot: true }),
    /count is missing/,
  );
});

test("snapshot and weekly archives have one shared label shape", () => {
  assert.equal(officeFileKind("beijing"), "snapshot");
  assert.equal(officeFileKind("dublin"), "snapshot");
  assert.equal(officeFileKind("new-delhi"), "file");
  assert.equal(officeFileKind("abuja"), "report");
  assert.deepEqual(
    deriveOfficeHistory({ slug: "beijing", snapshot: true, archiveTotal: 13724 }),
    { history: "the latest snapshot", archive: "1 snapshot · 13,724 decisions", firstHistoryDate: "" },
  );
  assert.deepEqual(
    deriveOfficeHistory({ slug: "abuja", reportCount: 29, archiveTotal: 2590 }),
    { history: "29 weekly reports", archive: "29 weekly reports · 2,590 decisions", firstHistoryDate: "" },
  );
});
