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
} from "../tools/build/deploy-pages.mjs";
import { injectHomeDataset } from "../tools/build/dataset-schema.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const read = (file) => readFile(path.join(ROOT, file), "utf8");

function formByAction(html, action) {
  const start = html.indexOf(`action="${action}"`);
  assert.ok(start > -1, `missing form with action ${action}`);
  const open = html.lastIndexOf("<form", start);
  const close = html.indexOf("</form>", start);
  return html.slice(open, close + "</form>".length);
}

function inputById(form, id) {
  const match = form.match(new RegExp(`<input[^>]*id="${id}"[^>]*>`));
  assert.ok(match, `missing input ${id}`);
  return match[0];
}

function labelFor(formOrHtml, id) {
  const match = formOrHtml.match(new RegExp(`<label[^>]*for="${id}"[^>]*>([\\s\\S]*?)</label>`));
  assert.ok(match, `missing label for ${id}`);
  return { tag: match[0], text: match[1].replace(/<[^>]+>/g, "").trim() };
}

function attr(tag, name) {
  const match = tag.match(new RegExp(`${name}="([^"]*)"`));
  return match ? match[1] : "";
}

test("the home page serves the same check form field, label and hint as /check", async () => {
  const check = await read("check.html");
  const homeSource = await read("index.html");
  const homeBuilt = await read(".pages-dist/index.html");

  // /check form is the source of truth.
  const checkForm = formByAction(check, "/check");
  const checkInput = inputById(checkForm, "check-q");
  const checkLabel = labelFor(check, "check-q");
  const checkHint = (check.match(/id="check-q-hint"[^>]*>([\s\S]*?)<\/span>/) || [])[1] || "";
  assert.match(checkInput, /name="q"/);
  assert.match(checkInput, /type="search"/);
  assert.match(checkInput, /maxlength="120"/);
  assert.match(checkInput, /required/);
  assert.match(checkInput, /aria-describedby="check-q-hint"/);

  for (const [name, html] of [["source", homeSource], ["built", homeBuilt]]) {
    const form = formByAction(html, "/check");
    const input = inputById(form, "check-q");
    const label = labelFor(html, "check-q");
    assert.match(form, /id="home-check-form"/, `${name}: home check form id`);
    assert.match(form, /method="get"/, `${name}: home check form method`);
    assert.match(form, /role="search"/, `${name}: home check form role`);
    assert.equal(input, checkInput, `${name}: home check field does not match /check`);
    assert.equal(label.text, checkLabel.text, `${name}: home check label does not match /check`);
    assert.match(label.tag, /for="check-q"/, `${name}: home check label wiring does not match /check`);
    assert.equal((html.match(/id="check-q"/g) || []).length, 1, `${name}: one check field id`);
    assert.equal((html.match(/id="check-q-hint"/g) || []).length, 1, `${name}: one check hint id`);
    assert.ok(html.includes(checkHint.trim()), `${name}: check hint text is missing`);
    assert.match(html, /<h2 class="home-check-heading">Check an Irish visa application decision<\/h2>/, `${name}: check heading`);
    assert.match(html, /<a href="\/check">Open the full check page<\/a>/, `${name}: full check page link`);
    assert.match(form, /<button[^>]*type="submit"[^>]*>Check<\/button>/, `${name}: check submit button`);
    assert.equal((html.match(/<form[^>]*action="\/check"/g) || []).length, 1, `${name}: one home check form`);
    assert.doesNotMatch(html, /id="landing-search"|id="landing-q"|id="landing-office"|class="[^"]*landing-search-options/, `${name}: old number-only home search remains`);
  }

  const hero = homeSource.match(/<div class="landing-wrap page-title-block" data-landing-hero>([\s\S]*?)<article class="static-fallback"/)?.[1] || "";
  assert.ok(hero, "home hero is missing");
  const heroCheckBox = hero.slice(hero.indexOf("<h2 class=\"home-check-heading\">"), hero.indexOf('id="landing-freshness"'));
  assert.match(heroCheckBox, /Check an Irish visa application decision/);
  assert.doesNotMatch(heroCheckBox, /email|alerts?/i, "home check box must not advertise email alerts");
  assert.match(heroCheckBox, /href="\/check"/);
});

test("a data drop does not break the home check form", async (t) => {
  const temp = await mkdtemp(path.join(os.tmpdir(), "home-check-form-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const assets = path.join(temp, "assets");
  const dist = path.join(temp, "dist");
  const data = path.join(assets, "data");
  await mkdir(path.join(data, "reports"), { recursive: true });
  await mkdir(dist, { recursive: true });

  const manifest = JSON.parse(await read("data/data_manifest.json"));
  const archive = JSON.parse(await read("data/reports/index.json"));
  const newDate = "2027-01-05";
  const checkedAt = "2027-01-06T10:00:00.000Z";
  manifest.generated_at = checkedAt;
  manifest.offices = manifest.offices.map((office, index) => ({
    ...office,
    report_date: newDate,
    as_of: "2027-01-06",
    fetched_at: checkedAt,
    status: "official",
    decisions: 1000 + index * 111,
    refused: 10 + index,
    approved: 1000 + index * 111 - (10 + index),
  }));
  for (const office of manifest.offices) {
    archive.offices[office.slug] = [
      { report_date: newDate, decisions: office.decisions, approved: office.approved, refused: office.refused, source_file: office.source_file },
      ...(archive.offices[office.slug] || []),
    ];
  }
  await writeFile(path.join(data, "data_manifest.json"), JSON.stringify(manifest));
  await writeFile(path.join(data, "reports", "index.json"), JSON.stringify(archive));
  await writeFile(path.join(data, "visa_decisions.json"), JSON.stringify([[newDate, "10000001", "Approved"]]));
  await copyFile(path.join(ROOT, "index.html"), path.join(dist, "index.html"));
  await mkdir(path.join(dist, "decisions"), { recursive: true });
  await writeFile(path.join(dist, "decisions", `${newDate}.html`), "decision");
  for (const office of manifest.offices) {
    await mkdir(path.join(dist, "reports", office.slug), { recursive: true });
    await writeFile(path.join(dist, "reports", office.slug, `${newDate}.html`), "report");
    await writeFile(path.join(dist, `${office.slug}-visa-decisions.html`), "office");
  }

  for (const inject of [
    injectLiveSummary,
    injectNewestPublicationLine,
    injectHomepageSeo,
    injectHomeLatestReports,
    injectHomeOfficeCards,
  ]) {
    inject({ assetsRootDir: assets, distDir: dist });
  }
  injectHomeDataset({ assetsRootDir: assets, distDir: dist });

  const html = await readFile(path.join(dist, "index.html"), "utf8");
  const form = formByAction(html, "/check");
  assert.equal(inputById(form, "check-q"), inputById(formByAction(await read("check.html"), "/check"), "check-q"));
  assert.equal(labelFor(html, "check-q").text, "Application number, date or country");
  assert.match(html, /<h2 class="home-check-heading">Check an Irish visa application decision<\/h2>/);
  assert.match(html, /<a href="\/check">Open the full check page<\/a>/);
  const summary = (html.match(/<p[^>]*data-live-summary[^>]*>([\s\S]*?)<\/p>/) || [])[1] || "";
  const newDelhi = manifest.offices.find((office) => office.slug === "new-delhi");
  const count = Number(newDelhi.decisions).toLocaleString("en-IE");
  assert.ok(summary.includes(`${count} New Delhi decisions in the latest official file (report 5 January 2027)`), "existing home data injection should still run");
  assert.doesNotMatch(summary, /48,002/);
});
