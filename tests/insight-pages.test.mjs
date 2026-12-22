import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { copyFile, cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { buildInsightPages, publicationDateCopy } from "../tools/build/insight-pages.mjs";
import { loadFreshness } from "../tools/data/freshness.mjs";
import { OFFICE_SERIES_KIND } from "../tools/build/office-analysis.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const SITE = "https://irishvisaupdatetracker.pages.dev";
const MONTHS = ["January", "February", "March", "April", "May", "June", "July",
  "August", "September", "October", "November", "December"];

function longDate(value) {
  const raw = String(value).slice(0, 10);
  const [year, month, day] = raw.split("-");
  return `${Number(day)} ${MONTHS[Number(month) - 1]} ${year}`;
}

function weekdayLongDate(value) {
  const raw = String(value).slice(0, 10);
  const day = new Date(`${raw}T00:00:00Z`);
  const names = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  return `${names[day.getUTCDay()]} ${longDate(raw)}`;
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

test("citations use the range of last successful office checks", () => {
  const range = publicationDateCopy({
    offices: [{ report_date: "2026-11-01" }, { report_date: "2026-11-21" }],
    freshness: {
      as_of: "2026-11-21",
      offices: [
        { checked_at: "2026-11-21T09:59:37.599Z" },
        { checked_at: "2026-11-18T06:01:42.341Z" },
      ],
    },
  });
  assert.equal(
    range,
    "latest office publications dated 1 November 2026 to 21 November 2026; offices last successfully checked 18 November 2026 to 21 November 2026",
  );
  assert.doesNotMatch(range, /data checked 21 November 2026/);

  const sameDay = publicationDateCopy({
    offices: [{ report_date: "2026-11-21" }],
    freshness: {
      as_of: "2026-11-21",
      offices: [{ checked_at: "2026-11-21T09:59:37.599Z" }],
    },
  });
  assert.match(sameDay, /; data checked 21 November 2026$/);
});

async function build(t) {
  const temp = await mkdtemp(path.join(os.tmpdir(), "insight-pages-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const dist = path.join(temp, "dist");
  await mkdir(dist, { recursive: true });
  await copyFile(path.join(ROOT, "sitemap.xml"), path.join(dist, "sitemap.xml"));
  const result = buildInsightPages({ assetsRootDir: ROOT, distDir: dist });
  return { dist, result };
}

test("build renders the study, schedule, press, embed and community pages from the live data", async (t) => {
  const { dist, result } = await build(t);
  const manifest = JSON.parse(await readFile(path.join(ROOT, "data", "data_manifest.json"), "utf8"));
  const total = manifest.offices.reduce((sum, office) => sum + (Number(office.decisions) || 0), 0);
  const freshness = loadFreshness(ROOT);
  const checkDates = freshness.offices
    .map((office) => String(office.last_success_at).slice(0, 10))
    .sort();
  // The footer copy cites one check day, or the range when the offices were
  // read on different days.
  const checkRange =
    checkDates[0] === checkDates[checkDates.length - 1]
      ? `offices last successfully checked ${longDate(checkDates[0])}`
      : `offices last successfully checked ${longDate(checkDates[0])} to ${longDate(checkDates[checkDates.length - 1])}`;

  const study = await readFile(path.join(dist, "data-study.html"), "utf8");
  const weeklyTotalForTitle = manifest.offices
    .filter((office) => (OFFICE_SERIES_KIND[office.slug] || "weekly") === "weekly")
    .reduce((sum, office) => sum + (Number(office.decisions) || 0), 0);
  const studySeriesTotal = manifest.offices.reduce((sum, office) => sum + (Number(office.decisions) || 0), 0) - weeklyTotalForTitle;
  const studyTitle = (study.match(/<title>([^<]+)<\/title>/) || [])[1] || "";
  assert.match(studyTitle, new RegExp(`^Irish visa approval rates: ${studySeriesTotal.toLocaleString("en-IE")} decisions, \\d{1,2} [A-Z][a-z]{2} \\d{4}$`));
  assert.ok(studyTitle.length <= 60, `data study title is ${studyTitle.length} characters`);
  const studyDescription = (study.match(/<meta name="description" content="([^"]*)"/) || [])[1] || "";
  assert.ok(studyDescription.length > 0 && studyDescription.length <= 155, `data study description is ${studyDescription.length} characters`);
  assert.match(study, /<h1>Irish visa approval rates by office<\/h1>/);
  assert.match(study, /<p class="page-meta">Updated <time datetime="\d{4}-\d{2}-\d{2}">\d{1,2} [A-Z][a-z]+ \d{4}<\/time>/);
  assert.doesNotMatch(study, /href="\/press"/);
  assert.match(study, /href="\/about#press"/);
  for (const route of ["/new-delhi-visa-decisions", "/beijing-visa-decisions", "/abu-dhabi-visa-decisions", "/abuja-visa-decisions", "/ankara-visa-decisions", "/dublin-visa-decisions"]) {
    assert.ok(study.includes(`href="${route}"`), `study approval section links ${route}`);
  }
  // A cumulative list or snapshot is not comparable with one week of a period
  // report, so the study reports the latest-file rows by basis instead of
  // headlining a sum of both.
  const weeklyTotal = manifest.offices
    .filter((office) => (OFFICE_SERIES_KIND[office.slug] || "weekly") === "weekly")
    .reduce((sum, office) => sum + (Number(office.decisions) || 0), 0);
  const seriesTotal = total - weeklyTotal;
  assert.match(study, new RegExp(`${weeklyTotal.toLocaleString("en-IE")} dated decisions in the latest weekly reports`));
  assert.match(study, new RegExp(`${seriesTotal.toLocaleString("en-IE")} rows in the cumulative and snapshot files`));
  assert.doesNotMatch(study, new RegExp(`${total.toLocaleString("en-IE")} decisions in the latest official files`));
  // The study no longer repeats the site-wide summary cards; the live
  // per-office approval table still carries each office's rate.
  const newDelhi = manifest.offices.find((office) => office.slug === "new-delhi");
  assert.match(study, new RegExp(`${((newDelhi.approved / newDelhi.decisions) * 100).toFixed(1)}%`));
  assert.match(study, /Approval rates by office/);
  assert.match(study, /Method and limits/);
  assert.match(study, /office-summary.csv/);
  assert.doesNotMatch(study, /official reports through/);
  assert.match(study, /latest office publications dated [^)]+; (?:data checked|offices last successfully checked) [^)]+/);
  assert.match(study, /"@graph":/);
  assert.doesNotMatch(study, /"@type": "Dataset"/);
  assert.doesNotMatch(study, /<style[\s>]/i);
  assert.doesNotMatch(study, /<script(?![^>]*\bsrc=)(?![^>]*application\/ld\+json)/i);

  const schedule = await readFile(path.join(dist, "when-are-visa-decisions-published.html"), "utf8");
  assert.match(schedule, /Expected next publication by office/);
  assert.match(schedule, /Expected, not guaranteed/);
  // The page renders the windows the freshness model derives, so check the copy
  // against the data this build read instead of a date that moves with it.
  for (const office of freshness.offices) {
    if (!office.due_at) continue;
    const expected = office.due_at >= freshness.as_of ? office.due_at : office.next_due_at;
    assert.ok(schedule.includes(weekdayLongDate(expected)), `${office.slug} expected window`);
    if (office.overdue) {
      assert.ok(schedule.includes(`Due since ${weekdayLongDate(office.due_at)} — not yet published`), `${office.slug} missed window`);
      assert.ok(schedule.includes(`Next expected ${weekdayLongDate(office.next_due_at)}`), `${office.slug} next window`);
    }
  }
  assert.match(schedule, /Check health/);
  assert.match(schedule, /Last successful/);
  assert.match(schedule, /Observation history/);
  assert.match(schedule, /Dates and provenance/);
  assert.match(schedule, /What these dates mean/);
  assert.match(schedule, /api\/calendar\/offices\.ics/);

  assert.equal(existsSync(path.join(dist, "press.html")), false, "press.html was rebuilt as a page");
  const press = result.fragments["press.html"];
  assert.match(press, /Press and citation kit/);
  assert.match(press, /id="student-newsrooms"/);
  assert.match(press, /source citation, not copy approval/);
  assert.match(press, new RegExp(`${SITE}/data-study`));
  assert.match(press, /DOI/);
  assert.doesNotMatch(press, /official reports through/);
  // The press kit compares approval shares within a file kind and never sums a
  // one-week report with a year-long cumulative list into one decision total.
  assert.match(press, /Latest period reports/);
  assert.match(press, /Cumulative &amp; snapshot files/);
  assert.doesNotMatch(press, /Latest-file decisions/);
  assert.doesNotMatch(press, /The latest files range from/);
  assert.match(press, /The latest weekly reports run from \d+\.\d% to \d+\.\d% approved/);
  assert.match(press, /and each describes a whole list rather than one week/);
  assert.match(press, /latest office publications dated [^)]+; (?:data checked|offices last successfully checked) [^)]+/);

  const embed = await readFile(path.join(dist, "embed.html"), "utf8");
  assert.match(embed, /Embed the latest official file/);
  assert.match(embed, new RegExp(`${SITE}/badges/new-delhi.svg`));


  const openData = await readFile(path.join(dist, "data.html"), "utf8");
  assert.doesNotMatch(openData, /"@type": "Dataset"/);
  assert.doesNotMatch(openData, /"@type": "DataDownload"/);
  assert.match(openData, /<link rel="alternate" type="text\/markdown" href="\/data\.md">/);
  assert.doesNotMatch(openData, /ends with the latest official file/);
  assert.match(openData, /newest office publication is dated/);
  assert.match(openData, /Office dates differ; see the manifest/);
  assert.match(openData, /latest office publications dated [^)]+; (?:data checked|offices last successfully checked) [^)]+/);
  assert.match(openData, new RegExp(`six offices — latest publications dated [^·]+ · ${escapeRegExp(checkRange)}`));

  for (const file of ["data", "data-study", "when-are-visa-decisions-published", "embed"]) {
    const html = await readFile(path.join(dist, `${file}.html`), "utf8");
    assert.match(html, new RegExp(`<link rel="canonical" href="${SITE}/`), file);
    assert.match(html, /<main id="main-content"/, file);
    assert.doesNotMatch(html, /style="/i, `${file}: inline style attribute`);
  }
  assert.match(result.fragments["press.html"], new RegExp(`<link rel="canonical" href="${SITE}/`));
  assert.match(result.fragments["press.html"], /<main id="main-content"/);
  assert.doesNotMatch(result.fragments["press.html"], /style="/i, "press: inline style attribute");
});

