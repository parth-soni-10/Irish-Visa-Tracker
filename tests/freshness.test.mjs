import assert from "node:assert/strict";
import fs from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { loadFreshness } from "../tools/data/freshness.mjs";
import { operationalProblems } from "../tools/qa/verify-operational-health.mjs";
import { datedMonths, loadMonthlyData } from "../tools/build/monthly-pages.mjs";
import { buildMonthlyReport } from "../functions/_lib/data/report-data.js";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
// Page assertions read the built tree: the checked-in root pages are the last
// committed snapshot and lag a data refresh by one build. CI sets
// SITE_HTML_BASE=.pages-dist after building, and the scrape job does the same;
// locally, prefer that same build output. Data files always come from the
// repository root.
const PAGES = path.resolve(ROOT, process.env.SITE_HTML_BASE || ".pages-dist");
const MONTHS = ["January", "February", "March", "April", "May", "June", "July",
  "August", "September", "October", "November", "December"];

function longDate(value) {
  const raw = String(value).slice(0, 10);
  const [year, month, day] = raw.split("-");
  return `${Number(day)} ${MONTHS[Number(month) - 1]} ${year}`;
}

async function read(name) {
  return readFile(path.join(ROOT, name), "utf8");
}

async function readPage(name) {
  return readFile(path.join(PAGES, name), "utf8");
}

assert.ok(
  fs.existsSync(path.join(PAGES, "status.html")),
  "freshness page tests need built pages; run `npm run build` first " +
    `(missing ${path.join(PAGES, "status.html")})`,
);

// Delivery timing moves: a five-day wait is a normal week, not a scrape failure,
// so the gate must not pin this week's median. History is capped, so the full
// sample cannot always be recomputed; check the summary range and that every
// retained row's lag agrees with its dates.
function assertConsistentObservationLag(lag, slug) {
  const label = `${slug} observation lag`;
  assert.ok(Number.isInteger(lag.sample_size) && lag.sample_size > 0, `${label}: needs a positive sample`);
  assert.ok(
    [lag.min_days, lag.median_days, lag.max_days].every(Number.isFinite) &&
      lag.min_days <= lag.median_days && lag.median_days <= lag.max_days,
    `${label}: expected min <= median <= max, got ${lag.min_days}/${lag.median_days}/${lag.max_days}`,
  );
  assert.ok(Array.isArray(lag.history) && lag.history.length > 0, `${label}: keeps its history`);
  for (const entry of lag.history) {
    const observedAt = Date.parse(`${String(entry.observed_at || "").slice(0, 10)}T00:00:00Z`);
    const reportAt = Date.parse(`${String(entry.report_date || "").slice(0, 10)}T00:00:00Z`);
    const expectedLag = Math.round((observedAt - reportAt) / 86400000);
    assert.ok(
      Number.isFinite(expectedLag) && expectedLag >= 0,
      `${label}: ${entry.report_date || "(missing report date)"} needs an observation on or after its report date`,
    );
    assert.equal(entry.lag_days, expectedLag, `${label}: ${entry.report_date} lag must equal its dates`);
  }
}

test("freshness.json makes every date role explicit and keeps success separate from attempts", async () => {
  const freshness = loadFreshness(ROOT);
  const saved = JSON.parse(await read("data/freshness.json"));
  assert.equal(saved.generated_at, freshness.generated_at);
  assert.equal(saved.as_of, freshness.as_of);
  assert.deepEqual(saved.offices, freshness.offices);

  for (const office of freshness.offices) {
    assert.equal(office.published_at, office.report_date, office.slug);
    assert.equal(office.decisions_through, office.latest_decision_date, office.slug);
    assert.equal(office.decisions_through, office.observed_data_through, office.slug);
    assert.ok(office.official_data_through, `${office.slug} needs an official data-through date`);
    assert.ok(
      office.observed_data_through >= office.official_data_through,
      `${office.slug}: observation cannot predate the official file`,
    );
    assert.equal(office.checked_at, office.last_success_at, office.slug);
    assert.ok(office.checked_label, `${office.slug} needs a checked label`);
    assert.match(office.age_label, /^\d+ days? old$/, office.slug);
    assert.equal(typeof office.overdue, "boolean", office.slug);
    if (office.due_at) assert.ok(office.due_label, `${office.slug} needs a due/expected label`);
    else assert.equal(office.due_label, "", `${office.slug} has no fixed publication window`);
    if (office.last_success_at && office.last_attempt_at) {
      assert.ok(
        Date.parse(office.last_success_at) <= Date.parse(office.last_attempt_at),
        `${office.slug}: a successful check cannot be later than the last attempt`,
      );
    }
  }

  // Every office is attempted on each run. When the latest attempt failed, its
  // timestamp and label must stay separate from the last successful check; no
  // office should report a stale success as if it were today's read.
  for (const office of freshness.offices) {
    assert.equal(
      String(office.last_attempt_at).slice(0, 10),
      freshness.as_of,
      `${office.slug}: the latest attempt belongs to the data date`,
    );
    if (office.status === "error") {
      assert.notEqual(
        office.last_success_label,
        office.last_attempt_label,
        `${office.slug}: a failed attempt must not read as a successful check`,
      );
    }
  }

  const newDelhi = freshness.bySlug["new-delhi"];
  assert.equal(newDelhi.official_data_through, newDelhi.report_date);
  assert.equal(newDelhi.observation_scope, "tracker");
  assert.match(newDelhi.summary, new RegExp(`${newDelhi.decisions.toLocaleString("en-IE")} decisions`));
  assert.match(newDelhi.summary, new RegExp(`report ${longDate(newDelhi.report_date)}`));
  // The official file can catch up with the tracker. Only while the tracker is
  // ahead is there a date outside the official file to name.
  if (newDelhi.observed_data_through > newDelhi.official_data_through) {
    assert.match(
      newDelhi.observation_note,
      new RegExp(`Tracker observed decisions dated through ${longDate(newDelhi.observed_data_through)}; these are not in the ${longDate(newDelhi.official_data_through)} official file\\.`),
    );
    assert.doesNotMatch(newDelhi.summary, new RegExp(`through ${longDate(newDelhi.observed_data_through)}`));
  }
  assert.equal(newDelhi.expected_rule.kind, "weekday");
  for (const office of freshness.offices) {
    assertConsistentObservationLag(office.observation_lag, office.slug);
  }
});

