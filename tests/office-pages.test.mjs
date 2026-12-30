import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import { officeTitle } from "../tools/build/office-seo.mjs";
import { longDate } from "../tools/data/freshness.mjs";
import { officeFileKind } from "../tools/data/office-history.mjs";

const ROOT = new URL("../", import.meta.url);
const SITE = "https://irishvisaupdatetracker.pages.dev";
const escapeRegExp = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const COUNTRY_INTENT = {
  "new-delhi": /India, Bangladesh, Nepal and Sri Lanka/,
  beijing: /China, Hong Kong, Macau and Mongolia/,
  "abu-dhabi": /UAE, Afghanistan, Algeria/,
  abuja: /Nigeria, Côte d’Ivoire, Ghana and Senegal/,
  ankara: /Türkiye, Azerbaijan and visa-required nationals resident in Saudi Arabia/,
  dublin: /Pakistan[^.]*transferred|transferred[^.]*Pakistan/s,
};

const PAGES = [
  { file: "new-delhi-visa-decisions.html", route: "/new-delhi-visa-decisions", slug: "new-delhi", name: "New Delhi" },
  { file: "beijing-visa-decisions.html", route: "/beijing-visa-decisions", slug: "beijing", name: "Beijing" },
  { file: "abu-dhabi-visa-decisions.html", route: "/abu-dhabi-visa-decisions", slug: "abu-dhabi", name: "Abu Dhabi" },
  { file: "abuja-visa-decisions.html", route: "/abuja-visa-decisions", slug: "abuja", name: "Abuja" },
  { file: "ankara-visa-decisions.html", route: "/ankara-visa-decisions", slug: "ankara", name: "Ankara" },
  { file: "dublin-visa-decisions.html", route: "/dublin-visa-decisions", slug: "dublin", name: "Dublin" },
];

async function read(name) {
  return readFile(new URL(name, ROOT), "utf8");
}

test("every office page has a share card of the size its markup declares", async () => {
  const manifest = JSON.parse(await read("data/data_manifest.json"));
  for (const page of PAGES) {
    const html = await read(page.file);
    assert.match(
      html,
      new RegExp(`<meta property="og:image" content="${SITE}/assets/social/office-${page.slug}\\.png">`),
      page.file,
    );
    assert.match(html, /<meta property="og:image:width" content="1200">/, page.file);
    assert.match(html, /<meta property="og:image:height" content="630">/, page.file);
    assert.match(html, /<meta name="twitter:card" content="summary_large_image">/, page.file);
    const png = await readFile(new URL(`assets/social/office-${page.slug}.png`, ROOT));
    assert.equal(png.subarray(1, 4).toString(), "PNG", page.file);
    assert.equal(png.readUInt32BE(16), 1200, page.file);
    assert.equal(png.readUInt32BE(20), 630, page.file);
    assert.match(html, /href="\/visa-list-dates\.ics"/, page.file);
    assert.match(html, /one all-day event per office/, page.file);

    const office = manifest.offices.find((item) => item.slug === page.slug);
    assert.ok(office, page.file);
    assert.ok(html.includes(office.name), page.file);
    assert.ok(html.includes(Number(office.decisions).toLocaleString("en-IE")), page.file);
    assert.ok(html.includes(longDate(office.report_date)), page.file);
  }
});

test("the case-check page links the calendar in its static HTML", async () => {
  const html = await read("check.html");
  assert.match(html, /href="\/visa-list-dates\.ics"/);
  assert.match(html, /one all-day event per office/);
});

