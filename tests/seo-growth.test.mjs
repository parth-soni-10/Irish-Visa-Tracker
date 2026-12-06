import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { injectHomepageDates, injectLatestReports, injectNewestPublicationLine, newestPublicationLine } from "../tools/deploy-pages.mjs";
import { loadFreshness } from "../tools/freshness.mjs";
import { DEFAULT_SITE_ORIGIN, siteOrigin } from "../tools/site-config.mjs";
import { buildLastmodMap, updateSitemap } from "../tools/sitemap-lastmod.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const MONTHS = ["January", "February", "March", "April", "May", "June", "July",
  "August", "September", "October", "November", "December"];

function longDate(value) {
  const raw = String(value).slice(0, 10);
  const [year, month, day] = raw.split("-");
  return `${Number(day)} ${MONTHS[Number(month) - 1]} ${year}`;
}

async function latestRunDate(name) {
  const rows = JSON.parse(await readFile(path.join(ROOT, "data", name), "utf8"));
  return rows.map((row) => String(row.run_date).slice(0, 10)).sort().at(-1);
}

test("custom origins are https-only bare origins (+2 more)", async (t) => {
  await (async () => {
  assert.equal(siteOrigin({}), DEFAULT_SITE_ORIGIN);
  assert.equal(siteOrigin({ SITE_ORIGIN: "https://example.ie" }), "https://example.ie");
  assert.equal(siteOrigin({ SITE_ORIGIN: "https://example.ie/" }), "https://example.ie");
  assert.equal(siteOrigin({ SITE_ORIGIN: "http://example.ie" }), DEFAULT_SITE_ORIGIN);
  assert.equal(siteOrigin({ SITE_ORIGIN: "https://example.ie/path" }), DEFAULT_SITE_ORIGIN);
  assert.equal(siteOrigin({ SITE_ORIGIN: "https://user:pass@example.ie" }), DEFAULT_SITE_ORIGIN);
})();
  await (async (t) => {
  const temp = await mkdtemp(path.join(os.tmpdir(), "status-latest-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  await copyFile(path.join(ROOT, "status.html"), path.join(temp, "status.html"));
  injectLatestReports({ assetsRootDir: ROOT, distDir: temp });
  const html = await readFile(path.join(temp, "status.html"), "utf8");
  const freshness = loadFreshness(ROOT);
  const beijing = freshness.bySlug.beijing;
  assert.match(html, /<th scope="col">Last office file check<\/th>/);
  assert.match(html, /<th scope="col">What this means for your search<\/th>/);
  assert.match(html, /<th scope="col">Details<\/th>/);
  assert.match(html, /id="latest-reports-generated"[^>]*datetime="\d{4}-\d{2}-\d{2}T[^"]+Z"/);
  assert.match(html, /id="latest-reports-generated"[^>]*>[^<]*UTC<\/time>/);
  assert.ok(html.includes(beijing.age_label_at_build), "Beijing shows its build-time age");
  if (beijing.due_short_label) assert.ok(html.includes(beijing.due_short_label), "Beijing shows its due label");
  // Every office shows both its last successful check and its latest attempt,
  // and an office whose latest attempt failed keeps the two visibly distinct.
  for (const office of freshness.offices) {
    assert.ok(office.last_success_label, `${office.slug} should have a last successful check label`);
    assert.ok(html.includes(office.last_success_label), `status should show ${office.slug}'s last successful check`);
    if (office.last_attempt_label) {
      assert.ok(html.includes(office.last_attempt_label), `status should show ${office.slug}'s last attempt`);
    }
    if (office.status === "error") {
      assert.notEqual(
        office.last_success_label,
        office.last_attempt_label,
        `${office.slug}: a failed attempt must not look like a successful check`,
      );
      assert.ok(
        html.includes(`The ${office.name} source was unavailable at the last check.`),
        `${office.slug} explains the search impact`,
      );
    }
  }
  if (!freshness.offices.some((office) => office.status === "error")) {
    assert.doesNotMatch(
      html,
      /The [^<]+ source was unavailable at the last check\./,
      "no office claims a failed refresh when every office was read",
    );
  }
  const manifest = JSON.parse(await readFile(path.join(ROOT, "data", "data_manifest.json"), "utf8"));
  for (const office of manifest.offices) {
    assert.match(html, new RegExp(`<strong>${office.name}</strong>`), office.slug);
    assert.match(html, new RegExp(`href="/${office.slug}-visa-decisions"`), office.slug);
  }
  if (freshness.bySlug.abuja.overdue) {
    assert.ok(html.includes("The Abuja report is overdue"), "Abuja explains the search impact");
  }
  const newDelhi = freshness.bySlug["new-delhi"];
  assert.ok(html.includes(`<time datetime="${newDelhi.report_date}">${longDate(newDelhi.report_date)}</time>`));
  const tbody = html.match(/<tbody[^>]*data-latest-reports[^>]*>([\s\S]*?)<\/tbody>/)[1];
  assert.doesNotMatch(tbody, /Loading/);
})(t);
  await (async (t) => {
  const temp = await mkdtemp(path.join(os.tmpdir(), "today-line-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const pagePath = path.join(temp, "index.html");
  await copyFile(path.join(ROOT, "index.html"), pagePath);
  // Seed a stale sentence so this test proves the injector replaces it rather
  // than merely preserving a checked-in line that already happens to be right.
  const source = await readFile(pagePath, "utf8");
  const stale = source.replace(
    /(<p[^>]*data-newest-publication-line[^>]*>)[\s\S]*?(<\/p>)/,
    "$1STALE NEWEST LINE$2",
  );
  assert.notEqual(stale, source, "the homepage fixture has a newest-publication line");
  await writeFile(pagePath, stale);
  injectNewestPublicationLine({ assetsRootDir: ROOT, distDir: temp });
  const html = await readFile(pagePath, "utf8");
  assert.doesNotMatch(html, /STALE NEWEST LINE/, "the injector replaced the stale line");
  const line = html.match(/<p[^>]*data-newest-publication-line[^>]*>([\s\S]*?)<\/p>/)[1];
  assert.match(line, /Newest official publications?: \d{1,2} [A-Z][a-z]+ 2026/);
  assert.match(line, /The tracker checks every weekday\./);
  assert.doesNotMatch(line, /As of/);
  const freshness = loadFreshness(ROOT);
  const latest = freshness.offices
    .map((office) => String(office.report_date || "").slice(0, 10))
    .filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date))
    .sort()
    .at(-1);
  assert.ok(line.includes(longDate(latest)), "the line names the newest publication date");
  assert.match(html, /data-newest-publication-line/);
})(t);
});

test("the homepage newest-publication line stays true past the build day", () => {
  assert.equal(
    newestPublicationLine({ offices: [
      { slug: "abu-dhabi", name: "Abu Dhabi", report_date: "2026-12-04" },
      { slug: "new-delhi", name: "New Delhi", report_date: "2026-12-03" },
    ] }),
    "Newest official publication: 4 December 2026 (Abu Dhabi). The tracker checks every weekday.",
  );
  assert.equal(
    newestPublicationLine({ offices: [
      { slug: "abu-dhabi", name: "Abu Dhabi", report_date: "2026-12-04" },
      { slug: "dublin", name: "Dublin", report_date: "2026-12-04" },
    ] }),
    "Newest official publications: 4 December 2026 (Abu Dhabi, Dublin). The tracker checks every weekday.",
  );
  assert.equal(
    newestPublicationLine({ offices: [
      { slug: "x", name: "Abu & Dhabi <office>", report_date: "2026-12-04" },
    ] }),
    "Newest official publication: 4 December 2026 (Abu &amp; Dhabi &lt;office&gt;). The tracker checks every weekday.",
  );
  // A file published today is still the newest file tomorrow: the sentence
  // carries that file's date, not the build day, so it needs no rewriting.
  const sameDay = newestPublicationLine({ offices: [
    { slug: "new-delhi", name: "New Delhi", report_date: "2026-12-06" },
  ] });
  assert.equal(sameDay, "Newest official publication: 6 December 2026 (New Delhi). The tracker checks every weekday.");
  assert.doesNotMatch(sameDay, /\bAs of\b|\btoday\b/i);
  assert.equal(newestPublicationLine({ offices: [] }), "");
});

test("the homepage Dataset dates come from their own data files (+2 more)", async (t) => {
  await (async (t) => {
  const temp = await mkdtemp(path.join(os.tmpdir(), "homepage-dates-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const source = await readFile(path.join(ROOT, "index.html"), "utf8");
  // Simulate the stale checked-in value the injection must replace.
  const stale = source.replace(/"dateModified": "\d{4}-\d{2}-\d{2}"/g, '"dateModified": "2026-11-07"');
  await writeFile(path.join(temp, "index.html"), stale);
  injectHomepageDates({ assetsRootDir: ROOT, distDir: temp });
  const html = await readFile(path.join(temp, "index.html"), "utf8");
  assert.doesNotMatch(html, /"dateModified": "2026-11-07"/);
  const freshness = loadFreshness(ROOT);
  const visaDate = String(freshness.bySlug["new-delhi"].last_success_at).slice(0, 10);
  const stampDate = await latestRunDate("stamp_1g.json");
  const permitDate = await latestRunDate("work_permits.json");
  assert.match(html, new RegExp(`#dataset-visa-decisions"[\\s\\S]*?"dateModified": "${visaDate}"`));
  assert.match(html, new RegExp(`#dataset-stamp-1g"[\\s\\S]*?"dateModified": "${stampDate}"`));
  assert.match(html, new RegExp(`#dataset-work-permits"[\\s\\S]*?"dateModified": "${permitDate}"`));
})(t);
  await (async () => {
  const map = buildLastmodMap(ROOT);
  const manifest = JSON.parse(await readFile(path.join(ROOT, "data", "data_manifest.json"), "utf8"));
  const contentDates = JSON.parse(await readFile(path.join(ROOT, "data", "content-dates.json"), "utf8"));
  for (const office of manifest.offices) {
    const route = `/${office.slug}-visa-decisions`;
    const editorial = contentDates.pages[route];
    // A copy edit on an office page can be newer than its latest report.
    const expected = editorial && editorial > office.report_date ? editorial : office.report_date;
    assert.equal(map.get(route), expected, office.slug);
  }
  assert.equal(map.get("/about"), "2026-11-28");
  assert.equal(map.get("/how-to-read-irish-visa-decision-list"), "2026-11-28");
  assert.equal(map.get("/methodology"), "2026-11-28");
  assert.equal(map.get("/monthly-report/2026-10"), "2026-10-31");
  assert.ok(map.get("/stamp-1g-processing-dates"));
  assert.ok(map.get("/employment-permit-processing-dates"));

  const temp = await mkdtemp(path.join(os.tmpdir(), "sitemap-lastmod-"));
  try {
    const file = path.join(temp, "sitemap.xml");
    await copyFile(path.join(ROOT, "sitemap.xml"), file);
    const result = updateSitemap(file, map);
    assert.ok(result.updated > 20, `expected updated > 20, got ${result.updated}`);
    // The committed sitemap is the post-prune list: every route in it is a real
    // page at the repo root and has a lastmod. A non-zero count here means a
    // retired URL was re-added, which is exactly what the redirect pruning and
    // the lastmod map exist to prevent.
    assert.equal(result.pruned, 0);
    assert.equal(result.withoutLastmod, 0);
    const xml = await readFile(file, "utf8");
    for (const [, block] of xml.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
      assert.match(block, /<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/);
    }
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
})();
  await (async () => {
  const files = [
    "office-new-delhi.png", "office-beijing.png", "office-abu-dhabi.png",
    "office-abuja.png", "office-ankara.png", "office-dublin.png",
    "month-2026-01.png", "month-2026-10.png", "month-2026-11.png",
  ];
  for (const file of files) {
    const buffer = await readFile(path.join(ROOT, "assets", "social", file));
    assert.equal(buffer.subarray(1, 4).toString(), "PNG", file);
    assert.equal(buffer.readUInt32BE(16), 1200, file);
    assert.equal(buffer.readUInt32BE(20), 630, file);
  }
})();
});

test("daily summaries is scoped to New Delhi and links the cross-office view (+2 more)", async () => {
  await (async () => {
  const html = await readFile(path.join(ROOT, "daily-summaries.html"), "utf8");
  assert.match(html, /<title>New Delhi Visa Decision Counts by Date — Daily Summary<\/title>/);
  assert.match(html, /<h1>New Delhi visa decision counts by date<\/h1>/);
  assert.match(html, /<meta name="description" content="Day-by-day approved and refused counts from the Embassy of Ireland in New Delhi/);
  assert.match(html, /<strong>New Delhi only\.<\/strong>/);
  assert.match(html, /href="\/irish-visa-decisions-today">newest files by office<\/a>/);
  assert.match(html, /href="\/irish-visa-decisions-today#changes">what changed since the previous report<\/a>/);
  assert.match(html, /<section id="recent-days">/);
  assert.match(html, /class="office-table stack-table"/);
  assert.doesNotMatch(html, /<title>Ireland Visa Decisions by Date/);
})();
  await (async () => {
  const baseline = JSON.parse(await readFile(path.join(ROOT, "data", "search-baseline.json"), "utf8"));
  assert.match(baseline.capturedOn, /^\d{4}-\d{2}-\d{2}$/);
  const { current, previous } = baseline.google;
  for (const window of [current, previous]) {
    assert.match(window.start, /^\d{4}-\d{2}-\d{2}$/);
    assert.match(window.end, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(window.impressions > 0, "a window with no impressions is not a baseline");
    assert.ok(window.clicks >= 0 && window.clicks <= window.impressions);
  }
  assert.ok(current.start > previous.end, "the comparison windows must not overlap");
  assert.ok(current.impressions > previous.impressions);
  // The whole point of the baseline: one page carried every impression.
  assert.equal(baseline.google.pagesWithImpressions, 1);
  assert.deepEqual(baseline.google.officeQueryOwnership.pagesRanking, ["/"]);
  assert.ok(baseline.google.officeQueries.length >= 4);
  for (const row of baseline.google.officeQueries) {
    assert.match(row.page, /^\//, "office queries must name the page that ranked");
    assert.ok(row.impressions > 0);
  }
  // A crawl gap is the finding that explains every other number, so it is dated.
  assert.match(baseline.google.crawlRecency.homeLastCrawl, /^\d{4}-\d{2}-\d{2}T/);
  assert.ok(baseline.google.crawlRecency.homeLastCrawl < `${baseline.capturedOn}T00:00:00Z`);
  assert.equal(baseline.google.crawlRecency.homeVerdict, "Submitted and indexed");
  assert.equal(typeof baseline.bing.inboundLinks, "number");
  assert.equal(typeof baseline.bing.inIndex, "number");
  assert.equal(baseline.submissions.date, baseline.capturedOn);
})();
  await (async () => {
  const html = await readFile(path.join(ROOT, "help.html"), "utf8");
  for (const [id, text] of [
    ["passport", "My result says Approved — where is my passport?"],
    ["refusal", "What should I do after a refusal?"],
    ["missing-after-report", "My number is still missing after the report date"],
    ["transfers", "Which office handles transferred applications?"],
  ]) {
    assert.match(html, new RegExp(`<section id="${id}">`), id);
    assert.ok(html.includes(text), `${id} heading is missing`);
  }
  assert.match(html, /<strong>Last reviewed:<\/strong> <time datetime="2026-11-24">24 November 2026<\/time>/);
  assert.match(html, /href="\/approved-or-refused#after-approval">after approval<\/a>/);
  assert.match(html, /href="\/approved-or-refused#after-refusal">after a refusal<\/a>/);
  assert.match(html, /href="\/find-my-office">find my office<\/a>/);
  assert.match(html, /href="\/irish-visa-decisions-today">newest file from each office<\/a>/);

  const block = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert.ok(block, "Help JSON-LD is missing");
  const schema = JSON.parse(block[1]);
  const faq = schema["@graph"].find((node) => node["@type"] === "FAQPage");
  assert.equal(faq.mainEntity.length, 9);
  for (const question of [
    "My result says Approved — where is my passport?",
    "What should I do after a refusal?",
    "My number is still missing after the report date",
    "Which office handles transferred applications?",
  ]) {
    assert.ok(faq.mainEntity.some((item) => item.name === question), `${question} schema entry is missing`);
  }
})();
});
