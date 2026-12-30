import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  injectHomeLatestReports,
  injectHomeOfficeCards,
  injectHomepageSeo,
  injectLiveSummary,
  injectNewestPublicationLine,
  injectOfficeFreshness,
  injectOfficePages,
} from "../tools/build/deploy-pages.mjs";
import { injectHomeDataset } from "../tools/build/dataset-schema.mjs";
import { compactDate, officeDescription, officeTitle } from "../tools/build/office-seo.mjs";
import { checkedStamp, loadFreshness, longDate } from "../tools/data/freshness.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const PAGE_FILES = {
  "new-delhi": "new-delhi-visa-decisions.html",
  beijing: "beijing-visa-decisions.html",
  "abu-dhabi": "abu-dhabi-visa-decisions.html",
  abuja: "abuja-visa-decisions.html",
  ankara: "ankara-visa-decisions.html",
  dublin: "dublin-visa-decisions.html",
};
const escapeRegExp = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function replaceOfficeField(html, key, value) {
  const re = new RegExp(`(<([a-z0-9]+)[^>]*data-office="${key}"[^>]*>)[\\s\\S]*?(</\\2>)`, "gi");
  return html.replace(re, `$1${value}$3`);
}

function replaceElement(html, attr, value) {
  const re = new RegExp(`(<[a-z0-9]+[^>]*${attr}[^>]*>)[\\s\\S]*?(</[a-z0-9]+>)`, "i");
  return html.replace(re, `$1${value}$2`);
}

function elementByAttr(html, attr) {
  const match = html.match(new RegExp(`<([a-z0-9]+)[^>]*${attr}[^>]*>[\\s\\S]*?</\\1>`, "i"));
  assert.ok(match, `missing element with ${attr}`);
  return match[0];
}

async function changedFixture(temp, { home = false } = {}) {
  const assets = path.join(temp, "assets");
  const dist = path.join(temp, "dist");
  const data = path.join(assets, "data");
  await mkdir(path.join(data, "reports"), { recursive: true });
  await mkdir(dist, { recursive: true });

  const manifest = JSON.parse(await readFile(path.join(ROOT, "data", "data_manifest.json"), "utf8"));
  const archive = JSON.parse(await readFile(path.join(ROOT, "data", "reports", "index.json"), "utf8"));
  const newDate = "2027-01-05";
  const checkedAt = "2027-01-06T10:00:00.000Z";

  manifest.generated_at = checkedAt;
  manifest.offices = manifest.offices.map((office, index) => {
    const decisions = 1000 + index * 111;
    const refused = 10 + index;
    return {
      ...office,
      report_date: newDate,
      as_of: "2027-01-06",
      fetched_at: checkedAt,
      status: "official",
      decisions,
      approved: decisions - refused,
      refused,
    };
  });
  for (const office of manifest.offices) {
    const entries = Array.isArray(archive.offices[office.slug]) ? archive.offices[office.slug] : [];
    archive.offices[office.slug] = [
      {
        report_date: newDate,
        decisions: office.decisions,
        approved: office.approved,
        refused: office.refused,
        source_file: office.source_file,
      },
      ...entries,
    ];
  }
  await writeFile(path.join(data, "data_manifest.json"), JSON.stringify(manifest));
  await writeFile(path.join(data, "reports", "index.json"), JSON.stringify(archive));
  await writeFile(path.join(data, "visa_decisions.json"), JSON.stringify([
    [newDate, "10000001", "Approved"],
    [newDate, "10000002", "Refused"],
    ["2027-01-04", "10000003", "Approved"],
  ]));

  if (!home) {
    for (const office of manifest.offices) {
      const file = PAGE_FILES[office.slug];
      let html = await readFile(path.join(ROOT, file), "utf8");
      for (const key of ["latest-date", "checked-date", "decisions", "approved", "refused", "approval-share", "refused-share", "refusal-rate", "refusal-month", "refusal-sample", "refusal-scope", "refusal-line", "history", "archive", "latest-day", "tracker-latest", "check-copy"]) {
        html = replaceOfficeField(html, key, `STALE-${key}`);
      }
      html = replaceElement(html, `data-freshness="${office.slug}"`, "STALE-freshness");
      await writeFile(path.join(dist, file), html);
    }
  } else {
    await copyFile(path.join(ROOT, "index.html"), path.join(dist, "index.html"));
    await mkdir(path.join(dist, "decisions"), { recursive: true });
    await writeFile(path.join(dist, "decisions", `${newDate}.html`), "decision");
    for (const office of manifest.offices) {
      await mkdir(path.join(dist, "reports", office.slug), { recursive: true });
      await writeFile(path.join(dist, "reports", office.slug, `${newDate}.html`), "report");
      await writeFile(path.join(dist, PAGE_FILES[office.slug]), "office");
    }
  }

  return { assets, dist, data, manifest, archive, newDate, checkedAt };
}