test("every office page states the counts its stored file holds", async () => {
  const manifest = JSON.parse(await read("data/data_manifest.json"));
  const digits = (value) => Number(String(value || "").replace(/[^0-9]/g, ""));
  for (const page of PAGES) {
    const html = await read(page.file);
    const file = JSON.parse(await read(`data/embassy-${page.slug}.json`));
    const storedRows = Array.isArray(file.decisions) ? file.decisions.length : 0;
    const record = (manifest.offices || []).find((office) => office.slug === page.slug) || {};
    const latest = Number(record.decisions);
    const shownLatest = digits((html.match(/data-office="decisions">([^<]*)/) || [])[1]);
    assert.equal(
      shownLatest,
      latest,
      `${page.file} shows ${shownLatest} latest decisions; the stored latest file holds ${latest}`,
    );
    assert.equal(
      Number(record.archive_decisions),
      storedRows,
      `${page.file}: the manifest says ${record.archive_decisions} stored decisions; data/embassy-${page.slug}.json holds ${storedRows}`,
    );
    const archiveText = (html.match(/data-office="archive">([^<]*)/) || [])[1] || "";
    const archiveCount = archiveText.match(/([0-9,]+)\s+decisions/);
    if (archiveCount) {
      assert.equal(
        digits(archiveCount[1]),
        storedRows,
        `${page.file} shows ${digits(archiveCount[1])} stored decisions; data/embassy-${page.slug}.json holds ${storedRows}`,
      );
    }
    if (latest !== storedRows) {
      assert.match(
        html,
        /In the latest (?:official table|file|report)/,
        `${page.file} shows ${latest} latest decisions beside ${storedRows} stored rows without naming the latest file`,
      );
    }
  }
});

test("the Dublin page pages through every stored decision, and other offices do not", async () => {
  const html = await read("dublin-visa-decisions.html");
  assert.match(html, /<section id="dublin-decisions" data-office-decisions="dublin" data-office-decisions-src="\/data\/embassy-dublin\.json" data-office-decisions-preview-src="\/data\/office-recent-decisions\.json" data-office-decisions-preview-size="100">/);
  assert.match(html, /data-office-decisions-start>Load the list</);
  assert.match(html, /data-office-decisions-size/);
  assert.match(html, /data-office-decisions-rows/);
  assert.match(html, /src="\/scripts\/office-decisions\.js" defer/);
  for (const page of PAGES.filter((item) => item.slug !== "dublin")) {
    const other = await read(page.file);
    assert.doesNotMatch(other, /data-office-decisions=/, `${page.file} carries the Dublin list`);
    assert.doesNotMatch(other, /scripts\/office-decisions\.js/, `${page.file} loads the Dublin list script`);
  }
});

