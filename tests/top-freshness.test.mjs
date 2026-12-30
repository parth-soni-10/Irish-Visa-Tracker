import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { injectTopFreshness } from "../tools/build/deploy-pages.mjs";
import {
  checkedStamp,
  homeTopFreshness,
  loadFreshness,
  longDate,
  officeTopFreshness,
  siteToday,
} from "../tools/data/freshness.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const PAGE_FILES = {
  "new-delhi": "new-delhi-visa-decisions.html",
  beijing: "beijing-visa-decisions.html",
  "abu-dhabi": "abu-dhabi-visa-decisions.html",
  abuja: "abuja-visa-decisions.html",
  ankara: "ankara-visa-decisions.html",
  dublin: "dublin-visa-decisions.html",
};

function replaceElement(html, attr, value) {
  const re = new RegExp(`(<p[^>]*${attr}[^>]*>)[\\s\\S]*?(<\\/p>)`, "i");
  assert.match(html, re, `missing element with ${attr}`);
  return html.replace(re, `$1${value}$2`);
}

function elementByAttr(html, attr) {
  const match = html.match(new RegExp(`<p[^>]*${attr}[^>]*>([\\s\\S]*?)<\\/p>`, "i"));
  assert.ok(match, `missing element with ${attr}`);
  return match[1];
}

test("updated today follows the site time zone and never overrides an unavailable source", () => {
  assert.equal(siteToday("2026-06-30T23:30:00.000Z"), "2026-07-01");

  const office = {
    slug: "new-delhi",
    name: "New Delhi",
    status: "official",
    report_date: "2026-07-01",
    last_success_at: "2026-07-01T08:00:00.000Z",
  };
  const checked = checkedStamp(office.last_success_at);
  assert.equal(
    officeTopFreshness(office, new Date("2026-07-01T10:00:00.000Z")),
    `Updated today: latest official list dated 1 July 2026. Last checked: ${checked}.`,
  );
  assert.equal(
    officeTopFreshness(office, new Date("2026-06-30T23:30:00.000Z")),
    `Updated today: latest official list dated 1 July 2026. Last checked: ${checked}.`,
    "Dublin has already crossed into 1 July at 23:30 UTC on 30 June",
  );
  assert.equal(
    officeTopFreshness(office, new Date("2026-07-01T23:30:00.000Z")),
    `Latest official list: 1 July 2026. Last checked: ${checked}.`,
    "Dublin is on 2 July at 23:30 UTC on 1 July, so this is not today",
  );
  assert.doesNotMatch(
    officeTopFreshness(office, new Date("2026-07-01T10:00:00.000Z"), { allowToday: false }),
    /Updated today/,
  );

  const unavailable = officeTopFreshness(
    {
      slug: "dublin",
      name: "Dublin",
      status: "error",
      report_date: "2026-07-01",
      last_success_at: "2026-06-26T09:45:00.000Z",
      note: "HTTP 403 Cloudflare challenge",
    },
    new Date("2026-07-01T10:00:00.000Z"),
  );
  assert.match(unavailable, /^Dublin source unavailable at the last check\./);
  assert.match(unavailable, /HTTP 403/);
  assert.match(unavailable, /Latest stored list: 1 July 2026\./);
  assert.match(unavailable, /Last successful check: 26 June 2026, 09:45 UTC\./);
  assert.doesNotMatch(unavailable, /Updated today/);
});

async function changedFixture(temp) {
  const assets = path.join(temp, "assets");
  const dist = path.join(temp, "dist");
  const data = path.join(assets, "data");
  await mkdir(path.join(data, "reports"), { recursive: true });
  await mkdir(dist, { recursive: true });

  const manifest = JSON.parse(await readFile(path.join(ROOT, "data", "data_manifest.json"), "utf8"));
  const archive = JSON.parse(await readFile(path.join(ROOT, "data", "reports", "index.json"), "utf8"));
  const newDate = "2027-01-05";
  const checkedAt = "2027-01-05T10:00:00.000Z";

  manifest.generated_at = checkedAt;
  manifest.offices = manifest.offices.map((office, index) => {
    const decisions = 1000 + index * 111;
    const refused = 10 + index;
    const status = office.slug === "dublin" ? "error" : "official";
    return {
      ...office,
      report_date: newDate,
      as_of: newDate,
      fetched_at: checkedAt,
      status,
      decisions,
      approved: decisions - refused,
      refused,
      note: status === "error"
        ? "HTTP 403 Cloudflare challenge for https://www.irishimmigration.ie/visa-decisions/"
        : "",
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
  ]));

  let home = await readFile(path.join(ROOT, "index.html"), "utf8");
  home = replaceElement(home, "data-home-freshness", "STALE home freshness");
  await writeFile(path.join(dist, "index.html"), home);
  for (const office of manifest.offices) {
    let html = await readFile(path.join(ROOT, PAGE_FILES[office.slug]), "utf8");
    html = replaceElement(html, `data-office-top-freshness="${office.slug}"`, `STALE-${office.slug}`);
    await writeFile(path.join(dist, PAGE_FILES[office.slug]), html);
  }

  return { assets, dist, manifest, newDate, checkedAt };
}

