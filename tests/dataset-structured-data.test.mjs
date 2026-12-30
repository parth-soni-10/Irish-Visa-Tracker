import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { longDate } from "../shared/dates.js";
import { homeDatasetNode, officeDatasetNode } from "../tools/build/dataset-schema.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST = path.join(ROOT, ".pages-dist");
const SITE = "https://irishvisaupdatetracker.pages.dev";
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");
const readDist = (file) => fs.readFileSync(path.join(DIST, file), "utf8");
const readJson = (file) => JSON.parse(read(file));
const num = (value) => Number(value).toLocaleString("en-IE");
const iso = (value) => String(value || "").slice(0, 10);

const manifest = readJson("data/data_manifest.json");
const identity = readJson("data/dataset-identity.json");
const latestDate = manifest.offices.map((office) => iso(office.report_date)).sort().at(-1);
const newDelhi = manifest.offices.find((office) => office.slug === "new-delhi");
const latestTotal = manifest.offices.reduce((sum, office) => sum + Number(office.decisions || 0), 0);

function collectType(node, type, found = []) {
  if (Array.isArray(node)) {
    for (const item of node) collectType(item, type, found);
    return found;
  }
  if (!node || typeof node !== "object") return found;
  if (node["@type"] === type) found.push(node);
  for (const value of Object.values(node)) collectType(value, type, found);
  return found;
}

function hasKey(node, key) {
  if (Array.isArray(node)) return node.some((item) => hasKey(item, key));
  if (!node || typeof node !== "object") return false;
  if (Object.prototype.hasOwnProperty.call(node, key)) return true;
  return Object.values(node).some((value) => hasKey(value, key));
}

function parseLd(file) {
  assert.ok(fs.existsSync(DIST), "run npm run build first");
  const html = readDist(file);
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  assert.ok(blocks.length > 0, `${file}: no JSON-LD`);
  const docs = blocks.map((block, index) => {
    let doc;
    assert.doesNotThrow(() => { doc = JSON.parse(block[1]); }, `${file}: JSON-LD block ${index + 1} does not parse`);
    assert.equal(doc["@context"], "https://schema.org", `${file}: wrong @context`);
    return doc;
  });
  const datasets = docs.flatMap((doc) => collectType(doc, "Dataset"));
  assert.equal(datasets.length, 1, `${file}: expected one Dataset node, found ${datasets.length}`);
  return { docs, dataset: datasets[0] };
}

const OFFICE_PAGES = manifest.offices.map((office) => ({
  file: `${office.slug}-visa-decisions.html`,
  route: `/${office.slug}-visa-decisions`,
  office,
}));
const SITE_PAGES = [
  { file: "index.html", route: "/" },
  { file: "data.html", route: "/data" },
  { file: "data-study.html", route: "/data-study" },
  { file: "irish-visa-decisions-today.html", route: "/irish-visa-decisions-today" },
  { file: "decisions.html", route: "/decisions" },
  { file: "reports.html", route: "/reports" },
];
const ALL_PAGES = [...SITE_PAGES, ...OFFICE_PAGES];

