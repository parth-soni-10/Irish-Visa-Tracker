import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { OFFICE_SLUGS } from "../shared/offices.js";
import { injectHomeLatestReports } from "../tools/build/deploy-pages.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

test("homepage latest-report block links one dated permalink per office (+1 more)", async (t) => {
  await (async (t) => {
  const manifest = JSON.parse(await readFile(path.join(ROOT, "data", "data_manifest.json"), "utf8"));
  const archive = JSON.parse(await readFile(path.join(ROOT, "data", "reports", "index.json"), "utf8"));
  assert.ok(Array.isArray(manifest.offices));
  assert.ok(archive.offices);

  const temp = await mkdtemp(path.join(os.tmpdir(), "homepage-latest-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const assets = path.join(temp, "assets");
  const dist = path.join(temp, "dist");
  const data = path.join(assets, "data");
  await mkdir(path.join(data, "reports"), { recursive: true });
  await mkdir(dist, { recursive: true });
  await writeFile(path.join(data, "data_manifest.json"), JSON.stringify(manifest));
  await writeFile(path.join(data, "reports", "index.json"), JSON.stringify(archive));
  await writeFile(
    path.join(dist, "index.html"),
    '<section class="latest-official"><ul data-latest-official-list><li>STALE-report</li></ul><p><a data-latest-decision-link href="/decisions">STALE-decision</a></p></section>',
  );

  const decisionDates = [...new Set(Object.values(archive.offices).flatMap((entries) =>
    (Array.isArray(entries) ? entries : [])
      .map((entry) => String(entry.report_date).slice(0, 10))
      .filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date)),
  ))].sort((a, b) => b.localeCompare(a));
  assert.ok(decisionDates.length, "the archive has dated reports");
  await mkdir(path.join(dist, "decisions"), { recursive: true });
  await writeFile(path.join(dist, "decisions", `${decisionDates[0]}.html`), "decision");

  const expected = [];
  for (const office of manifest.offices) {
    const dates = (archive.offices[office.slug] || [])
      .map((entry) => String(entry.report_date).slice(0, 10))
      .sort((a, b) => b.localeCompare(a));
    const latest = dates[0];
    assert.ok(latest, `${office.slug} has a dated report`);
    await mkdir(path.join(dist, "reports", office.slug), { recursive: true });
    await writeFile(path.join(dist, "reports", office.slug, `${latest}.html`), "report");
    await writeFile(path.join(dist, `${office.slug}-visa-decisions.html`), "office");
    expected.push({ office, latest });
  }

  injectHomeLatestReports({ assetsRootDir: assets, distDir: dist });

  const html = await readFile(path.join(dist, "index.html"), "utf8");
  assert.doesNotMatch(html, /STALE-report/);
  assert.doesNotMatch(html, /STALE-decision/);
  assert.ok(
    html.includes(`data-latest-decision-link href="/decisions/${decisionDates[0]}"`),
    "the newest decision page is linked",
  );
  assert.doesNotMatch(html, /data-latest-decision-link href="\/decisions"[ >]/, "a stale generic decision link is replaced");
  for (const { office, latest } of expected) {
    assert.match(html, new RegExp(`data-latest-office="${office.slug}"`), office.slug);
    assert.ok(html.includes(`href="/reports/${office.slug}/${latest}"`), `${office.slug} latest report link`);
    // One tab stop per office: the report link carries the name and the date,
    // and the office page is one click away from the header's Offices list.
    const row = html.match(new RegExp(`<li data-latest-office="${office.slug}">[\\s\\S]*?</li>`));
    assert.ok(row, `${office.slug} row`);
    assert.equal((row[0].match(/<a /g) || []).length, 1, `${office.slug} has one link, not two`);
  }
})(t);
  await (async () => {
  const sourceHomepage = await readFile(path.join(ROOT, "index.html"), "utf8");
  const sourceBlock = sourceHomepage.match(/<section class="latest-official"[\s\S]*?<\/section>/);
  assert.ok(sourceBlock, "latest official reports block is missing");
  assert.doesNotMatch(sourceBlock[0], /href="\/reports\/|data-latest-decision-link href="\/decisions\/\d{4}-\d{2}-\d{2}"|\b\d{1,2} (January|February|March|April|May|June|July|August|September|October|November|December) \d{4}\b/, "source latest-report block must not hardcode dates");
  const homepage = await readFile(path.join(ROOT, ".pages-dist", "index.html"), "utf8");
  const block = homepage.match(/<section class="latest-official"[\s\S]*?<\/section>/);
  assert.ok(block, "built latest official reports block is missing");
  assert.match(block[0], /Latest official reports/);
  assert.match(block[0], /href="\/irish-visa-decisions-today"/);
  assert.match(block[0], /href="\/vfs-tracking"/);
  assert.match(block[0], /data-latest-decision-link href="\/decisions\/\d{4}-\d{2}-\d{2}"/);
  for (const slug of OFFICE_SLUGS) {
    assert.match(block[0], new RegExp(`href="/reports/${slug}/`), `${slug} latest report`);
    assert.doesNotMatch(block[0], new RegExp(`href="/${slug}-visa-decisions"`), `${slug} office link is repeated`);
  }
  const footer = homepage.match(/<!-- site-footer:start -->[\s\S]*?<!-- site-footer:end -->/);
  assert.ok(footer, "shared footer is missing");
  assert.match(footer[0], /Sitemap:/);
  assert.match(footer[0], /href="\/sitemap\.xml"/);
})();
});
