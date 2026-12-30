import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { buildInsightPages } from "../tools/build/insight-pages.mjs";
import { studyPage } from "../tools/build/insight-pages-core.mjs";
import { buildStudyCharts } from "../tools/build/data-study-charts.mjs";
import { loadInsightData } from "../tools/build/insight-data.mjs";
import { loadFreshness } from "../tools/data/freshness.mjs";
import { distinctReports } from "../tools/build/report-entries.mjs";
import { OFFICE_SLUGS } from "../shared/offices.js";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const read = (file) => readFile(path.join(ROOT, file), "utf8");
const longDate = (iso) => new Intl.DateTimeFormat("en-IE", {
  day: "numeric", month: "long", year: "numeric", timeZone: "UTC",
}).format(new Date(`${String(iso).slice(0, 10)}T00:00:00Z`));

function chartPayload(html) {
  const raw = html.match(/<script type="application\/json" id="study-chart-data">([\s\S]*?)<\/script>/)?.[1];
  assert.ok(raw, "study chart data block is missing");
  return JSON.parse(raw);
}

async function buildStudy(t) {
  const temp = await mkdtemp(path.join(os.tmpdir(), "data-study-comparison-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const dist = path.join(temp, "dist");
  await mkdir(dist, { recursive: true });
  buildInsightPages({ assetsRootDir: ROOT, distDir: dist });
  return { dist, html: await readFile(path.join(dist, "data-study.html"), "utf8") };
}

test("the study page builds the six-office comparison and chart canvases", async (t) => {
  const { html } = await buildStudy(t);
  const data = loadInsightData(ROOT);
  const dublinStored = data.manifest.offices.find((office) => office.slug === "dublin");
  const decisions = Number(dublinStored.decisions);
  const approved = Number(dublinStored.approved);
  const refused = Number(dublinStored.refused);
  const snapshotLine = `Last stored snapshot dated ${longDate(dublinStored.report_date)}: ` +
    `${decisions.toLocaleString("en-IE")} decisions, ${approved.toLocaleString("en-IE")} approved, ` +
    `${refused.toLocaleString("en-IE")} refused (${((approved / decisions) * 100).toFixed(1)}% approval share).`;
  assert.match(html, /<h2>Six-office comparison<\/h2>/);
  for (const id of ["study-chart-decisions", "study-chart-outcomes", "study-chart-approval-share", "study-chart-history"]) {
    assert.match(html, new RegExp(`<canvas id="${id}"`), `missing chart ${id}`);
  }
  assert.match(html, /<figcaption>Decisions per office — latest stored official file<\/figcaption>/);
  assert.match(html, /<figcaption>Approved and refused decisions per office — latest stored official file<\/figcaption>/);
  assert.match(html, /<figcaption>Approval share of published rows by office — not an approval rate<\/figcaption>/);
  assert.match(html, /<figcaption>Decisions over time per office — archived official reports \(log scale\)<\/figcaption>/);
  assert.doesNotMatch(html, /<script[^>]+src="\/scripts\/chartjs-4\.6\.4\.min\.js"/, "Chart.js must load only when the chart section approaches the viewport");
  assert.match(html, /<script src="\/scripts\/data-study-charts\.js" defer><\/script>/);
  assert.doesNotMatch(html, /https?:\/\/(?:cdn\.|unpkg|cdnjs)/i, "chart assets must stay same-origin");
  assert.match(html, /not an approval rate/i);
  assert.match(html, /Dublin's source is blocked with HTTP 403 \(Cloudflare challenge\)\./);
  assert.ok(html.includes(snapshotLine), `missing snapshot line for stored Dublin figures: ${snapshotLine}`);
  assert.match(html, /Dublin is not plotted because its source is blocked with HTTP 403/);
});

test("chart data values match the stored manifest, freshness and report archive files", async (t) => {
  const { html } = await buildStudy(t);
  const payload = chartPayload(html);
  const manifest = JSON.parse(await read("data/data_manifest.json"));
  const freshness = loadFreshness(ROOT);
  const archive = JSON.parse(await read("data/reports/index.json"));

  assert.deepEqual(payload.offices.map((office) => office.slug), OFFICE_SLUGS);
  assert.match(payload.approvalShareNote, /not an approval rate/);

  for (const slug of OFFICE_SLUGS) {
    const stored = manifest.offices.find((office) => office.slug === slug);
    const fresh = freshness.bySlug[slug];
    const row = payload.offices.find((office) => office.slug === slug);
    assert.ok(row, `${slug}: missing from chart payload`);
    assert.equal(row.decisions, Number(stored.decisions), `${slug}: decisions do not match manifest`);
    assert.equal(row.approved, Number(stored.approved), `${slug}: approved does not match manifest`);
    assert.equal(row.refused, Number(stored.refused), `${slug}: refused does not match manifest`);
    assert.equal(row.reportDate, String(stored.report_date).slice(0, 10), `${slug}: report date does not match manifest`);
    assert.equal(row.approvalShare, Number(((stored.approved / stored.decisions) * 100).toFixed(1)), `${slug}: approval share mismatch`);
    assert.equal(row.lastSuccessAt, String(fresh.last_success_at || fresh.checked_at || stored.fetched_at), `${slug}: last successful check mismatch`);
  }

  const dublinStored = manifest.offices.find((office) => office.slug === "dublin");
  const dublinFresh = freshness.bySlug.dublin;
  const dublin = payload.offices.find((office) => office.slug === "dublin");
  assert.equal(dublin.blocked, true);
  assert.equal(dublin.blockedReason, "HTTP 403 (Cloudflare challenge)");
  assert.equal(dublin.reportDate, String(dublinStored.report_date).slice(0, 10));
  assert.equal(dublin.lastSuccessAt, String(dublinFresh.last_success_at || dublinFresh.checked_at || dublinStored.fetched_at));
  assert.deepEqual(payload.blocked.map((office) => office.slug), ["dublin"]);
  assert.equal(payload.timeSeries.some((series) => series.slug === "dublin"), false);

  for (const series of payload.timeSeries) {
    assert.notEqual(series.slug, "dublin");
    const expected = distinctReports(archive.offices[series.slug] || [])
      .slice()
      .sort((a, b) => String(a.report_date).localeCompare(String(b.report_date)))
      .map((entry) => ({
        date: String(entry.report_date).slice(0, 10),
        decisions: Number(entry.decisions) || 0,
        approved: Number(entry.approved) || 0,
        refused: Number(entry.refused) || 0,
      }));
    assert.deepEqual(series.points, expected, `${series.slug}: archived series mismatch`);
  }
  assert.deepEqual(payload.timeSeries.map((series) => series.slug), ["new-delhi", "beijing", "abu-dhabi", "abuja", "ankara"]);

  for (const row of payload.offices) {
    const htmlRow = html.match(new RegExp(`<tr data-study-office="${row.slug}">([\\s\\S]*?)<\\/tr>`))?.[1] || "";
    assert.ok(htmlRow, `${row.slug}: comparison row missing`);
    assert.ok(htmlRow.includes(row.decisions.toLocaleString("en-IE")), `${row.slug}: decisions missing in row`);
    assert.ok(htmlRow.includes(row.approved.toLocaleString("en-IE")), `${row.slug}: approved missing in row`);
    assert.ok(htmlRow.includes(row.refused.toLocaleString("en-IE")), `${row.slug}: refused missing in row`);
    assert.ok(htmlRow.includes(longDate(row.reportDate)), `${row.slug}: report date missing in row`);
    assert.ok(htmlRow.includes(`${row.approvalShare.toFixed(1)}%`), `${row.slug}: approval share missing in row`);
  }
  const dublinRow = html.match(/<tr data-study-office="dublin">([\s\S]*?)<\/tr>/)?.[1] || "";
  assert.match(dublinRow, /Source blocked with HTTP 403/);
  assert.ok(dublinRow.includes(dublinFresh.last_success_label), `Dublin row is missing stored check label ${dublinFresh.last_success_label}`);
  assert.ok(dublinRow.includes(longDate(dublinStored.report_date)), `Dublin row is missing stored report date ${longDate(dublinStored.report_date)}`);
});

test("a future data change moves the chart figures without editing HTML", () => {
  const data = loadInsightData(ROOT);
  const beforeHtml = studyPage(data);
  const before = chartPayload(beforeHtml);
  const beforeDecisions = Number(data.manifest.offices.find((item) => item.slug === "new-delhi").decisions);

  const next = { report_date: "2027-02-05", decisions: 12345, approved: 10000, refused: 2345 };
  const office = data.offices.find((item) => item.slug === "new-delhi");
  Object.assign(office, next);
  const manifestOffice = data.manifest.offices.find((item) => item.slug === "new-delhi");
  Object.assign(manifestOffice, next);
  const fresh = data.freshness.bySlug["new-delhi"];
  fresh.report_date = next.report_date;
  fresh.last_success_at = "2027-02-06T10:00:00.000Z";
  fresh.last_success_label = "6 February 2027, 10:00 UTC";
  const entries = data.reports.offices["new-delhi"];
  entries.unshift({ report_date: next.report_date, decisions: next.decisions, approved: next.approved, refused: next.refused, source_file: "https://example.test/new-file" });

  const afterHtml = studyPage(data);
  const after = chartPayload(afterHtml);
  const changed = after.offices.find((item) => item.slug === "new-delhi");
  assert.equal(changed.decisions, 12345);
  assert.equal(changed.approved, 10000);
  assert.equal(changed.refused, 2345);
  assert.equal(changed.reportDate, "2027-02-05");
  assert.equal(changed.approvalShare, 81.0);
  assert.equal(changed.lastSuccessAt, "2027-02-06T10:00:00.000Z");
  const series = after.timeSeries.find((item) => item.slug === "new-delhi");
  assert.equal(series.points.at(-1).date, "2027-02-05");
  assert.equal(series.points.at(-1).decisions, 12345);
  assert.notEqual(afterHtml, beforeHtml);
  assert.ok(afterHtml.includes("5 February 2027"));
  assert.ok(afterHtml.includes("12,345"));
  const beforeRow = beforeHtml.match(/<tr data-study-office="new-delhi">([\s\S]*?)<\/tr>/)?.[1] || "";
  const afterRow = afterHtml.match(/<tr data-study-office="new-delhi">([\s\S]*?)<\/tr>/)?.[1] || "";
  assert.ok(beforeRow.includes(beforeDecisions.toLocaleString("en-IE")));
  assert.ok(afterRow.includes("12,345"));
  assert.equal(before.offices.find((item) => item.slug === "new-delhi").decisions, beforeDecisions);
});

test("the chart payload builder ignores blocked offices in the time series", () => {
  const data = loadInsightData(ROOT);
  const charts = buildStudyCharts(data);
  assert.equal(charts.timeSeries.some((item) => item.slug === "dublin"), false);
  const dublin = charts.blocked.find((item) => item.slug === "dublin");
  const stored = data.manifest.offices.find((item) => item.slug === "dublin");
  assert.ok(dublin);
  assert.equal(dublin.decisions, Number(stored.decisions));
  assert.equal(dublin.approvalShare, Number(((Number(stored.approved) / Number(stored.decisions)) * 100).toFixed(1)));
});