test("office pages carry unique crawl metadata and working schema (+2 more)", async () => {
  await (async () => {
  for (const page of PAGES) {
    const html = await read(page.file);
    assert.match(html, new RegExp(`<title>[^<]*${page.name}[^<]*</title>`), page.file);
    if (page.slug === 'ankara') {
      assert.match(html, /<title>Ankara visa decisions Ireland: [\d,]+ decisions, \d{1,2} [A-Z][a-z]{2}(?: \d{4})?<\/title>/, page.file);
    } else if (page.slug === 'new-delhi') {
      assert.match(html, /<title>Ireland visa decision New Delhi: [\d,]+ decisions, \d{1,2} [A-Z][a-z]{2}(?: \d{4})?<\/title>/, page.file);
    } else {
      assert.match(html, new RegExp(`<title>Ireland visa decisions ${page.name}: [\\d,]+ decisions, \\d{1,2} [A-Z][a-z]{2}(?: \\d{4})?</title>`), page.file);
    }
    assert.match(html, new RegExp(`<h1>[^<]*${page.name}[^<]*</h1>`), page.file);
    assert.match(html, /<section class="page-answer"/, page.file);
    assert.match(html, /What this page answers/, page.file);
    assert.match(html, /What it cannot tell you/, page.file);
    assert.match(html, /<section id="country-faq">/, page.file);
    assert.match(html, /Country-specific questions/, page.file);
    assert.match(html, /"@type": "FAQPage"/, page.file);
    if (page.slug === 'new-delhi') {
      assert.match(html, /<h1>Ireland visa decision New Delhi and Ireland visa decisions Delhi<\/h1>/, page.file);
    } else {
      assert.match(html, /<h1>[^<]*Irish visa decisions<\/h1>/, page.file);
    }
    const description = html.match(/<meta name="description" content="([^"]*)"/)?.[1] || "";
    assert.ok(description.length > 80 && description.length <= 160, `${page.file}: description is ${description.length} chars`);
    if (page.slug === 'ankara') {
      assert.ok(description.length <= 155, `${page.file}: description is ${description.length} chars`);
      assert.match(description, /^Ankara visa decisions Ireland: \d[\d,]* decisions in the \d{1,2} [A-Z][a-z]+ \d{4} weekly file/, page.file);
      assert.match(description, /Checked \d{1,2} [A-Z][a-z]{2} \d{4}\./, page.file);
      assert.match(description, /Not an approval rate\./, page.file);
    }
    assert.match(html, new RegExp(`<link rel="canonical" href="${SITE}${page.route}">`), page.file);
    assert.doesNotMatch(html, /<meta name="robots"[^>]*noindex/i, page.file);
    assert.doesNotMatch(html, /X-Robots-Tag/i, page.file);
    assert.doesNotMatch(html, /"@type": "Dataset"/);
    assert.match(html, /"@type": "FAQPage"/);
    assert.match(html, /"@type": "BreadcrumbList"/);
    assert.match(html, COUNTRY_INTENT[page.slug], `${page.file}: country intent missing from visible copy`);
    assert.match(html, new RegExp(`<link rel="alternate" type="text/markdown" href="${page.route}\\.md"`), page.file);
    assert.match(html, new RegExp(`og:image" content="${SITE}/assets/social/office-${page.slug}\\.png"`), page.file);
    assert.match(html, /href="\/monthly-report\?utm_source=office_page/, page.file);
    assert.doesNotMatch(html, /href="\/press"/, page.file);
    assert.match(html, /href="\/about#press"/, page.file);
    assert.doesNotMatch(html, /by email/i, page.file);
    assert.match(html, /data-office="decisions"/);
    assert.match(html, /data-office="latest-date"/);
    assert.match(html, /data-office="source-file"/);
    assert.match(html, /Recent report history/);
    assert.match(html, new RegExp(`<tbody[^>]*data-report-history="${page.slug}"`), page.file);
    assert.match(html, /Approval rate/);
    assert.match(html, /Official source/);
    assert.match(html, /At most 8 rows are shown; consecutive unchanged snapshots are collapsed into one row\./);
    assert.doesNotMatch(html, /undefined|\[object Object\]/, page.file);
    assert.match(html, /src="\/scripts\/time-mode.js"/, page.file);
    assert.doesNotMatch(html, /src="\/time-mode.js"/, page.file);
  }
})();
  await (async () => {
  const html = await read("new-delhi-visa-decisions.html");
  assert.match(html, /Latest official-file day/);
  assert.match(
    html,
    /data-office="latest-day">\d{1,2} [A-Z][a-z]+ \d{4}: [\d,]+ decisions? \([\d,]+ approved, [\d,]+ refused\)/,
  );
  assert.match(html, /Tracker’s latest day/);
  assert.match(
    html,
    /data-office="tracker-latest">\d{1,2} [A-Z][a-z]+ \d{4}: [\d,]+ decisions \([\d,]+ approved, [\d,]+ refused; partial day, not in the .* official file\)/,
  );
  assert.match(html, /partial day, not in the .* official file/);
})();
  await (async () => {
  for (const page of PAGES) {
    const html = await read(page.file);
    assert.match(html, new RegExp(`/visa\\?tab=search(?:&amp;|&)office=${page.slug}`, "i"), page.file);
    assert.match(html, /<label[^>]*>Search by application number<\/label>/, page.file);
    assert.match(html, /Cite this page:/, page.file);
    for (const other of PAGES) {
      if (other.file === page.file) continue;
      assert.match(html, new RegExp(`href="${other.route}"`), `${page.file} is missing ${other.route}`);
      const anchor = other.slug === "new-delhi"
        ? "New Delhi Irish visa decisions"
        : `Irish visa decisions in ${other.name}`;
      assert.match(html, new RegExp(`>${anchor}<\/a>`), `${page.file} is missing a descriptive ${other.name} anchor`);
    }
    assert.match(html, /href="\/visa-processing-times"/, page.file);
    assert.match(html, /href="\/daily-summaries"/, page.file);
    assert.match(html, /href="\/help"/, page.file);
    assert.match(html, /Searchable history/);
    assert.match(html, /class="table-wrap"[^>]*role="region"[^>]*tabindex="0"/);
    assert.match(html, /<section id="report-history">/);
    assert.match(html, /aria-label="Recent [^"]+ report history"/);

    // The office strip lists all six offices on every office page, so the
    // footer does not repeat them and keeps only the reporting entry point.
    const header = html.match(/<nav class="office-chips"[\s\S]*?<\/nav>/)?.[0] || '';
    assert.ok(header, `${page.file} has no office strip`);
    assert.equal((header.match(/<a\b/g) || []).length, PAGES.length, `${page.file} office strip must list the six offices once`);
    for (const other of PAGES) {
      assert.match(header, new RegExp(`href="${other.route}"`), `${page.file} office strip is missing ${other.route}`);
    }
    assert.match(header, new RegExp(`href="${page.route}" aria-current="page"`), `${page.file} office strip does not mark its own page`);
    const footer = html.slice(html.indexOf('<footer'), html.indexOf('</footer>'));
    assert.match(footer, /href="\/status"/, `${page.file} footer is missing the office reports link`);
    assert.match(footer, /href="\/sitemap.xml"/, `${page.file} footer is missing the sitemap link`);
  }
})();
});