test("operational health follows the last successful source read, not the report fetch time", async () => {
  const freshness = loadFreshness(ROOT);
  const attempts = JSON.parse(await read("data/ingest-attempts.json"));
  const newDelhi = freshness.bySlug["new-delhi"];
  const latest = attempts.offices["embassy-ingest:new-delhi"];
  assert.ok(latest, "new-delhi needs an embassy-ingest record");
  assert.ok(newDelhi.last_read_at, "new-delhi needs a last_read_at");
  if (latest.outcome === "success") {
    assert.equal(newDelhi.last_read_at, latest.attempted_at);
    assert.notEqual(newDelhi.operational_status, "down", "a successful read must not be shown as down");
  }
  for (const office of freshness.offices) {
    const attempt = attempts.offices[`embassy-ingest:${office.slug}`];
    if (attempt && attempt.outcome === "success") {
      assert.ok(
        Date.parse(office.last_read_at) >= Date.parse(office.last_success_at),
        `${office.slug}: last read cannot predate the file fetch`,
      );
    }
  }
  assert.deepEqual(operationalProblems(freshness, attempts), []);
  assert.equal(
    operationalProblems(
      { offices: [{ slug: "new-delhi", operational_status: "down", operational_status_label: "Source check overdue" }] },
      { offices: { "embassy-ingest:new-delhi": { outcome: "success", attempted_at: "2026-12-27T15:07:32.254Z" } } },
    ).length,
    1,
    "the daily guard fails for a successful ingest shown with an operational problem",
  );
});

test("official surfaces keep their data-through separate from tracker observation", async () => {
  const [status, home, office, dataPage] = await Promise.all([
    readPage("status.html"),
    readPage("index.html"),
    readPage("new-delhi-visa-decisions.html"),
    readPage("data.html"),
  ]);
  const freshness = loadFreshness(ROOT);
  const newDelhi = freshness.bySlug["new-delhi"];
  const official = longDate(newDelhi.official_data_through);
  const observed = longDate(newDelhi.observed_data_through);
  const count = newDelhi.decisions.toLocaleString("en-IE");

  assert.ok(status.includes(
    `data-label="Official data through"><time datetime="${newDelhi.official_data_through}">${official}</time><br><span class="small-note" data-observation="tracker">Tracker observed through ${observed}`,
  ));
  assert.match(
    home,
    new RegExp(`${count} New Delhi decisions in the latest official file \\(report ${longDate(newDelhi.report_date)}\\)[\\s\\S]*Tracker observed decisions dated through ${observed}`),
  );
  assert.match(office, new RegExp(`${count} decisions`));
  // The source office page reads "latest official report: <date>"; the build
  // replaces that line with the canonical "report <date> · N decisions" one.
  // Both facts are what matters, so accept either rendering.
  assert.match(
    office,
    new RegExp(`(?:latest official report: |report )${longDate(newDelhi.report_date)}`),
  );
  assert.ok(office.includes(
    `office-freshness-observation">Tracker observed decisions dated through ${observed}; these are not in the ${official} official file.`,
  ));
  assert.ok(dataPage.includes(
    `New Delhi official decisions through ${official} · tracker observed through ${observed} (not in the official file)`,
  ));
  assert.match(status, /data-freshness-footer/);
  assert.match(status, /data-freshness-history/);
  assert.ok(status.includes(`data-iv-time="${newDelhi.last_success_at}"`));
  assert.match(status, /What these dates mean/);
});

