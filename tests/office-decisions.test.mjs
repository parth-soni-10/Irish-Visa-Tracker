import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { decisionRows, decisionRowsFromFile } from "../shared/office-decisions.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("both published decision shapes become one row shape", () => {
  const tracker = decisionRows([
    ["2026-12-01", "12345678", "Approved"],
    ["2026-12-01", "NO_FILE_2026-12-01", "No file"],
  ]);
  const office = decisionRows({
    report_date: "2026-12-01",
    decisions: [
      { date: "2026-12-01", number: "12345678", decision: "Approved", embassy: "dublin", date_basis: "fetched" },
      { date: "2026-12-01", number: "87654321", decision: "Refused", embassy: "dublin", date_basis: "fetched" },
    ],
  });
  assert.deepEqual(tracker[0], ["2026-12-01", "12345678", "Approved"]);
  assert.deepEqual(office[0], ["2026-12-01", "12345678", "Approved"]);
  assert.equal(office.length, 2);
  assert.equal(tracker.length, 2);
});

test("New Delhi tracker and embassy file hold the same published numbers", () => {
  const tracker = decisionRowsFromFile(path.join(ROOT, "data", "visa_decisions.json"));
  const embassy = decisionRowsFromFile(path.join(ROOT, "data", "embassy-new-delhi.json"));
  const outcomes = (rows) => rows
    .filter((row) => /^(approved|refused)$/i.test(row[2].trim()))
    .map((row) => `${row[1]}|${row[2].trim().toLowerCase()}`);
  const trackerOutcomes = outcomes(tracker).sort();
  const embassyOutcomes = outcomes(embassy).sort();

  assert.deepEqual(trackerOutcomes, embassyOutcomes);
  assert.equal(embassyOutcomes.length, embassy.length);

  const freshness = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "freshness.json"), "utf8"));
  const newDelhi = freshness.offices.find((office) => office.slug === "new-delhi");
  const approved = embassyOutcomes.filter((row) => row.endsWith("|approved")).length;
  const refused = embassyOutcomes.filter((row) => row.endsWith("|refused")).length;
  assert.equal(newDelhi.decisions, embassyOutcomes.length);
  assert.equal(newDelhi.approved, approved);
  assert.equal(newDelhi.refused, refused);
});