test("office page titles and latest-file FAQ follow current report dates", async () => {
  const freshness = JSON.parse(await read("data/freshness.json"));
  const manifest = JSON.parse(await read("data/data_manifest.json"));
  const visa = JSON.parse(await read("data/visa_decisions.json"));
  const byDate = new Map();
  for (const row of visa) {
    if (!Array.isArray(row) || !/^(approved|refused)$/i.test(String(row[2] || "").trim())) continue;
    const date = String(row[0] || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const bucket = byDate.get(date) || { total: 0, approved: 0, refused: 0 };
    bucket.total += 1;
    bucket[String(row[2]).trim().toLowerCase() === "approved" ? "approved" : "refused"] += 1;
    byDate.set(date, bucket);
  }
  const historyDates = [...byDate.keys()].sort();

  for (const page of PAGES) {
    const current = freshness.offices.find((office) => office.slug === page.slug);
    assert.ok(current, `${page.file}: missing freshness record`);
    const embassy = JSON.parse(await read(`data/embassy-${page.slug}.json`));
    const manifestOffice = manifest.offices.find((office) => office.slug === page.slug);
    assert.ok(manifestOffice, `${page.file}: missing manifest record`);
    assert.equal(embassy.report_date, current.report_date, `${page.file}: embassy and freshness report dates disagree`);
    assert.equal(manifestOffice.report_date, current.report_date, `${page.file}: manifest and freshness report dates disagree`);

    const html = await read(page.file);
    const reportDate = longDate(current.report_date);
    const title = officeTitle(page.slug, current.report_date, current.decisions, current.refused);
    const kind = officeFileKind(page.slug);
    const answer = `The latest official ${kind} is dated ${reportDate} and contains ` +
      `${Number(current.decisions).toLocaleString("en-IE")} decisions: ` +
      `${Number(current.approved).toLocaleString("en-IE")} approved and ` +
      `${Number(current.refused).toLocaleString("en-IE")} refused.`;

    const reportCount = Array.isArray(manifestOffice.archive_reports) ? manifestOffice.archive_reports.length : 0;
    const archiveTotal = Number(manifestOffice.archive_decisions).toLocaleString("en-IE");
    const expectedHistory = page.slug === "new-delhi"
      ? `${historyDates.length} ${historyDates.length === 1 ? "day" : "days"} with published decisions`
      : kind === "snapshot" ? "the latest snapshot" : `${reportCount} weekly reports`;
    const expectedArchive = page.slug === "new-delhi"
      ? `${expectedHistory}${historyDates.length ? `, from ${longDate(historyDates[0])}` : ""}`
      : kind === "snapshot"
        ? `1 snapshot · ${archiveTotal} decisions`
        : `${reportCount} weekly reports · ${archiveTotal} decisions`;
    let expectedLatestDay = "";
    let expectedTrackerLatest = "";
    if (page.slug === "new-delhi") {
      const officialDate = String(manifestOffice.report_date).slice(0, 10);
      const latestDay = historyDates.filter((date) => date <= officialDate).at(-1);
      const latestBucket = byDate.get(latestDay);
      const trackerDay = historyDates.at(-1);
      const trackerBucket = byDate.get(trackerDay);
      const countLabel = (total) => `${Number(total).toLocaleString("en-IE")} ${Number(total) === 1 ? "decision" : "decisions"}`;
      expectedLatestDay = `${longDate(latestDay)}: ${countLabel(latestBucket.total)} ` +
        `(${Number(latestBucket.approved).toLocaleString("en-IE")} approved, ` +
        `${Number(latestBucket.refused).toLocaleString("en-IE")} refused)`;
      expectedTrackerLatest = trackerDay > latestDay
        ? `${longDate(trackerDay)}: ${countLabel(trackerBucket.total)} ` +
          `(${Number(trackerBucket.approved).toLocaleString("en-IE")} approved, ` +
          `${Number(trackerBucket.refused).toLocaleString("en-IE")} refused; ` +
          `partial day, not in the ${longDate(latestDay)} official file)`
        : "No later tracker rows beyond the latest official file.";
    }

    assert.match(html, new RegExp(`<title>${escapeRegExp(title)}</title>`), `${page.file}: title date is stale`);
    assert.match(html, new RegExp(`property="og:title" content="${escapeRegExp(title)}"`), `${page.file}: og:title date is stale`);
    const faqSection = html.match(/<h2>Frequently asked questions<\/h2>\s*<div class="faq">([\s\S]*?)<\/div>/);
    assert.ok(faqSection, `${page.file}: missing visible FAQ section`);
    assert.ok(faqSection[1].includes(`<h3>How current is the ${page.name} data?</h3>`), `${page.file}: visible FAQ question is stale`);
    assert.ok(faqSection[1].includes(`<p>${answer}</p>`), `${page.file}: visible latest-file FAQ is stale`);
    const jsonLd = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
    const faqPage = jsonLd["@graph"].find((node) => node["@type"] === "FAQPage");
    const question = faqPage?.mainEntity?.find((item) => item.name === `How current is the ${page.name} data?`);
    assert.equal(question?.acceptedAnswer?.text, answer, `${page.file}: JSON-LD FAQ date is stale`);
    assert.match(html, new RegExp(`data-office="latest-date">${escapeRegExp(reportDate)}<`), `${page.file}: fallback latest date is stale`);
    assert.ok(html.includes(`data-office="history">${expectedHistory}`), `${page.file}: fallback history is stale`);
    assert.ok(html.includes(`data-office="archive">${expectedArchive}`), `${page.file}: fallback archive is stale`);
    if (page.slug === "new-delhi") {
      assert.ok(html.includes(`data-office="latest-day">${expectedLatestDay}`), `${page.file}: fallback latest day is stale`);
      assert.ok(html.includes(`data-office="tracker-latest">${expectedTrackerLatest}`), `${page.file}: fallback tracker latest day is stale`);
    }
    assert.ok(html.includes(`data-office="source-file" href="${embassy.source_file}"`), `${page.file}: fallback source file is stale`);
    assert.ok(html.includes(`Updated ${reportDate}.`), `${page.file}: citation date is stale`);

    const checkedDate = String(current.last_success_at || current.checked_at || "").slice(0, 10);
    assert.match(html, new RegExp(`"dateModified": "${escapeRegExp(checkedDate)}"`), `${page.file}: JSON-LD dateModified is stale`);
  }
});

test("the sitemap lists every office page with a lastmod (+1 more)", async () => {
  await (async () => {
  const sitemap = await read("sitemap.xml");
  for (const page of PAGES) {
    assert.match(sitemap, new RegExp(`<loc>${SITE}${page.route}</loc>`), page.file);
    const block = sitemap.match(new RegExp(`<url>\\s*<loc>${SITE}${page.route}</loc>[\\s\\S]*?</url>`));
    assert.ok(block, `${page.file} is missing a sitemap entry`);
    assert.match(block[0], /<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/, page.file);
  }
})();
  await (async () => {
  const html = await read("abu-dhabi-visa-decisions.html");
  assert.doesNotMatch(html, /<title>[^<]*Pakistan/);
  assert.doesNotMatch(html, /Pakistan,/);
  assert.match(html, /Abu Dhabi’s published country list does not include Pakistan/);
  assert.match(html, /<a href="\/dublin-visa-decisions">Dublin Visa Office<\/a>/);

  const config = JSON.parse(await read("embassy-config.json"));
  const abuDhabi = config.embassies.find((office) => office.slug === "abu-dhabi");
  const dublin = config.embassies.find((office) => office.slug === "dublin");
  assert.ok(abuDhabi, "Abu Dhabi office is missing from embassy-config.json");
  assert.ok(dublin, "Dublin office is missing from embassy-config.json");
  assert.ok(!abuDhabi.countries.includes("Pakistan"));
  assert.ok(dublin.countries.includes("Pakistan"));

  const generator = await read("tools/build/office-pages.mjs");
  const abuDhabiSource = generator.slice(
    generator.indexOf("slug: 'abu-dhabi'"),
    generator.indexOf("slug: 'abuja'"),
  );
  assert.doesNotMatch(abuDhabiSource, /title: '[^']*Pakistan/);
  assert.doesNotMatch(abuDhabiSource, /description: '[^']*Pakistan/);
  assert.doesNotMatch(abuDhabiSource, /coverage: \[[^\]]*Pakistan/);
  assert.match(abuDhabiSource, /href="\/dublin-visa-decisions"/);

  const agentDocs = await read("functions/_lib/content/_agent-docs.js");
  const abuDhabiDocs = agentDocs.slice(
    agentDocs.indexOf("export const ABU_DHABI_MARKDOWN"),
    agentDocs.indexOf("export const ABUJA_MARKDOWN"),
  );
  assert.doesNotMatch(abuDhabiDocs, /title: "[^"]*Pakistan/);
  assert.doesNotMatch(abuDhabiDocs, /countries: "[^"]*Pakistan/);
  assert.match(abuDhabiDocs, /\[Dublin Visa Office\]\(https:\/\/irishvisaupdatetracker\.pages\.dev\/dublin-visa-decisions\)/);
})();
});


