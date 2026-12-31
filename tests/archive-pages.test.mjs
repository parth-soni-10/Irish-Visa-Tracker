import assert from "node:assert/strict";
import fs from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import * as cheerio from "cheerio";

import router from "../functions/_lib/core/_router.js";
import { buildArchivePages } from "../tools/build/archive-pages.mjs";
import { esc, num, pct } from "../tools/build/insight-data.mjs";
import {
  ARCHIVE_INDEX_ROUTE,
  archiveFilePath,
  loadArchivePeriods,
  loadDatedRows,
  weekStart,
} from "../tools/data/archive-periods.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const SITE = "https://irishvisaupdatetracker.pages.dev";
const ARCHIVE_OFFICES = ["abu-dhabi", "abuja", "ankara"];

function rawDatedRows() {
  const rows = [];
  for (const slug of ARCHIVE_OFFICES) {
    const payload = JSON.parse(fs.readFileSync(path.join(ROOT, "data", `embassy-${slug}.json`), "utf8"));
    for (const row of payload.decisions || []) {
      const date = String(row.date || "").slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
      rows.push({
        office: slug,
        date,
        number: String(row.number || ""),
        decision: String(row.decision || ""),
      });
    }
  }
  return rows;
}

function totals(rows) {
  const approved = rows.filter((row) => /^(approved|granted)$/i.test(row.decision)).length;
  const refused = rows.filter((row) => /^(refused|rejected)$/i.test(row.decision)).length;
  return { total: rows.length, approved, refused };
}

async function buildFull(dist) {
  await mkdir(dist, { recursive: true });
  return buildArchivePages({ assetsRootDir: ROOT, distDir: dist });
}

async function tempAssets(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "archive-assets-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, "data"), { recursive: true });
  for (const slug of ARCHIVE_OFFICES) {
    await copyFile(
      path.join(ROOT, "data", `embassy-${slug}.json`),
      path.join(root, "data", `embassy-${slug}.json`),
    );
  }
  return root;
}

