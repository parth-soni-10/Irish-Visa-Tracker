import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { buildGrowthPages } from "../tools/build/growth-pages.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) => readFile(path.join(ROOT, file), "utf8");
const longDate = (value) => new Intl.DateTimeFormat("en-IE", {
  day: "numeric", month: "long", year: "numeric", timeZone: "UTC",
}).format(new Date(`${value}T00:00:00Z`));

function checkReviewedByline(html) {
  const match = html.match(/<p class="page-meta page-byline">By <a href="\/about">Parth Soni<\/a> &bull; Last reviewed: <time datetime="([^"]+)">([^<]+)<\/time><\/p>/);
  assert.ok(match, "/check reviewed byline is missing");
  return { date: match[1], label: match[2] };
}

function checkJsonLd(html) {
  const match = html.match(/<script type="application\/ld\+json">\s*([\s\S]*?)<\/script>/);
  assert.ok(match, "/check JSON-LD is missing");
  return JSON.parse(match[1]);
}

function assertReviewedDate(html, expected) {
  const byline = checkReviewedByline(html);
  assert.equal(byline.date, expected, "/check reviewed date does not match the newest published file");
  assert.equal(byline.label, longDate(expected), "/check reviewed label does not match the newest published file");
  const schema = checkJsonLd(html);
  assert.equal(schema["@type"], "WebApplication");
  assert.equal(schema.dateModified, expected, "/check structured data dateModified is stale");
}

async function copyCheckAssets(temp) {
  const dataDir = path.join(temp, "data");
  await mkdir(path.join(dataDir, "reports"), { recursive: true });
  for (const file of ["data_manifest.json", "freshness.json", "visa_meta.json", "content-dates.json"]) {
    await copyFile(path.join(ROOT, "data", file), path.join(dataDir, file));
  }
  await copyFile(path.join(ROOT, "data", "reports", "index.json"), path.join(dataDir, "reports", "index.json"));
  return dataDir;
}

test("the /check reviewed date comes from the newest published file in source and build output", async () => {
  const manifest = JSON.parse(await read("data/data_manifest.json"));
  const latest = manifest.offices.map((office) => office.report_date).sort().at(-1);
  const contentDates = JSON.parse(await read("data/content-dates.json"));
  assert.equal(contentDates.pages["/check"], undefined, "/check must not carry a hardcoded review date");

  const source = await read("check.html");
  const built = await read(".pages-dist/check.html");
  assertReviewedDate(source, latest);
  assertReviewedDate(built, latest);
  assert.equal(source.includes('Last reviewed: <time datetime="2026-12-14">14 December 2026</time>'), false, "the old hardcoded review date remains in check.html");
  assert.equal(/Last reviewed: <time datetime="2026-12-14">/.test(built), false, "the old hardcoded review date remains in the built page");
  assert.match(source, /<meta name="description" content="[^"]*Works without JavaScript\.">/, "the /check meta description changed unexpectedly");
});

test("a changed data file moves the /check reviewed date in source and build output", async (t) => {
  const temp = await mkdtemp(path.join(tmpdir(), "iv-check-reviewed-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const dataDir = await copyCheckAssets(temp);
  const manifestFile = path.join(dataDir, "data_manifest.json");
  const manifest = JSON.parse(await readFile(manifestFile, "utf8"));
  const oldLatest = manifest.offices.map((office) => office.report_date).sort().at(-1);
  const newDate = "2027-01-05";
  manifest.offices[0].report_date = newDate;
  await writeFile(manifestFile, JSON.stringify(manifest));

  buildGrowthPages({ assetsRootDir: temp, writeSource: true, only: ["check.html"] });
  const source = await readFile(path.join(temp, "check.html"), "utf8");
  assertReviewedDate(source, newDate);
  assert.notEqual(checkReviewedByline(source).date, oldLatest, "the source page kept the old reviewed date");

  buildGrowthPages({ assetsRootDir: temp, outDir: path.join(temp, "dist"), only: ["check.html"] });
  const built = await readFile(path.join(temp, "dist", "check.html"), "utf8");
  assertReviewedDate(built, newDate);
  assert.notEqual(checkReviewedByline(built).date, oldLatest, "the built page kept the old reviewed date");
});