test("every office page has a plain top office link block and a real at-a-glance summary", async () => {
  const freshness = JSON.parse(await read("data/freshness.json"));
  for (const page of PAGES) {
    const html = await read(page.file);
    const current = freshness.offices.find((office) => office.slug === page.slug);
    assert.ok(current, `${page.file}: missing freshness record`);
    const top = html.match(/<nav class="page-nav office-links"[\s\S]*?<\/nav>/)?.[0] || "";
    assert.ok(top, `${page.file}: missing top office links`);
    assert.ok(
      html.indexOf('class="page-nav office-links"') < html.indexOf('<section id="what-changed">'),
      `${page.file}: top office links are not before the first data section`,
    );
    for (const other of PAGES) {
      if (other.slug === page.slug) continue;
      assert.match(
        top,
        new RegExp(`<a href="${other.route}">${other.name} visa decisions</a>`),
        `${page.file}: missing plain anchor for ${other.name}`,
      );
    }
    const summary = html.match(/<section class="page-answer office-summary"[\s\S]*?<\/section>/)?.[0] || "";
    assert.ok(summary, `${page.file}: missing office summary`);
    assert.ok(
      html.indexOf('class="page-answer office-summary"') < html.indexOf('<section id="what-changed">'),
      `${page.file}: office summary is not near the top`,
    );
    const n = (value) => Number(value).toLocaleString("en-IE");
    assert.ok(summary.includes(longDate(current.report_date)), `${page.file}: summary lacks report date`);
    assert.ok(summary.includes(n(current.decisions)), `${page.file}: summary lacks decisions`);
    assert.ok(summary.includes(n(current.approved)), `${page.file}: summary lacks approved count`);
    assert.ok(summary.includes(n(current.refused)), `${page.file}: summary lacks refused count`);
    const checked = String(current.last_success_at || current.checked_at).slice(0, 10);
    assert.ok(summary.includes(longDate(checked)), `${page.file}: summary lacks checked date`);
  }
});