test("archive pages exist only for stored dated periods and match the stored files", async (t) => {
  const temp = await mkdtemp(path.join(os.tmpdir(), "archive-pages-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const dist = path.join(temp, "dist");
  const result = await buildFull(dist);
  const periods = loadArchivePeriods(ROOT);
  assert.deepEqual(result.months.map((period) => period.key), periods.months.map((period) => period.key));
  assert.deepEqual(result.weeks.map((period) => period.key), periods.weeks.map((period) => period.key));
  const datedRows = loadDatedRows(ROOT);
  const expectedMonths = new Set(datedRows.map((row) => row.date.slice(0, 7)));
  const expectedWeeks = new Set(datedRows.map((row) => weekStart(row.date)));
  assert.equal(periods.months.length, expectedMonths.size);
  assert.equal(periods.weeks.length, expectedWeeks.size);
  assert.ok(periods.months.every((period) => period.total > 0));
  assert.ok(periods.weeks.every((period) => period.total > 0));
  assert.equal(result.pages, expectedMonths.size + expectedWeeks.size);

  const rows = rawDatedRows();
  const monthRows = rows.filter((row) => row.date.startsWith("2026-12"));
  const monthTotals = totals(monthRows);
  const monthHtml = await readFile(path.join(dist, "visa-decisions-archive/month/2026-12.html"), "utf8");
  const month = cheerio.load(monthHtml);
  assert.equal(month("title").text(), "Ireland visa decisions December 2026");
  assert.equal(month("h1").text(), "Ireland visa decisions December 2026");
  const stats = month(".study-stat strong").map((_, element) => month(element).text()).get();
  assert.deepEqual(stats.slice(0, 3), [
    num(monthTotals.total),
    num(monthTotals.approved),
    num(monthTotals.refused),
  ]);
  assert.equal(stats[3], pct(monthTotals.approved, monthTotals.total));
  assert.ok(monthHtml.includes(`<strong>${num(monthTotals.total)} decisions</strong>`));
  assert.ok(monthHtml.includes(`<strong>${num(monthTotals.approved)} approved</strong>`));
  assert.ok(monthHtml.includes(`<strong>${num(monthTotals.refused)} refused</strong>`));
  assert.match(monthHtml, /This is not an approval rate or a promise of an outcome\./);
  assert.match(monthHtml, /These figures cover dated decisions from Abu Dhabi, Abuja and Ankara, with report dates from/);
  assert.match(monthHtml, /New Delhi, Beijing and Dublin publish cumulative lists or snapshots/);

  const monthTable = month(".office-table tbody tr").map((_, element) => {
    const row = month(element);
    return {
      office: row.find("th").text().trim(),
      decisions: row.find("td").eq(0).text().trim(),
      approved: row.find("td").eq(1).text().trim(),
      refused: row.find("td").eq(2).text().trim(),
      share: row.find("td").eq(3).text().trim(),
      dates: row.find("td").eq(4).text().replace(/\s+/g, " ").trim(),
    };
  }).get();
  for (const slug of ARCHIVE_OFFICES) {
    const officeRows = monthRows.filter((row) => row.office === slug);
    const officeTotals = totals(officeRows);
    const tableRow = monthTable.find((row) => row.office.toLowerCase().replace(/\s+/g, "") === slug.replace(/-/g, ""));
    assert.ok(tableRow, `${slug}: missing office table row`);
    assert.equal(tableRow.decisions, num(officeTotals.total));
    assert.equal(tableRow.approved, num(officeTotals.approved));
    assert.equal(tableRow.refused, num(officeTotals.refused));
    assert.equal(tableRow.share, pct(officeTotals.approved, officeTotals.total));
    for (const date of new Set(officeRows.map((row) => row.date))) {
      const [year, monthNumber, day] = date.split("-");
      assert.match(tableRow.dates, new RegExp(`${Number(day)} ${["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][Number(monthNumber) - 1]} ${year}`));
    }
  }

  const weekRows = rows.filter((row) => weekStart(row.date) === "2026-12-21");
  const weekTotals = totals(weekRows);
  const weekPath = path.join(dist, "visa-decisions-archive/week/2026-12-21.html");
  const weekHtml = await readFile(weekPath, "utf8");
  const week = cheerio.load(weekHtml);
  assert.equal(week("title").text(), "Ireland visa decisions 21 to 27 December 2026");
  assert.deepEqual(week(".study-stat strong").map((_, element) => week(element).text()).get().slice(0, 3), [
    num(weekTotals.total),
    num(weekTotals.approved),
    num(weekTotals.refused),
  ]);
  assert.ok(weekHtml.includes("This is not an approval rate or a promise of an outcome."));
  assert.ok(weekHtml.includes("report dates from 24 December 2026 to 27 December 2026"));

  // The index links every real period page and no missing period.
  const indexHtml = await readFile(path.join(dist, "visa-decisions-archive.html"), "utf8");
  const index = cheerio.load(indexHtml);
  const links = index('a[href^="/visa-decisions-archive/"]').map((_, element) => index(element).attr("href")).get();
  const expectedRoutes = [...periods.months, ...periods.weeks].map((period) => period.route);
  assert.deepEqual([...links].sort(), [...expectedRoutes].sort());
  for (const route of links) {
    const relative = route.replace(/^\/visa-decisions-archive\//, "visa-decisions-archive/") + ".html";
    assert.ok(fs.existsSync(path.join(dist, relative)), `${route} is linked but missing`);
  }
  assert.ok(!fs.existsSync(path.join(dist, "visa-decisions-archive/week/2026-02-02.html")), "empty week has a page");
  assert.ok(!fs.existsSync(path.join(dist, "visa-decisions-archive/month/2025-12.html")), "empty month has a page");

  // Every generated page carries the rate note and a clear title.
  for (const route of expectedRoutes) {
    const html = await readFile(path.join(dist, route.replace(/^\//, "") + ".html"), "utf8");
    assert.match(html, /<title>Ireland visa decisions /, `${route}: title`);
    assert.match(html, /This is not an approval rate or a promise of an outcome\./, `${route}: missing rate note`);
  }
});

test("a data change moves archive counts and removes periods with no data", async (t) => {
  const root = await tempAssets(t);
  const dist = path.join(await mkdtemp(path.join(os.tmpdir(), "archive-change-")), "dist");
  t.after(() => rm(path.dirname(dist), { recursive: true, force: true }));

  // Start with one stored row: one month and one week exist.
  const minimal = {
    office: "abuja",
    report_date: "2026-12-25",
    decisions: [
      { date: "2026-12-25", number: "99999991", decision: "Approved" },
    ],
  };
  for (const slug of ARCHIVE_OFFICES) {
    const payload = slug === "abuja"
      ? minimal
      : { office: slug, report_date: "2026-12-25", decisions: [] };
    await writeFile(path.join(root, "data", `embassy-${slug}.json`), JSON.stringify(payload));
  }
  const first = buildArchivePages({ assetsRootDir: root, distDir: dist });
  assert.equal(first.months.length, 1);
  assert.equal(first.weeks.length, 1);
  assert.equal(first.pages, 2);
  assert.ok(fs.existsSync(path.join(dist, "visa-decisions-archive/month/2026-12.html")));
  assert.ok(fs.existsSync(path.join(dist, "visa-decisions-archive/week/2026-12-21.html")));
  assert.ok(!fs.existsSync(path.join(dist, "visa-decisions-archive/month/2026-11.html")), "stale month page remains");
  assert.ok(!fs.existsSync(path.join(dist, "visa-decisions-archive/week/2026-12-14.html")), "stale week page remains");

  const firstMonth = await readFile(path.join(dist, "visa-decisions-archive/month/2026-12.html"), "utf8");
  assert.ok(firstMonth.includes("<strong>1 decisions</strong>"));
  assert.ok(firstMonth.includes("100.0% approved share"));

  // Add one refused row in the same month and one approved row in an earlier week.
  minimal.decisions.push({ date: "2026-12-26", number: "99999992", decision: "Refused" });
  minimal.decisions.push({ date: "2026-12-14", number: "99999993", decision: "Approved" });
  await writeFile(path.join(root, "data", "embassy-abuja.json"), JSON.stringify(minimal));
  const second = buildArchivePages({ assetsRootDir: root, distDir: dist });
  assert.equal(second.months.length, 1);
  assert.equal(second.weeks.length, 2);
  assert.equal(second.pages, 3);

  const secondMonth = await readFile(path.join(dist, "visa-decisions-archive/month/2026-12.html"), "utf8");
  assert.ok(secondMonth.includes("<strong>3 decisions</strong>"));
  assert.ok(secondMonth.includes("<strong>2 approved</strong>"));
  assert.ok(secondMonth.includes("<strong>1 refused</strong>"));
  assert.ok(secondMonth.includes("66.7% approved share"));
  const secondWeek = await readFile(path.join(dist, "visa-decisions-archive/week/2026-12-21.html"), "utf8");
  assert.ok(secondWeek.includes("<strong>2 decisions</strong>"));
  assert.ok(secondWeek.includes("<strong>1 approved</strong>"));
  assert.ok(secondWeek.includes("<strong>1 refused</strong>"));
  assert.ok(secondWeek.includes("50.0% approved share"));
  const earlierWeek = await readFile(path.join(dist, "visa-decisions-archive/week/2026-12-14.html"), "utf8");
  assert.ok(earlierWeek.includes("<strong>1 decisions</strong>"));
  assert.ok(earlierWeek.includes("100.0% approved share"));

  // Remove the earlier week's row: that page must disappear and the old file must go.
  minimal.decisions = minimal.decisions.filter((row) => row.date !== "2026-12-14");
  await writeFile(path.join(root, "data", "embassy-abuja.json"), JSON.stringify(minimal));
  const third = buildArchivePages({ assetsRootDir: root, distDir: dist });
  assert.equal(third.weeks.length, 1);
  assert.ok(!fs.existsSync(path.join(dist, "visa-decisions-archive/week/2026-12-14.html")));
});

test("the site router serves the archive index and period pages", async () => {
  const env = {
    ASSETS: {
      async fetch(request) {
        const pathname = new URL(request.url).pathname;
        const relative = pathname.replace(/^\/+/, "");
        for (const candidate of [relative, `${relative}.html`]) {
          if (!candidate) continue;
          const file = path.join(ROOT, candidate);
          if (fs.existsSync(file) && fs.statSync(file).isFile()) {
            return new Response(fs.readFileSync(file), { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } });
          }
        }
        return new Response("", { status: 404 });
      },
    },
  };
  for (const [route, title] of [
    [ARCHIVE_INDEX_ROUTE, "Ireland visa decisions archive"],
    ["/visa-decisions-archive/month/2026-12", "Ireland visa decisions December 2026"],
    ["/visa-decisions-archive/week/2026-12-21", "Ireland visa decisions 21 to 27 December 2026"],
  ]) {
    const response = await router.fetch(new Request(`${SITE}${route}`, { headers: { Accept: "text/html" } }), env);
    assert.equal(response.status, 200, `${route}: status`);
    assert.ok((await response.text()).includes(`<title>${title}</title>`), `${route}: title`);
  }
});

test("daily pages, office pages and the sitemap link every archive page", async () => {
  for (const slug of ["new-delhi", "beijing", "abu-dhabi", "abuja", "ankara", "dublin"]) {
    const html = fs.readFileSync(path.join(ROOT, `${slug}-visa-decisions.html`), "utf8");
    assert.ok(html.includes('href="/visa-decisions-archive"'), `${slug}: office page has no archive link`);
  }
  for (const file of ["decisions/2026-12-22.html", "decisions.html"]) {
    const html = fs.readFileSync(path.join(ROOT, file), "utf8");
    assert.ok(html.includes('href="/visa-decisions-archive"'), `${file}: no archive link`);
  }
  const sitemap = fs.readFileSync(path.join(ROOT, "sitemap.xml"), "utf8");
  assert.ok(sitemap.includes(`<loc>${SITE}${ARCHIVE_INDEX_ROUTE}</loc>`));
  const periods = loadArchivePeriods(ROOT);
  for (const period of [...periods.months, ...periods.weeks]) {
    assert.ok(sitemap.includes(`<loc>${SITE}${period.route}</loc>`), `sitemap missing ${period.route}`);
    const file = path.join(ROOT, archiveFilePath(period));
    assert.ok(fs.existsSync(file), `archive file missing: ${file}`);
    const html = fs.readFileSync(file, "utf8");
    assert.ok(html.includes(`<link rel="canonical" href="${SITE}${period.route}">`), `${period.route}: canonical`);
  }
  assert.ok(sitemap.includes(`<loc>${SITE}${esc(ARCHIVE_INDEX_ROUTE)}</loc>`));
  assert.ok(!sitemap.includes("/visa-decisions-archive/week/2026-02-02"));
});