test("a new data drop moves every office page date, counts and freshness text without a code edit", async (t) => {
  const temp = await mkdtemp(path.join(os.tmpdir(), "weekly-rhythm-office-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const { assets, dist, manifest, newDate, checkedAt } = await changedFixture(temp);
  const dateText = longDate(newDate);
  const checkedText = checkedStamp(checkedAt);

  injectOfficePages({ assetsRootDir: assets, distDir: dist });
  injectOfficeFreshness({ assetsRootDir: assets, distDir: dist });

  for (const office of manifest.offices) {
    const file = PAGE_FILES[office.slug];
    const html = await readFile(path.join(dist, file), "utf8");
    const count = Number(office.decisions).toLocaleString("en-IE");
    const approved = Number(office.approved).toLocaleString("en-IE");
    const refused = Number(office.refused).toLocaleString("en-IE");
    const snapshot = ["beijing", "dublin"].includes(office.slug);

    assert.doesNotMatch(html, /STALE-/, `${file} still carries a stale field`);
    assert.match(html, new RegExp(`data-office="latest-date">${escapeRegExp(dateText)}<`), `${file}: report date did not move`);
    assert.match(html, new RegExp(`data-office="decisions">${escapeRegExp(count)}<`), `${file}: decision count did not move`);
    assert.match(html, new RegExp(`data-office="approved">${escapeRegExp(approved)}<`), `${file}: approved count did not move`);
    assert.match(html, new RegExp(`data-office="refused">${escapeRegExp(refused)}<`), `${file}: refused count did not move`);
    assert.match(html, /data-office="checked-date"[^>]*><time datetime="2027-01-06/, `${file}: last successful check date did not move`);
    assert.ok(html.includes(officeTitle(office.slug, newDate, office.decisions, office.refused)), `${file}: title did not move with the data`);
    assert.ok(html.includes(officeDescription(office.slug, newDate, office.decisions, office.approved, office.refused, office.fetched_at)), `${file}: description did not move with the data`);

    const freshness = html.match(new RegExp(`<p[^>]*class="office-freshness"[^>]*data-freshness="${office.slug}"[^>]*>([\\s\\S]*?)</p>`, "i"));
    assert.ok(freshness, `${file}: freshness line is missing`);
    assert.ok(freshness[1].includes(`${office.name} — ${snapshot ? "snapshot" : "report"} ${dateText}`), `${file}: freshness line kept the old report date`);
    assert.ok(freshness[1].includes(`${count} decisions`), `${file}: freshness line kept the old count`);
    assert.match(freshness[1], /checked <time/, `${file}: freshness line has no checked time element`);
    assert.ok(freshness[1].includes(checkedText), `${file}: freshness line kept the old check time`);
    assert.doesNotMatch(freshness[1], /STALE|28 December 2026|48,002/, `${file}: freshness line carries a stale date or count`);
  }
});

test("a new data drop moves the home page figures, latest-report links and Dataset schema without a code edit", async (t) => {
  const temp = await mkdtemp(path.join(os.tmpdir(), "weekly-rhythm-home-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const { assets, dist, manifest, newDate, checkedAt } = await changedFixture(temp, { home: true });
  const dateText = longDate(newDate);
  const checkedText = checkedStamp(checkedAt);
  const fresh = loadFreshness(assets).bySlug["new-delhi"];
  const count = Number(fresh.decisions).toLocaleString("en-IE");

  injectLiveSummary({ assetsRootDir: assets, distDir: dist });
  injectNewestPublicationLine({ assetsRootDir: assets, distDir: dist });
  injectHomepageSeo({ assetsRootDir: assets, distDir: dist });
  injectHomeLatestReports({ assetsRootDir: assets, distDir: dist });
  injectHomeOfficeCards({ assetsRootDir: assets, distDir: dist });
  injectHomeDataset({ assetsRootDir: assets, distDir: dist });

  const html = await readFile(path.join(dist, "index.html"), "utf8");
  assert.ok(elementByAttr(html, "data-live-summary").includes(`${count} New Delhi decisions in the latest official file (report ${dateText})`), "home summary kept the old count or date");
  assert.ok(elementByAttr(html, "data-newest-publication-line").includes(`Newest official publications: ${dateText}`), "newest-publication line kept the old date");
  assert.ok(elementByAttr(html, "data-home-lede").includes(`Ireland visa decisions today, ${dateText}`), "home lede kept the old date");
  assert.ok(elementByAttr(html, "data-freshness-line").includes(`<time datetime="2027-01-06">${checkedText}</time>`), "home freshness line kept the old check time");
  assert.ok(elementByAttr(html, "data-latest-decision-link").includes(`href="/decisions/${newDate}"`), "newest decision link kept the old date");
  for (const office of manifest.offices) {
    assert.ok(elementByAttr(html, `data-latest-office="${office.slug}"`).includes(`href="/reports/${office.slug}/${newDate}"`), `${office.slug}: latest report link kept the old date`);
    const cardRow = html.match(new RegExp(`<li data-office="${office.slug}">[\\s\\S]*?</li>`))?.[0] || "";
    assert.ok(cardRow, `${office.slug}: office card missing`);
    const stat = `${Number(office.decisions).toLocaleString("en-IE")} decisions in the ${dateText} ${["beijing", "dublin"].includes(office.slug) ? "snapshot" : "file"}`;
    assert.ok(cardRow.includes(stat), `${office.slug}: office card kept the old date or count`);
  }
  const dataset = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1])["@graph"]
    .find((node) => node["@type"] === "Dataset");
  assert.ok(dataset, "built home page is missing the Dataset node");
  assert.equal(dataset.dateModified, newDate, "Dataset dateModified kept the old date");
  assert.ok(dataset.description.includes(dateText), "Dataset description kept the old date");
  assert.ok(dataset.description.includes(count), "Dataset description kept the old count");
  for (const snippet of [
    elementByAttr(html, "data-live-summary"),
    elementByAttr(html, "data-newest-publication-line"),
    elementByAttr(html, "data-freshness-line"),
    elementByAttr(html, "data-home-lede"),
    elementByAttr(html, "data-latest-official-list"),
    elementByAttr(html, "data-latest-decision-link"),
  ]) {
    assert.doesNotMatch(snippet, /2026-12-28|48,002|10 December 2026|46,384|17 December 2026/, "injected home element kept a stale date or count");
  }
  assert.equal(compactDate(newDate), "5 Jan 2027");
});

test("the checked-in home page and data pages carry no stale hardcoded dates or counts", async () => {
  const manifest = JSON.parse(await readFile(path.join(ROOT, "data", "data_manifest.json"), "utf8"));
  const fresh = loadFreshness(ROOT);
  const newDelhi = fresh.bySlug["new-delhi"];
  const latestDate = [...new Set(manifest.offices.map((office) => String(office.report_date).slice(0, 10)))].sort().at(-1);
  const total = manifest.offices.reduce((sum, office) => sum + Number(office.decisions || 0), 0).toLocaleString("en-IE");
  const source = await readFile(path.join(ROOT, "index.html"), "utf8");
  const stale = /\b\d{1,2} (January|February|March|April|May|June|July|August|September|October|November|December) \d{4}\b|\b\d{4}-\d{2}-\d{2}\b|\b\d{1,3},\d{3}\b/;

  const sourceSnippets = [
    elementByAttr(source, "data-live-summary"),
    elementByAttr(source, "data-newest-publication-line"),
    elementByAttr(source, "data-freshness-line"),
    elementByAttr(source, "data-home-lede"),
    elementByAttr(source, "data-latest-official-list"),
    elementByAttr(source, "data-latest-decision-link"),
  ];
  for (const slug of Object.keys(PAGE_FILES)) {
    const card = source.match(new RegExp(`<li data-office="${slug}">[\\s\\S]*?</li>`));
    assert.ok(card, `source home page is missing the ${slug} office card`);
    assert.doesNotMatch(card[0], /office-directory-stat|office-directory-warning/, `${slug}: source card hardcodes a stat`);
    sourceSnippets.push(card[0]);
  }
  for (const snippet of sourceSnippets) {
    assert.doesNotMatch(snippet, stale, `checked-in home page hardcodes a date or count: ${snippet.slice(0, 180)}`);
    assert.doesNotMatch(snippet, /href="\/reports\/|href="\/decisions\/\d{4}-\d{2}-\d{2}"/, `checked-in home page hardcodes an archive link: ${snippet.slice(0, 180)}`);
  }
  assert.doesNotMatch(source, /"@type": "Dataset"/, "checked-in home page hardcodes the Dataset schema; the build must add it from the manifest");

  const built = await readFile(path.join(ROOT, ".pages-dist", "index.html"), "utf8");
  assert.ok(elementByAttr(built, "data-live-summary").includes(`${Number(newDelhi.decisions).toLocaleString("en-IE")} New Delhi decisions in the latest official file (report ${longDate(newDelhi.report_date)})`), "built home summary is stale");
  assert.ok(elementByAttr(built, "data-latest-official-list").includes(longDate(latestDate)), "built latest-report list is stale");
  assert.ok(elementByAttr(built, "data-freshness-line").includes(checkedStamp(newDelhi.last_success_at)), "built home freshness line is stale");

  const dataHtml = await readFile(path.join(ROOT, "data.html"), "utf8");
  const studyHtml = await readFile(path.join(ROOT, "data-study.html"), "utf8");
  assert.ok(dataHtml.includes(`<strong>${total}</strong>`), "/data source page kept an old latest-file total");
  assert.ok(dataHtml.includes(`<strong>${checkedStamp(latestDate)}</strong>`) || dataHtml.includes(`<strong>${compactDate(latestDate)}</strong>`), "/data source page kept an old newest-office date");
  assert.ok(dataHtml.includes(`latest publications dated`) && dataHtml.includes(longDate(latestDate)), "/data source freshness line is stale");
  assert.ok(studyHtml.includes(longDate(latestDate)), "/data-study source page kept an old report date");
});