test("writeSource writes the retired press body only under content/merged", async (t) => {
  const temp = await mkdtemp(path.join(os.tmpdir(), "insight-source-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  await cp(path.join(ROOT, "data"), path.join(temp, "data"), { recursive: true });
  buildInsightPages({ assetsRootDir: temp, writeSource: true, writeSourceDir: temp });
  assert.equal(existsSync(path.join(temp, "press.html")), false, "press.html was written as a source page");
  const fragment = await readFile(path.join(temp, "content", "merged", "press.html"), "utf8");
  assert.match(fragment, /Press and citation kit/);
  assert.doesNotMatch(fragment, /<html|<main|rel="canonical"/i, "press fragment still carries page chrome");
});

test("the today page does not link a date page removed as a duplicate snapshot", async (t) => {
  const temp = await mkdtemp(path.join(os.tmpdir(), "insight-duplicates-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  await cp(path.join(ROOT, "data"), path.join(temp, "data"), { recursive: true });
  const indexFile = path.join(temp, "data", "reports", "index.json");
  const index = JSON.parse(await readFile(indexFile, "utf8"));
  const dublin = index.offices.dublin.find((entry) => entry.report_date === "2026-11-30");
  index.offices.dublin.push({ ...dublin, report_date: "2026-10-27" });
  await writeFile(indexFile, JSON.stringify(index));
  const dist = path.join(temp, "dist");
  await mkdir(dist, { recursive: true });

  buildInsightPages({ assetsRootDir: temp, distDir: dist });
  const html = await readFile(path.join(dist, "irish-visa-decisions-today.html"), "utf8");
  assert.doesNotMatch(html, /\/decisions\/2026-10-27/, "today page linked a deduplicated date page");
});

test("the today page lists every office's newest file with a build stamp", async (t) => {
  const { dist } = await build(t);
  const html = await readFile(path.join(dist, "irish-visa-decisions-today.html"), "utf8");
  const manifest = JSON.parse(await readFile(path.join(ROOT, "data", "data_manifest.json"), "utf8"));
  // The heading states the page's own offer; the build day stays as a labelled
  // fact beside it, because a date inside the heading is wrong the day after.
  assert.match(html, /<h1>Irish visa decisions — newest file and what changed<\/h1>/);
  assert.match(html, /<p class="page-meta">Snapshot <time datetime="\d{4}-\d{2}-\d{2}">\d{1,2} [A-Z][a-z]+ \d{4}<\/time>/);
  // The homepage owns "Ireland Visa Decisions Today"; this page owns what
  // changed, and neither its title nor its description carries a build-time
  // date that a "today" claim cannot keep true.
  assert.equal((html.match(/<title>([^<]*)<\/title>/) || [])[1], 'Irish Visa Decisions — Newest File and What Changed');
  assert.match(html, /<meta name="description" content="The newest official file from each of Ireland/);
  assert.match(html, /what changed against the previous report/);
  assert.match(html, /data-snapshot-day="\d{4}-\d{2}-\d{2}"/);
  assert.match(html, /<strong>Last checked:<\/strong> <time datetime="/);
  assert.match(html, /<strong>Next expected New Delhi update:<\/strong> <time datetime="/);
  assert.match(html, /<strong>Newest official file:<\/strong> <time datetime="/);
  assert.match(html, /<section class="page-answer"/);
  assert.match(html, /What this page answers/);
  assert.match(html, /<section id="faq">/);
  assert.match(html, /"@type": "FAQPage"/);
  assert.match(html, /New Delhi Ireland visa decisions/);
  assert.match(html, /<strong>Page built:<\/strong> <time datetime="[^"]+">[^<]+<\/time> Dublin time/);
  assert.doesNotMatch(html, /<strong>Last updated:<\/strong>/);
  assert.match(html, /<section id="changes">/);
  assert.match(html, /<section id="latest">/);
  assert.match(html, /<section id="what-today-means">/);
  assert.match(html, /<section id="check">/);
  assert.match(html, /Daily cross-office views:/);
  assert.match(html, /href="\/decisions\/\d{4}-\d{2}-\d{2}">Latest published view:/);
  assert.match(html, /href="\/decisions\/\d{4}-\d{2}-\d{2}">Previous view:/);
  assert.match(html, /Newer view: none yet/);
  assert.match(html, /<section id="dated-views">/);
  const datedLinks = [...html.matchAll(/href="\/decisions\/\d{4}-\d{2}-\d{2}"/g)];
  assert.ok(datedLinks.length >= 10, `expected the dated-view list, found ${datedLinks.length} links`);
  assert.match(html, /href="\/decisions\/\d{4}-\d{2}-\d{2}">\d{1,2} [A-Z][a-z]+ \d{4}<\/a>/);
  assert.match(html, /New file today|No newer file today/);
  assert.doesNotMatch(html, /"@type": "Dataset"/);
  assert.match(html, /"@type": "ItemList"/);
  const tables = [...html.matchAll(/<table class="office-table[^"]*">([\s\S]*?)<\/table>/g)].map((match) => match[1]);
  assert.equal(tables.length, 2);
  const mainTable = tables.find((table) => table.includes("Newest official file from each office")) || "";
  assert.ok(mainTable, "latest-by-office table is missing");
  assert.match(mainTable, /<caption>Newest official file from each office as of \d{1,2} [A-Z][a-z]+ \d{4}<\/caption>/);
  const tbody = mainTable.match(/<tbody>([\s\S]*?)<\/tbody>/)?.[1] || "";
  const rows = [...tbody.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((match) => match[1]);
  assert.equal(rows.length, manifest.offices.length);
  for (const office of manifest.offices) {
    const reportDate = String(office.report_date || "").slice(0, 10);
    const row = rows.find((candidate) => candidate.includes(`href="/${office.slug}-visa-decisions"`));
    assert.ok(row, `${office.slug} row is missing from the today table`);
    const anchor = office.slug === "new-delhi" ? "New Delhi Ireland visa decisions" : `${office.name} Ireland visa decisions`;
    assert.ok(row.includes(`>${anchor}</a>`), `${office.slug} exact-match anchor is missing from its table row`);
    assert.ok(reportDate, `${office.slug} report date is missing from the manifest`);
    assert.match(row, new RegExp(`data-label="Latest publication"><time datetime="${reportDate}"`));
    assert.match(row, new RegExp(`data-label="Decisions">${office.decisions.toLocaleString("en-IE")}</td>`));
    assert.match(row, new RegExp(`data-label="Approved">${office.approved.toLocaleString("en-IE")}</td>`));
    assert.match(row, new RegExp(`data-label="Refused">${office.refused.toLocaleString("en-IE")}</td>`));
    assert.match(row, /data-label="Last office file check"><time datetime="/);
  }

  const changeTable = tables.find((table) => table.includes("Latest distinct file from each office")) || "";
  assert.ok(changeTable, "daily change table is missing");
  const changeBody = changeTable.match(/<tbody>([\s\S]*?)<\/tbody>/)?.[1] || "";
  const changeRows = [...changeBody.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((match) => match[1]);
  assert.equal(changeRows.length, manifest.offices.length);
  const archive = JSON.parse(await readFile(path.join(ROOT, "data", "reports", "index.json"), "utf8"));
  const signature = (entry) => [entry.checksum, entry.decisions, entry.approved, entry.refused, entry.source_file].join("|");
  for (const office of manifest.offices) {
    const entries = (archive.offices[office.slug] || [])
      .filter((entry) => entry && /^\d{4}-\d{2}-\d{2}/.test(String(entry.report_date || "")))
      .slice()
      .sort((a, b) => String(b.report_date).localeCompare(String(a.report_date)));
    const latest = entries[0];
    assert.ok(latest, `${office.slug} has no archived report`);
    const previous = entries.slice(1).find((entry) => signature(entry) !== signature(latest));
    const row = changeRows.find((candidate) => candidate.includes(`href="/${office.slug}-visa-decisions"`));
    assert.ok(row, `${office.slug} row is missing from the change table`);
    assert.match(row, new RegExp(`data-label="Latest file"><time datetime="${String(latest.report_date).slice(0, 10)}"`));
    if (previous) {
      assert.match(row, new RegExp(`data-label="Previous file"><time datetime="${String(previous.report_date).slice(0, 10)}"`));
      const delta = Number(latest.decisions) - Number(previous.decisions);
      const formatted = delta > 0
        ? `+${Math.abs(delta).toLocaleString("en-IE")}`
        : delta < 0
          ? `-${Math.abs(delta).toLocaleString("en-IE")}`
          : "0";
      assert.ok(row.includes(`(${formatted})`), `${office.slug} decision change is missing`);
    } else {
      assert.match(row, /data-label="Previous file">No earlier distinct file/);
      assert.match(row, /data-label="Decisions">[\d,]+ <span class="small-note">\(first file\)<\/span>/);
    }
  }
  const todayIso = html.match(/<strong>Snapshot day:<\/strong> <time datetime="([^"]+)"/)?.[1] || "";
  assert.ok(todayIso, "today stamp is missing");
  const noNew = manifest.offices.filter((office) => String(office.report_date || "").slice(0, 10) !== todayIso);
  const noNewCallout = html.match(/<strong>Nothing new today:<\/strong>([\s\S]*?)<\/p>/)?.[1] || "";
  if (noNew.length) {
    for (const office of noNew) {
      assert.ok(noNewCallout.includes(`${office.name} (latest `), `${office.slug} missing from the nothing-new callout`);
    }
  } else {
    assert.match(noNewCallout, /Every office has a file dated today/);
  }

  assert.match(html, /<link rel="canonical" href="https:\/\/irishvisaupdatetracker\.pages\.dev\/irish-visa-decisions-today">/);
  const sitemap = await readFile(path.join(dist, "sitemap.xml"), "utf8");
  assert.match(sitemap, /<loc>https:\/\/irishvisaupdatetracker\.pages\.dev\/irish-visa-decisions-today<\/loc>/);
  assert.match(sitemap, /<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/);
});

test("every archived report gets a source-linked permalink and no duplicate snapshot pages", async (t) => {
  const { dist, result } = await build(t);
  const archive = JSON.parse(await readFile(path.join(ROOT, "data", "reports", "index.json"), "utf8"));
  const latest = archive.offices["new-delhi"][0];
  const page = await readFile(
    path.join(dist, "reports", "new-delhi", `${latest.report_date}.html`),
    "utf8",
  );
  assert.match(page, /<title>New Delhi Irish visa decision list — \d{1,2} [A-Z][a-z]{2} \d{4} — [\d,]+<\/title>/);
  assert.match(page, new RegExp(`<title>New Delhi Irish visa decision list — [^<]* — ${latest.decisions.toLocaleString("en-IE")}<\\/title>`));
  for (const [slug, entries] of Object.entries(archive.offices)) {
    for (const entry of entries) {
      const date = String(entry.report_date).slice(0, 10);
      const html = await readFile(path.join(dist, "reports", slug, `${date}.html`), "utf8");
      const title = (html.match(/<title>([^<]+)<\/title>/) || [])[1] || "";
      assert.ok(title.length <= 70, `${slug}/${date} title is ${title.length} chars`);
    }
  }
  assert.match(page, new RegExp(latest.decisions.toLocaleString("en-IE")));
  assert.match(page, new RegExp(latest.approved.toLocaleString("en-IE")));
  assert.match(page, new RegExp(latest.checksum));
  assert.match(page, new RegExp(latest.source_file.replace(/&/g, "&amp;")));
  assert.match(page, new RegExp(`${SITE}/reports/new-delhi/${latest.report_date}`));
  assert.match(page, /BreadcrumbList/);
  assert.match(page, /href="\/irish-visa-decisions-today#changes">What changed since the previous report<\/a>/);

  const dublinDates = new Set(
    archive.offices.dublin.map((entry) => `${entry.decisions}|${entry.approved}|${entry.refused}|${entry.source_file}`),
  );
  const dublinFiles = (await readdir(path.join(dist, "reports", "dublin")))
    .filter((name) => name.endsWith(".html"));
  // One page per distinct snapshot, unbounded: capping the expected count at 8
  // made the test pass only while Dublin had that few distinct lists.
  assert.equal(dublinFiles.length, dublinDates.size, "repeated identical snapshots should not get duplicate pages");
  assert.ok(result.reportPages > 10);

  // The public index is a page list, not a check log: every date it publishes
  // must have a generated report page. Dated report pages are noindex, follow
  // and stay out of the sitemap; their office page links each one.
  const sitemap = await readFile(path.join(dist, "sitemap.xml"), "utf8");
  for (const [slug, entries] of Object.entries(archive.offices)) {
    for (const entry of entries) {
      const date = String(entry.report_date).slice(0, 10);
      const file = path.join(dist, "reports", slug, `${date}.html`);
      assert.equal(existsSync(file), true, `${slug} ${date} is in reports/index.json without a page`);
      assert.match(
        await readFile(file, "utf8"),
        /<meta name="robots" content="noindex, follow">/,
        `${slug} ${date} report page lacks noindex, follow`,
      );
      assert.doesNotMatch(
        sitemap,
        new RegExp(`/reports/${slug}/${date}<`),
        `${slug} ${date} report page is in the sitemap`,
      );
    }
  }

  const officeIndex = await readFile(path.join(dist, "reports", "new-delhi.html"), "utf8");
  assert.match(officeIndex, /New Delhi official reports/);
  assert.match(officeIndex, new RegExp(`/reports/new-delhi/${latest.report_date}`));

  const reportsIndex = await readFile(path.join(dist, "reports.html"), "utf8");
  assert.match(reportsIndex, /Every official report in the archive/);
  assert.match(reportsIndex, new RegExp(`/reports/new-delhi/${latest.report_date}`));
  assert.match(reportsIndex, /Tracker observed/);
  assert.match(reportsIndex, /data-label="Official source"/);
  assert.match(reportsIndex, /Official source<\/a>/);
  assert.match(reportsIndex, /Official sources/i);
  assert.match(reportsIndex, /Dates and provenance/);
  assert.match(reportsIndex, /href="\/new-delhi-visa-decisions">New Delhi visa decisions<\/a>/);
  assert.match(reportsIndex, /href="\/irish-visa-decisions-today">Newest files by office<\/a>/);
  assert.match(reportsIndex, /href="\/irish-visa-decisions-today#changes">What changed since the previous report<\/a>/);

  // The wide report tables stack on phones, so every value cell needs its
  // column label in the markup and the permalink key/value tables are marked.
  assert.match(reportsIndex, /class="office-table stack-table"/);
  assert.match(reportsIndex, /data-label="Office"/);
  assert.match(reportsIndex, /data-label="Approval rate"/);
  assert.match(officeIndex, /class="office-table stack-table"/);
  assert.match(officeIndex, /data-label="Change"/);
  assert.equal(
    [...reportsIndex.matchAll(/<td(?![^>]*data-label)[^>]*>/g)].length,
    0,
    "every report archive value cell needs a data-label",
  );
  assert.match(page, /class="office-table meta-table"/);
  assert.match(page, /Observed by tracker/);
  assert.match(page, /not the publication time/);
  assert.match(page, /Report a correction for this report/);
  assert.match(page, /contact\?office=new-delhi&amp;report_date=/);
});

test("badges, study exports, snapshots and sitemap entries are generated", async (t) => {
  const { dist, result } = await build(t);
  const manifest = JSON.parse(await readFile(path.join(ROOT, "data", "data_manifest.json"), "utf8"));
  const delhi = manifest.offices.find((office) => office.slug === "new-delhi");
  const freshness = loadFreshness(ROOT);
  const badge = await readFile(path.join(dist, "badges", "new-delhi.svg"), "utf8");
  assert.match(badge, /^<svg /);
  assert.match(badge, /New Delhi/);
  assert.match(badge, new RegExp(delhi.decisions.toLocaleString("en-IE")));
  assert.match(badge, /role="img"/);
  assert.ok(badge.includes(`Last office file check ${freshness.bySlug["new-delhi"].last_success_label}`));
  assert.match(badge, /Static snapshot, not a live feed/);
  assert.match(badge, /Current|Check status/);
  const allBadge = await readFile(path.join(dist, "badges", "all.svg"), "utf8");
  assert.match(allBadge, /All six offices/);
  assert.match(allBadge, /Current|Check status/);
  const beijingBadge = await readFile(path.join(dist, "badges", "beijing.svg"), "utf8");
  const beijingFreshness = freshness.bySlug.beijing;
  assert.ok(beijingBadge.includes(`Last office file check ${beijingFreshness.last_success_label}`));
  if (beijingFreshness.status === "error") {
    assert.match(beijingBadge, /latest check failed/);
  } else {
    assert.doesNotMatch(beijingBadge, /latest check failed/);
  }

  const summary = await readFile(path.join(dist, "data", "study", "office-summary.csv"), "utf8");
  assert.match(summary, /^office,slug,latest_report_date,decisions,approved,refused/);
  assert.match(summary, /new-delhi/);
  const monthly = await readFile(path.join(dist, "data", "study", "monthly-volume.csv"), "utf8");
  assert.match(monthly, /^month,label,abu_dhabi,abuja,ankara,new_delhi_file_growth,total/);
  const chart = await readFile(path.join(dist, "data", "study", "approval-rates.svg"), "utf8");
  assert.match(chart, /Approval rate by office/);

  const metadata = JSON.parse(
    await readFile(path.join(dist, "data", "snapshots", result.asOf, "metadata.json"), "utf8"),
  );
  assert.equal(metadata.version, result.asOf);
  assert.equal(metadata.offices.length, manifest.offices.length);
  assert.equal(metadata.doi, null);
  assert.equal(metadata.citation_file, `/data/snapshots/${result.asOf}/CITATION.cff`);
  const citation = await readFile(
    path.join(dist, "data", "snapshots", result.asOf, "CITATION.cff"),
    "utf8",
  );
  assert.match(citation, /^cff-version: 1\.2\.0/);
  assert.match(citation, /date-released: "\d{4}-\d{2}-\d{2}"/);
  const zenodo = JSON.parse(await readFile(
    path.join(dist, "data", "snapshots", result.asOf, "zenodo.json"),
    "utf8",
  ));
  assert.equal(zenodo.version, result.asOf);
  assert.equal(zenodo.access_right, "open");

  const sitemap = await readFile(path.join(dist, "sitemap.xml"), "utf8");
  for (const route of ["/data", "/data-study", "/reports", "/reports/new-delhi"]) {
    assert.match(sitemap, new RegExp(`${SITE}${route}<`), route);
  }
  assert.doesNotMatch(sitemap, new RegExp(`${SITE}/reports/new-delhi/${delhi.report_date}<`),
    "a dated report page is in the sitemap");
});
