import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { buildGrowthPages } from "../tools/build/growth-pages.mjs";
import { OFFICE_META as SCHEDULE_OFFICE_META } from "../tools/build/insight-data.mjs";
import { OFFICE_SLUGS } from "../shared/offices.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) => readFile(path.join(ROOT, file), "utf8");
const readJson = async (file) => JSON.parse(await read(file));
const longDate = (value) => new Intl.DateTimeFormat("en-IE", {
  day: "numeric", month: "long", year: "numeric", timeZone: "UTC",
}).format(new Date(`${value}T00:00:00Z`));

function rowFor(html, slug) {
  const marker = `<tr data-guide-office="${slug}">`;
  const start = html.indexOf(marker);
  assert.ok(start > -1, `missing guide row for ${slug}`);
  const end = html.indexOf("</tr>", start);
  return html.slice(start, end);
}

async function copyGuideAssets(temp) {
  const dataDir = path.join(temp, "data");
  await mkdir(path.join(dataDir, "reports"), { recursive: true });
  for (const file of ["data_manifest.json", "freshness.json", "visa_meta.json", "office-figure-history.json"]) {
    await copyFile(path.join(ROOT, "data", file), path.join(dataDir, file));
  }
  await copyFile(path.join(ROOT, "data", "reports", "index.json"), path.join(dataDir, "reports", "index.json"));
  for (const slug of OFFICE_SLUGS) {
    await copyFile(path.join(ROOT, "data", `embassy-${slug}.json`), path.join(dataDir, `embassy-${slug}.json`));
  }
  return dataDir;
}

test("the decision-list guide puts a six-office source table above the long body", async (t) => {
  const out = await mkdtemp(path.join(tmpdir(), "iv-guide-table-"));
  t.after(() => rm(out, { recursive: true, force: true }));
  buildGrowthPages({ assetsRootDir: ROOT, outDir: out, only: ["how-to-read-irish-visa-decision-list.html"] });
  const html = await readFile(path.join(out, "how-to-read-irish-visa-decision-list.html"), "utf8");

  const meta = html.indexOf('class="page-meta"');
  const table = html.indexOf('id="office-list-guide"');
  const answer = html.indexOf('class="page-answer page-answer-top"');
  const countryLinks = html.indexOf('class="country-links"');
  const longBody = html.indexOf("An annotated example");
  assert.ok(meta > -1 && table > meta, "the guide table is not directly below the page title and meta");
  assert.ok(table < answer, "the guide table is below the first answer block");
  assert.ok(table < countryLinks, "the guide table is below the country links");
  assert.ok(table < longBody, "the guide table is below the long body");
  assert.match(html, /It does not show approval odds\./, "the existing limit note was removed");

  const tableHtml = html.slice(table, html.indexOf("</table>", table));
  assert.match(tableHtml, /<table class="office-table stack-table guide-offices-table">/);
  assert.match(tableHtml, /<th scope="col">Office<\/th><th scope="col">Where the list is published<\/th><th scope="col">How often it updates<\/th><th scope="col">The number you need<\/th><th scope="col">Next expected list date<\/th>/);
  for (const label of ["Where the list is published", "How often it updates", "The number you need", "Next expected list date"]) {
    assert.equal((tableHtml.match(new RegExp(`data-label="${label}"`, "g")) || []).length, 6, `missing data-label for ${label}`);
  }

  const manifest = await readJson("data/data_manifest.json");
  const freshness = await readJson("data/freshness.json");
  const manifestBySlug = new Map(manifest.offices.map((office) => [office.slug, office]));
  const freshBySlug = new Map(freshness.offices.map((office) => [office.slug, office]));
  const positions = [];
  for (const slug of OFFICE_SLUGS) {
    const row = rowFor(html, slug);
    positions.push(html.indexOf(row));
    const office = manifestBySlug.get(slug);
    const fresh = freshBySlug.get(slug);
    assert.ok(row.includes(`href="${office.source_file}"`), `${slug}: official source file link is missing`);
    if (office.source_url && office.source_url !== office.source_file) {
      assert.ok(row.includes(`href="${office.source_url}"`), `${slug}: official source page link is missing`);
    }
    assert.ok(row.includes(SCHEDULE_OFFICE_META[slug].cadence), `${slug}: cadence copy is missing`);
    assert.ok(row.includes(">8-digit number<"), `${slug}: application number format is missing`);
    if (slug === "dublin") {
      const blocked = fresh.status === "error" || fresh.operational_status === "down";
      if (blocked) {
        const reason = /HTTP 403/i.test(String(fresh.note || "")) ? " (HTTP 403)" : "";
        assert.ok(row.includes(`Source unavailable${reason}; next date not known`), "Dublin must say its source is unavailable");
        assert.doesNotMatch(row, /<time\b/, "Dublin must not show an invented next date while blocked");
      } else {
        assert.ok(row.includes(`<time datetime="${fresh.next_due_at}">${longDate(fresh.next_due_at)}</time>`), "Dublin next expected date is missing");
      }
    } else if (slug === "beijing") {
      assert.ok(row.includes("No fixed date; snapshots are irregular"), "Beijing must say it has no fixed date");
      assert.doesNotMatch(row, /<time\b/, "Beijing must not show an invented next date");
    } else {
      assert.ok(row.includes(`<time datetime="${fresh.next_due_at}">${longDate(fresh.next_due_at)}</time>`), `${slug}: next expected date is missing`);
    }
  }
  assert.deepEqual(positions, positions.slice().sort((a, b) => a - b), "office rows are not in the tracked order");
});