test("missed publication windows stay visible instead of rolling forward", () => {
  const freshness = loadFreshness(ROOT);
  // A closed window names the window that was missed and the one it waits for
  // next; it must never advance quietly to the newer date. Assert the rule for
  // whichever offices the data leaves overdue, so a fresh file cannot fail the
  // scrape gate just by closing a gap.
  for (const office of freshness.offices) {
    if (!office.due_at) continue;
    if (office.overdue) {
      assert.ok(office.due_at < freshness.as_of, `${office.slug}: a missed window closed before the data date`);
      assert.equal(office.due_label, `Due since ${longDate(office.due_at)} — not yet published`, office.slug);
      assert.ok(office.next_due_at > office.due_at, office.slug);
      assert.equal(office.next_due_label, `Next expected ${longDate(office.next_due_at)}`, office.slug);
      // An office can be both overdue and unavailable; the unavailable source
      // is the stronger state and keeps its error tone rather than being
      // downgraded to the overdue warning.
      assert.equal(office.status_tone, office.status === "error" ? "error" : "warn", office.slug);
    } else {
      assert.doesNotMatch(office.due_label, /Due since/, office.slug);
      assert.equal(office.next_due_label, "", office.slug);
      assert.match(office.due_label, /^Expected \d{1,2} [A-Z][a-z]+ \d{4}$/, office.slug);
    }
  }

  const newDelhi = freshness.bySlug["new-delhi"];
  assert.ok(newDelhi.due_at >= newDelhi.report_date);
  // A late file is a real state of the world, not a gate failure: whichever way
  // the data lands, the flag and the label must agree with due_at instead of
  // assuming the latest New Delhi file is always current.
  assert.equal(
    newDelhi.overdue,
    newDelhi.due_at < freshness.as_of,
    "overdue follows the closed window, whichever way it lands",
  );
  if (newDelhi.overdue) {
    assert.equal(newDelhi.due_label, `Due since ${longDate(newDelhi.due_at)} — not yet published`);
  } else {
    assert.match(newDelhi.due_label, new RegExp(`Expected ${longDate(newDelhi.due_at)}`));
  }
});

test("citation pages use the oldest office check, not the newest build date", async () => {
  const freshness = loadFreshness(ROOT);
  const checkDates = freshness.offices
    .map((office) => String(office.last_success_at).slice(0, 10))
    .sort();
  const first = checkDates[0];
  const last = checkDates[checkDates.length - 1];
  // A single check day cites that day; a spread cites the whole range and must
  // not pass the newest check off as if it were the oldest.
  const copy =
    first === last
      ? `offices last successfully checked ${longDate(first)}`
      : `offices last successfully checked ${longDate(first)} to ${longDate(last)}`;
  for (const file of ["data.html", "about.html"]) {
    const html = await readPage(file);
    assert.ok(html.includes(copy), `${file} should cite the office check date(s)`);
    if (first !== last) {
      assert.doesNotMatch(html, new RegExp(`data checked ${longDate(last)}`), file);
    }
  }
  const dataPage = await readPage("data.html");
  const attention = freshness.offices
    .filter((office) => office.status === "error" || office.overdue)
    .map((office) => office.name);
  if (attention.length) {
    const copy = `${attention.length} office${attention.length === 1 ? "" : "s"} need${attention.length === 1 ? "s" : ""} attention: ${attention.join(", ")}`;
    assert.ok(dataPage.includes(copy), `data.html should name the offices that need attention (${copy})`);
  } else {
    assert.doesNotMatch(dataPage, /offices? needs? attention:/);
  }
  const reportsPage = await readPage("reports.html");
  assert.match(reportsPage, /data-freshness-attention/, "reports.html carries the day-change attention clause");
  assert.match(reportsPage, /data-freshness-view="footer"/, "reports.html footer rows update with the current date");
});

test("the daily page separates official file, observed day and decision date", async () => {
  const html = await readPage("daily-summaries.html");
  assert.match(html, /<strong>Official file day<\/strong>/);
  assert.match(html, /<strong>Tracker-observed day<\/strong>/);
  assert.match(html, /<strong>Decision date<\/strong>/);
  assert.match(html, /partial observation; not in the official file/);
  assert.doesNotMatch(html, /Published day<\/strong> - the date the embassy published the file/);
  assert.match(html, /Latest official file:/);
  assert.match(html, /Last office file check:/);
});

test("the latest monthly page states its data-through date and partial month", async () => {
  const html = await readPage("monthly-report.html");
  assert.match(html, /id="report-data-through">Data to \d{1,2} [A-Z][a-z]+ \d{4}\./);
  // "The latest month" is the month of the newest dated row, so it rolls over
  // as soon as the first December decision lands. Read it from the data instead
  // of pinning a calendar month, which would freeze this gate the same way.
  const data = await loadMonthlyData(ROOT);
  const month = datedMonths(data.rows)[0];
  const report = buildMonthlyReport(data.rows, month, data.officeList);
  if (report.partial_month) {
    const label = longDate(`${month}-01`).replace(/^1 /, "");
    const copy = `${label} is a partial month: totals cover dated decisions recorded so far.`;
    assert.ok(html.includes(copy), `the latest page should call ${label} a partial month`);
  } else {
    assert.doesNotMatch(html, /is a partial month/);
  }
});