test("the New Delhi page uses the real split query wording and links its data", async () => {
  const html = await read("new-delhi-visa-decisions.html");
  const manifest = JSON.parse(await read("data/data_manifest.json"));
  const office = manifest.offices.find((item) => item.slug === "new-delhi");
  const count = Number(office.decisions).toLocaleString("en-IE");
  const approved = Number(office.approved).toLocaleString("en-IE");
  const refused = Number(office.refused).toLocaleString("en-IE");
  const title = html.match(/<title>([\s\S]*?)<\/title>/)?.[1] || "";
  const description = html.match(/<meta name="description" content="([^"]*)"/)?.[1] || "";
  const h1 = html.match(/<h1>([\s\S]*?)<\/h1>/)?.[1] || "";
  assert.ok(title.startsWith("Ireland visa decision New Delhi: "), "title lacks the singular New Delhi query");
  assert.ok(title.includes(`${count} decisions`), "title lacks the real New Delhi count");
  assert.ok(title.length <= 60, `title is ${title.length} characters`);
  assert.ok(description.includes("Ireland visa decision New Delhi"), "description lacks the singular New Delhi query");
  assert.ok(description.includes("Ireland visa decisions Delhi"), "description lacks the plural Delhi query");
  assert.ok(description.includes(count), "description lacks the real New Delhi count");
  assert.ok(description.includes(approved), "description lacks the real approved count");
  assert.ok(description.includes(refused), "description lacks the real refused count");
  assert.match(description, /Not an approval rate\./, "description lacks the not-an-approval-rate note");
  assert.ok(description.length <= 155, `description is ${description.length} characters`);
  assert.equal(h1, "Ireland visa decision New Delhi and Ireland visa decisions Delhi");
  assert.doesNotMatch(`${title} ${description} ${h1}`, /\b(?:[9][0-9]|[1-9][0-9]{2,})\s*%/, "no approval-rate claim is allowed");

  const marker = html.indexOf("<!-- first-paint:end -->");
  assert.ok(marker > -1, "missing first-paint marker");
  const firstPaint = html.slice(0, marker);
  const intro = html.indexOf('<p class="page-lede">');
  assert.ok(intro > -1, "missing intro");
  for (const figure of [longDate(office.report_date), count, approved, refused]) {
    assert.ok(firstPaint.includes(figure), `figures above the intro lack ${figure}`);
  }
  assert.ok(html.indexOf(count) < intro, "decision count is not above the intro");

  for (const href of ["#new-delhi-latest-list-title", "/india-visa-decisions", "/data/visa_decisions.json", "/visa?tab=search&amp;office=new-delhi", "/beijing-visa-decisions", "/abu-dhabi-visa-decisions", "/abuja-visa-decisions", "/ankara-visa-decisions", "/dublin-visa-decisions"]) {
    assert.ok(html.includes(`href="${href}"`), `New Delhi page is missing ${href}`);
  }
});