test("a changed data drop moves the guide table without editing the HTML", async (t) => {
  const temp = await mkdtemp(path.join(tmpdir(), "iv-guide-table-drop-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const dataDir = await copyGuideAssets(temp);

  const manifestFile = path.join(dataDir, "data_manifest.json");
  const manifest = JSON.parse(await readFile(manifestFile, "utf8"));
  const delhi = manifest.offices.find((office) => office.slug === "new-delhi");
  const oldFile = delhi.source_file;
  const oldPage = delhi.source_url;
  delhi.source_file = "https://www.ireland.ie/9999/20270201_NDVO_Visa_Decisions.ods";
  delhi.source_url = "https://www.ireland.ie/en/india/newdelhi/services/visas/processing-times-and-decisions/?drop=1";
  await writeFile(manifestFile, JSON.stringify(manifest));

  const freshFile = path.join(dataDir, "freshness.json");
  const freshness = JSON.parse(await readFile(freshFile, "utf8"));
  const delhiFresh = freshness.offices.find((office) => office.slug === "new-delhi");
  const oldNext = delhiFresh.next_due_at;
  delhiFresh.next_due_at = "2027-02-04";
  // Keep the blocked-source branch covered regardless of live Dublin health.
  const dublinFresh = freshness.offices.find((office) => office.slug === "dublin");
  dublinFresh.status = "error";
  dublinFresh.operational_status = "down";
  dublinFresh.operational_status_label = "Source unavailable";
  dublinFresh.note = "HTTP 403 Cloudflare challenge for https://www.irishimmigration.ie/visa-decisions/";
  await writeFile(freshFile, JSON.stringify(freshness));

  const abuFile = path.join(dataDir, "embassy-abu-dhabi.json");
  const abu = JSON.parse(await readFile(abuFile, "utf8"));
  abu.decisions = abu.decisions.map(({ number, ...rest }) => rest);
  await writeFile(abuFile, JSON.stringify(abu));

  buildGrowthPages({ assetsRootDir: temp, outDir: path.join(temp, "dist"), only: ["how-to-read-irish-visa-decision-list.html"] });
  const html = await readFile(path.join(temp, "dist", "how-to-read-irish-visa-decision-list.html"), "utf8");

  const delhiRow = rowFor(html, "new-delhi");
  assert.ok(delhiRow.includes(`href="${delhi.source_file}"`), "changed source file did not move into the table");
  assert.ok(delhiRow.includes(`href="${delhi.source_url}"`), "changed source page did not move into the table");
  assert.equal(delhiRow.includes(`href="${oldFile}"`), false, "old source file link stayed in the table");
  assert.equal(delhiRow.includes(`href="${oldPage}"`), false, "old source page link stayed in the table");
  assert.ok(delhiRow.includes('<time datetime="2027-02-04">4 February 2027</time>'), "changed next date did not move into the table");
  assert.equal(delhiRow.includes(oldNext), false, "old next date stayed in the table");

  const abuRow = rowFor(html, "abu-dhabi");
  assert.ok(abuRow.includes(">not published<"), "a source with no numbers must say not published");
  assert.equal(abuRow.includes(">8-digit number<"), false, "the old number format stayed after the data drop");

  const dublinRow = rowFor(html, "dublin");
  assert.ok(dublinRow.includes("Source unavailable (HTTP 403); next date not known"), "blocked Dublin must not show a next date");
  assert.doesNotMatch(dublinRow, /<time\b/, "blocked Dublin must not show a next date");
});