test("decision data pages and the home page carry truthful Dataset JSON-LD", () => {
  for (const page of ALL_PAGES) {
    const { dataset } = parseLd(page.file);
    assert.equal(dataset["@type"], "Dataset", page.file);
    assert.ok(dataset.name && typeof dataset.name === "string", `${page.file}: missing name`);
    assert.ok(dataset.description && typeof dataset.description === "string", `${page.file}: missing description`);
    assert.equal(dataset.url, `${SITE}${page.route === "/" ? "/" : page.route}`, `${page.file}: url is not the page URL`);
    assert.equal(dataset.creator?.["@type"], "Person", `${page.file}: creator type`);
    assert.equal(dataset.creator?.name, "Parth Soni", `${page.file}: creator name`);
    assert.equal(dataset.creator?.url, `${SITE}/about`, `${page.file}: creator url`);
    assert.equal(dataset.publisher?.["@type"], "Organization", `${page.file}: publisher type`);
    assert.equal(dataset.publisher?.name, "Irish Visa Decision Tracker", `${page.file}: publisher name`);
    assert.equal(dataset.publisher?.url, `${SITE}/`, `${page.file}: publisher url`);
    assert.equal(dataset.license, `${SITE}/terms`, `${page.file}: licence`);
    assert.equal(dataset.isAccessibleForFree, true, `${page.file}: isAccessibleForFree`);
    assert.equal(dataset.dateModified, page.office ? iso(page.office.report_date) : latestDate, `${page.file}: dateModified`);
    assert.ok(dataset.spatialCoverage && typeof dataset.spatialCoverage === "string", `${page.file}: spatialCoverage`);
    assert.ok(Array.isArray(dataset.variableMeasured), `${page.file}: variableMeasured`);
    for (const field of ["Decisions", "Approved", "Refused"]) {
      assert.ok(dataset.variableMeasured.includes(field), `${page.file}: missing variableMeasured ${field}`);
    }
    assert.equal(hasKey(dataset, "address"), false, `${page.file}: Dataset invents an address`);
    if (!identity.doi) {
      assert.equal(dataset.identifier, undefined, `${page.file}: identifier appears without a DOI`);
    }
    assert.ok(Array.isArray(dataset.distribution) && dataset.distribution.length > 0, `${page.file}: distribution missing`);
    for (const item of dataset.distribution) {
      assert.equal(item["@type"], "DataDownload", `${page.file}: bad distribution type`);
      assert.ok(item.contentUrl && item.contentUrl.startsWith(`${SITE}/${page.route === "/" ? "" : ""}`), `${page.file}: bad contentUrl`);
      assert.ok(item.encodingFormat, `${page.file}: missing encodingFormat`);
      const rel = new URL(item.contentUrl).pathname.replace(/^\//, "");
      assert.ok(fs.existsSync(path.join(DIST, rel)), `${page.file}: distribution file ${item.contentUrl} does not exist`);
    }
    assert.doesNotMatch(dataset.description, /46,384|10 December 2026/, `${page.file}: stale figures in Dataset description`);
  }
});

test("Dataset descriptions match the real manifest figures for each page", () => {
  const home = parseLd("index.html");
  const site = home.docs.flatMap((doc) => collectType(doc, "WebSite"))[0];
  assert.ok(site, "home page is missing WebSite JSON-LD");
  assert.equal(site.url, `${SITE}/`);
  assert.equal(site.name, "Irish Visa Decision Tracker");
  assert.ok(home.dataset.description.includes(longDate(newDelhi.report_date)), "home Dataset description is missing the New Delhi report date");
  assert.ok(home.dataset.description.includes(num(newDelhi.decisions)));
  assert.ok(home.dataset.description.includes(num(newDelhi.approved)));
  assert.ok(home.dataset.description.includes(num(newDelhi.refused)));

  const dataPage = parseLd("data.html");
  assert.match(dataPage.dataset.description, new RegExp(`${num(latestTotal)} decisions`));
  assert.ok(dataPage.dataset.description.includes(longDate(latestDate)));

  for (const file of ["data-study.html", "irish-visa-decisions-today.html"]) {
    const { dataset } = parseLd(file);
    assert.ok(dataset.description.includes(longDate(newDelhi.report_date)), `${file}: New Delhi date missing`);
    assert.ok(dataset.description.includes(num(newDelhi.decisions)), `${file}: New Delhi decisions missing`);
    assert.ok(dataset.description.includes(num(newDelhi.approved)), `${file}: New Delhi approved missing`);
    assert.ok(dataset.description.includes(num(newDelhi.refused)), `${file}: New Delhi refused missing`);
  }

  for (const file of ["decisions.html", "reports.html"]) {
    const { dataset } = parseLd(file);
    assert.ok(dataset.description.includes(longDate(latestDate)), `${file}: latest report date missing`);
  }

  for (const page of OFFICE_PAGES) {
    const { dataset } = parseLd(page.file);
    const office = page.office;
    assert.ok(dataset.name.includes(office.name), `${page.file}: office name missing from Dataset name`);
    assert.ok(dataset.description.includes(longDate(office.report_date)), `${page.file}: report date missing`);
    assert.ok(dataset.description.includes(num(office.decisions)), `${page.file}: decisions missing`);
    assert.ok(dataset.description.includes(num(office.approved)), `${page.file}: approved missing`);
    assert.ok(dataset.description.includes(num(office.refused)), `${page.file}: refused missing`);
  }
});

test("Dataset figures follow changed manifest data instead of hard-coded numbers", () => {
  const oldDate = longDate(newDelhi.report_date);
  const oldDecisions = num(newDelhi.decisions);
  const oldApproved = num(newDelhi.approved);
  const oldRefused = num(newDelhi.refused);
  const changed = structuredClone(manifest);
  const office = changed.offices.find((entry) => entry.slug === "new-delhi");
  office.report_date = "2027-02-05";
  office.decisions = 12345;
  office.approved = 10000;
  office.refused = 2345;
  const home = homeDatasetNode(changed);
  assert.equal(home.dateModified, "2027-02-05");
  assert.match(home.description, /5 February 2027/);
  assert.match(home.description, /12,345/);
  assert.match(home.description, /10,000/);
  assert.match(home.description, /2,345/);
  assert.equal(home.description.includes(oldDate), false, "changed Dataset description keeps the previous report date");
  assert.equal(home.description.includes(oldDecisions), false, "changed Dataset description keeps the previous decisions");
  assert.equal(home.description.includes(oldApproved), false, "changed Dataset description keeps the previous approved count");
  assert.equal(home.description.includes(oldRefused), false, "changed Dataset description keeps the previous refused count");

  const record = changed.offices.find((entry) => entry.slug === "new-delhi");
  const officeNode = officeDatasetNode(changed, { slug: "new-delhi", name: "New Delhi", route: "/new-delhi-visa-decisions", dataUrl: "/data/visa_decisions.json", coverage: ["India", "Bangladesh", "Nepal", "Sri Lanka"] });
  assert.equal(officeNode.dateModified, "2027-02-05");
  assert.match(officeNode.description, new RegExp(num(record.decisions)));
  assert.match(officeNode.description, /5 February 2027/);
});