test("a data drop moves top freshness wording on the home page and all six office pages without editing HTML", async (t) => {
  const temp = await mkdtemp(path.join(os.tmpdir(), "top-freshness-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const { assets, dist, manifest, newDate, checkedAt } = await changedFixture(temp);
  const dateText = longDate(newDate);
  const checkedText = checkedStamp(checkedAt);
  const fresh = loadFreshness(assets);
  const newestNames = manifest.offices
    .filter((office) => office.slug !== "dublin" && office.report_date === newDate)
    .map((office) => office.name)
    .join(", ");

  const first = injectTopFreshness({
    assetsRootDir: assets,
    distDir: dist,
    now: "2027-01-05T12:00:00.000Z",
  });
  assert.equal(first.home, true, "home top freshness line was not updated");
  assert.equal(first.offices.length, 6, "all six office top freshness lines must update");

  const home = elementByAttr(await readFile(path.join(dist, "index.html"), "utf8"), "data-home-freshness");
  assert.ok(
    home.startsWith(`Updated today: latest official list dated ${dateText} (${newestNames}).`),
    home,
  );
  assert.ok(home.includes(`Last checked: ${checkedText}.`), home);
  assert.match(home, /Dublin source unavailable at the last check\./);
  assert.match(home, /HTTP 403/);
  assert.doesNotMatch(home, /STALE|28 December 2026/);

  for (const office of manifest.offices) {
    const file = PAGE_FILES[office.slug];
    const text = elementByAttr(
      await readFile(path.join(dist, file), "utf8"),
      `data-office-top-freshness="${office.slug}"`,
    );
    assert.doesNotMatch(text, /STALE|28 December 2026/, `${file}: kept a stale or hardcoded date`);
    if (office.slug === "dublin") {
      assert.match(text, /^Dublin source unavailable at the last check\./, file);
      assert.match(text, /HTTP 403/, file);
      assert.ok(text.includes(`Latest stored list: ${dateText}.`), file);
      assert.ok(text.includes(`Last successful check: ${checkedText}.`), file);
      assert.doesNotMatch(text, /Updated today/, `${file}: unavailable source must not read fresh`);
    } else {
      assert.equal(
        text,
        `Updated today: latest official list dated ${dateText}. Last checked: ${checkedText}.`,
        `${file}: top freshness wording did not move with the data drop`,
      );
    }
  }

  // On the next day the same stored data must stop saying "updated today".
  const second = injectTopFreshness({
    assetsRootDir: assets,
    distDir: dist,
    now: "2027-01-06T12:00:00.000Z",
  });
  assert.equal(second.home, true);
  assert.equal(second.offices.length, 5, "the five available offices move from today to the real list date");
  const nextHome = elementByAttr(await readFile(path.join(dist, "index.html"), "utf8"), "data-home-freshness");
  assert.ok(
    nextHome.startsWith(`Latest official list: ${dateText} (${newestNames}).`),
    nextHome,
  );
  assert.doesNotMatch(nextHome, /Updated today/);
  for (const office of manifest.offices) {
    const text = elementByAttr(
      await readFile(path.join(dist, PAGE_FILES[office.slug]), "utf8"),
      `data-office-top-freshness="${office.slug}"`,
    );
    assert.doesNotMatch(text, /Updated today/);
    if (office.slug !== "dublin") {
      assert.equal(
        text,
        `Latest official list: ${dateText}. Last checked: ${checkedText}.`,
        `${PAGE_FILES[office.slug]}: next-day wording must give the real list date`,
      );
    }
  }
});

test("the checked-in home source cannot hardcode the top freshness date", async () => {
  const source = await readFile(path.join(ROOT, "index.html"), "utf8");
  const home = elementByAttr(source, "data-home-freshness");
  assert.doesNotMatch(home, /\b\d{1,2} (January|February|March|April|May|June|July|August|September|October|November|December) \d{4}\b/);
  assert.doesNotMatch(home, /\b\d{4}-\d{2}-\d{2}\b/);
  assert.doesNotMatch(home, /Updated today/);
});

test("the built home and office pages serve top freshness wording from stored data", async () => {
  const freshness = loadFreshness(ROOT);
  const home = await readFile(path.join(ROOT, ".pages-dist", "index.html"), "utf8");
  const homeTop = elementByAttr(home, "data-home-freshness");
  const newestDate = freshness.offices
    .filter((office) => office.status !== "error")
    .map((office) => office.report_date)
    .sort()
    .slice(-1)[0];
  assert.ok(
    homeTop.startsWith("Updated today: latest official list dated ") ||
      homeTop.startsWith("Latest official list: "),
    homeTop,
  );
  assert.ok(homeTop.includes(longDate(newestDate)), homeTop);
  assert.doesNotMatch(homeTop, /load from the stored data/);
  if (freshness.offices.some((office) => office.status === "error")) {
    assert.match(homeTop, /source unavailable at the last check/);
  }

  for (const office of freshness.offices) {
    const file = PAGE_FILES[office.slug];
    const html = await readFile(path.join(ROOT, ".pages-dist", file), "utf8");
    const top = elementByAttr(html, `data-office-top-freshness="${office.slug}"`);
    assert.doesNotMatch(top, /load from the stored data/, `${file}: placeholder still served`);
    assert.ok(top.includes(longDate(office.report_date)), `${file}: real report date missing`);
    if (office.status === "error") {
      assert.match(top, /source unavailable at the last check/, file);
      assert.doesNotMatch(top, /Updated today/, file);
    } else {
      assert.match(top, /^(Updated today: latest official list dated|Latest official list:)/, file);
      assert.ok(top.includes(`Last checked: ${checkedStamp(office.last_success_at || office.checked_at)}.`), file);
    }
  }

  // Keep the shared helper tied to the same stored record used by injection.
  assert.equal(
    homeTopFreshness(freshness, new Date(`${freshness.as_of}T12:00:00.000Z`)).includes(longDate(newestDate)),
    true,
  );
});
