/**
 * Agent-surface tests: content negotiation, Markdown documents, the 404
 * contract, and the metadata/structured data a crawler reads from index.html.
 *
 *   node --test tests/agent-docs.test.mjs
 *
 * These run without Wrangler: `_router.js` takes `env` as an argument, so a
 * fetch stub is enough to exercise the real routing decisions. Python's
 * scraper suites stay in pytest.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import {
  ABOUT_MARKDOWN,
  CONTACT_MARKDOWN,
  DOCUMENTS,
  HOME_MARKDOWN,
  MARKDOWN_ALIASES,
  PRIVACY_MARKDOWN,
  markdownResponse,
  mergeVary,
  negotiate,
  notFoundMarkdown,
} from "../functions/_lib/content/_agent-docs.js";
import router from "../functions/_lib/core/_router.js";
import { PAGES } from "../tools/build/site-chrome.mjs";

const ROOT = new URL("../", import.meta.url);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];
function longDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || ''));
  return match ? `${Number(match[3])} ${MONTHS[Number(match[2]) - 1]} ${match[1]}` : '';
}

async function read(name) {
  return readFile(new URL(name, ROOT), "utf8");
}

/** Text a crawler sees with scripts, styles and tags removed. */
function visibleText(html) {
  return html
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z]+;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const ASSETS = {
  async fetch(request) {
    const path = new URL(request.url).pathname;
    if (path === "/" || path === "/index.html") {
      return new Response("<!doctype html><h1>Irish Visa Decision Tracker</h1>", {
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    }
    if (path === "/about" || path === "/about.html") {
      return new Response("<!doctype html><h1>About</h1>", {
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    }
    if (path === "/404" || path === "/404/" || path === "/404.html") {
      return new Response("<!doctype html><h1>Page not found</h1>", {
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    }
    return new Response("<!doctype html><h1>Not found</h1>", {
      status: 404,
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  },
};

const env = { ASSETS };
const call = (path, accept, method = "GET") =>
  router.fetch(
    new Request(`https://irishvisaupdatetracker.pages.dev${path}`, {
      method,
      headers: accept ? { Accept: accept } : {},
    }),
    env
  );

test("negotiate: 4 checks", async () => {
  await (async () => {
  assert.equal(negotiate("text/markdown"), "markdown");
  assert.equal(negotiate("text/markdown, text/html;q=0.9"), "markdown");
  assert.equal(negotiate("text/markdown;q=0.9, text/html;q=0.8"), "markdown");
})();
  await (async () => {
  assert.equal(negotiate("text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"), "html");
  assert.equal(negotiate("text/html"), "html");
  assert.equal(negotiate("*/*"), "html");
  assert.equal(negotiate(null), "html");
  assert.equal(negotiate(""), "html");
})();
  await (async () => {
  assert.equal(negotiate("application/json"), "not-acceptable");
  assert.equal(negotiate("text/markdown;q=0"), "not-acceptable");
  assert.equal(negotiate("text/markdown;q=0, text/html;q=0"), "not-acceptable");
})();
  await (async () => {
  assert.equal(negotiate("text/markdown, text/html;q=0"), "markdown");
})();
});

test("agent Markdown follows the editorial dates used by the HTML (+2 more)", async () => {
  await (async () => {
  const dates = JSON.parse(await readFile(new URL("data/content-dates.json", ROOT), "utf8"));
  assert.match(ABOUT_MARKDOWN, new RegExp(`Last updated:\\*\\* ${longDate(dates.pages["/about"])}`));
  assert.match(PRIVACY_MARKDOWN, new RegExp(`Last updated:\\*\\* ${longDate(dates.pages["/privacy"])}`));
  assert.doesNotMatch(ABOUT_MARKDOWN, /21 October 2026/);
})();
  await (async () => {
  const docs = {
    home: HOME_MARKDOWN,
    about: ABOUT_MARKDOWN,
    contact: CONTACT_MARKDOWN,
    privacy: PRIVACY_MARKDOWN,
  };
  for (const [name, body] of Object.entries(docs)) {
    assert.ok(body.trim().length > 500, `${name} Markdown is too short`);
    const headings = body.split("\n").filter((line) => /^#{1,6} /.test(line));
    assert.equal(headings.filter((line) => line.startsWith("# ")).length, 1, `${name} needs one H1`);
    assert.ok(headings[0].startsWith("# "), `${name} must start its heading outline at H1`);
  }
})();
  await (async () => {
  for (const phrase of ["Embassy of Ireland", "visa decisions", "Stamp 1G", "employment", "community"]) {
    assert.match(HOME_MARKDOWN, new RegExp(phrase, "i"));
  }
  assert.match(HOME_MARKDOWN, /\/data\/visa_decisions\.json/);
  assert.match(HOME_MARKDOWN, /\/llms\.txt/);
})();
});

test("404 Markdown explains the miss and links the way back", () => {
  const body = notFoundMarkdown("/__ora-404-probe");
  assert.ok(body.length > 20);
  assert.match(body, /__ora-404-probe/);
  assert.match(body, /sitemap\.xml/);
  assert.match(body, /llms\.txt/);
});

test("router: 4 checks", async () => {
  await (async () => {
  const response = await call("/", "text/markdown");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Content-Type"), "text/markdown; charset=utf-8");
  assert.equal(response.headers.get("Vary"), "Accept");
  assert.match(await response.text(), /^# Irish Visa Decision Tracker/);
})();
  await (async () => {
  const response = await call("/", "text/html,application/xhtml+xml,*/*;q=0.8");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("Content-Type"), /^text\/html/);
  assert.match(response.headers.get("Vary"), /Accept/);
  assert.match(response.headers.get("Link"), /rel="alternate"/);
  assert.match(await response.text(), /<h1>/);
})();
  await (async () => {
  for (const [path, body] of MARKDOWN_ALIASES) {
    const response = await call(path, "text/html");
    assert.equal(response.status, 200, path);
    assert.equal(response.headers.get("Content-Type"), "text/markdown; charset=utf-8", path);
    assert.match(await response.text(), new RegExp(`^# ${body.split("\n")[0].slice(2)}`), path);
  }
})();
  await (async () => {
  const response = await call("/__ora-404-probe-c88mv9ow", "text/markdown");
  assert.equal(response.status, 404);
  assert.equal(response.headers.get("Content-Type"), "text/markdown; charset=utf-8");
  assert.equal(response.headers.get("Vary"), "Accept");
  const body = await response.text();
  assert.match(body, /__ora-404-probe-c88mv9ow/);
  assert.match(body, /llms\.txt/);
})();
});

test("router: 4 checks", async () => {
  await (async () => {
  const response = await call("/__ora-404-probe-c88mv9ow", "text/html");
  assert.equal(response.status, 404);
  assert.match(response.headers.get("Content-Type"), /^text\/html/);
  assert.match(response.headers.get("Vary"), /Accept/);
})();
  await (async () => {
  for (const path of ["/404", "/404/", "/404.html"]) {
    const response = await call(path, "text/html");
    assert.equal(response.status, 404, path);
    assert.match(response.headers.get("Content-Type"), /^text\/html/, path);
    assert.match(await response.text(), /Page not found/, path);
  }
})();
  await (async () => {
  const redirectingAssets = {
    async fetch(request) {
      const path = new URL(request.url).pathname;
      if (path === "/404-internal") {
        return new Response("<!doctype html><h1>Page not found</h1><a href=\"/sitemap.xml\">Sitemap</a>", {
          headers: { "Content-Type": "text/html; charset=utf-8" },
        });
      }
      if (path === "/404-internal.html") {
        return new Response(null, {
          status: 308,
          headers: { "Content-Type": "text/html; charset=utf-8", Location: "/404-internal" },
        });
      }
      if (path === "/404.html" || path === "/404") {
        return new Response(null, {
          status: 404,
          headers: { "Content-Type": "text/html; charset=utf-8", Location: "/404" },
        });
      }
      return new Response("missing", { status: 404 });
    },
  };
  const response = await router.fetch(
    new Request("https://irishvisaupdatetracker.pages.dev/__missing__", { headers: { Accept: "text/html" } }),
    { ASSETS: redirectingAssets }
  );
  assert.equal(response.status, 404);
  assert.equal(response.headers.get("Location"), null);
  assert.match(response.headers.get("Cache-Control"), /no-store/);
  assert.equal(response.headers.get("X-Robots-Tag"), "noindex");
  const body = await response.text();
  assert.match(body, /Page not found/);
  assert.match(body, /sitemap\.xml/);
})();
  await (async () => {
  const missingAssets = {
    async fetch() {
      return new Response(null, { status: 404, headers: { Location: "/404" } });
    },
  };
  const response = await router.fetch(
    new Request("https://irishvisaupdatetracker.pages.dev/__missing__", { headers: { Accept: "text/html" } }),
    { ASSETS: missingAssets }
  );
  assert.equal(response.status, 404);
  assert.equal(response.headers.get("Location"), null);
  assert.equal(response.headers.get("X-Robots-Tag"), "noindex");
  const body = await response.text();
  assert.match(body, /Page not found/);
  assert.match(body, /Back to the tracker/);
})();
});

test("router: 3 checks", async () => {
  await (async () => {
  const markdown = await call("/404", "text/markdown");
  assert.equal(markdown.status, 404);
  assert.equal(markdown.headers.get("Content-Type"), "text/markdown; charset=utf-8");
  assert.equal(markdown.headers.get("Vary"), "Accept");
  assert.match(await markdown.text(), /llms\.txt/);

  const head = await call("/404", "text/html", "HEAD");
  assert.equal(head.status, 404);
  assert.match(head.headers.get("Content-Type"), /^text\/html/);
  assert.equal(await head.text(), "");
})();
  await (async () => {
  const response = await call("/", "application/json");
  assert.equal(response.status, 406);
  assert.equal(response.headers.get("Content-Type"), "text/markdown; charset=utf-8");
})();
  await (async () => {
  const response = await call("/about.md", null, "HEAD");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Content-Type"), "text/markdown; charset=utf-8");
  assert.equal(await response.text(), "");
})();
});

test("markdownResponse: body-free for HEAD, Vary preserved on merge", () => {
  const head = markdownResponse("# Hi", 200, "HEAD");
  assert.equal(head.headers.get("Vary"), "Accept");
  assert.equal(markdownResponse("x").headers.get("Content-Type"), "text/markdown; charset=utf-8");

  const headers = new Headers({ Vary: "Accept-Encoding" });
  mergeVary(headers);
  assert.equal(headers.get("Vary"), "Accept-Encoding, Accept");
  mergeVary(headers);
  assert.equal(headers.get("Vary"), "Accept-Encoding, Accept");
});

test("every page title the app sets carries the brand (+2 more)", async () => {
  await (async () => {
  // Core titles in index.js (lazy tabs have their own titles in index-tabs.js)
  const core = await read("scripts/index.js");
  const titles = [...core.matchAll(/document\.title = '([^']+)'/g)].map((match) => match[1]);
  // Core app has 2 titles: landing page + search tab. Tabs module adds 2 more.
  assert.ok(titles.length >= 2, "expected core app titles");
  const homeTitle = 'Irish visa decision list: 46,384 New Delhi, 10 Dec 2026';
  assert.ok(titles.includes(homeTitle), 'the home page title is missing');
  for (const title of titles) {
    if (title === homeTitle) continue;
    assert.match(title, /Irish Visa Decision Tracker/);
  }
})();
  await (async () => {
  const html = await read("index.html");
  assert.match(html, /<html lang="en">/);
  const article = html.match(/<article class="static-fallback"[^>]*>([\s\S]*?)<\/article>/);
  assert.ok(article, "static fallback article is missing");
  const text = visibleText(article[1]);
  assert.ok(text.length > 500, `static homepage text is only ${text.length} chars`);
  assert.match(text, /Irish Visa Decision Tracker/);
  assert.match(text, /Embassy of Ireland/);
  assert.match(text, /Stamp 1G/);
  assert.match(text, /\/about|About the project/);

  const directory = html.match(/<section class="office-directory"[\s\S]*?<\/section>/);
  assert.ok(directory, "persistent office directory is missing");
  for (const slug of ["new-delhi", "beijing", "abu-dhabi", "abuja", "ankara", "dublin"]) {
    assert.match(directory[0], new RegExp(`href="/${slug}-visa-decisions"`), slug);
  }
  assert.match(directory[0], /href="\/irish-visa-decisions-today"/);
  assert.match(directory[0], /href="\/reports"/);
})();
  await (async () => {
  const html = await read("index.html");
  assert.match(html, /<link rel="canonical" href="https:\/\/irishvisaupdatetracker\.pages\.dev\/">/);
  assert.match(html, /<meta property="og:type" content="website">/);
  assert.match(html, /<meta property="og:image" content="https:\/\/irishvisaupdatetracker\.pages\.dev\/og-image\.png">/);
  assert.match(html, /<link rel="alternate" type="text\/markdown" href="\/index\.md"/);

  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  assert.equal(blocks.length, 1, "expected exactly one JSON-LD block");
  const data = JSON.parse(blocks[0][1]);
  const nodes = data["@graph"];
  const organization = nodes.find((node) => node["@type"] === "Organization");
  const app = nodes.find((node) => node["@type"] === "SoftwareApplication");
  const site = nodes.find((node) => node["@type"] === "WebSite");
  assert.ok(organization, "Organization node missing");
  assert.ok(app, "SoftwareApplication node missing");
  assert.ok(site, "WebSite node missing");
  assert.equal(organization.contactPoint["@type"], "ContactPoint");
  assert.ok(organization.contactPoint.email);
  assert.ok(organization.contactPoint.contactType);
  assert.equal(organization.address["@type"], "PostalAddress");
  assert.ok(organization.address.addressLocality);
  assert.equal(app.offers.price, "0");
  assert.ok(app.featureList.length >= 3);
})();
});

test("trust pages are real pages with the expected content (+2 more)", async () => {
  await (async () => {
  for (const [file, needles] of [
    ["about.html", ["About the Irish Visa Decision Tracker", "What it tracks", "What it is not"]],
    ["contact.html", ["Contact and corrections", "Where to send it", "soni.soni.parth@gmail.com"]],
    ["privacy.html", ["Privacy notice", "localStorage", "Form submissions"]],
  ]) {
    const html = await read(file);
    const text = visibleText(html);
    assert.ok(text.length > 500, `${file} has only ${text.length} chars`);
    assert.match(html, /<html lang="en">/);
    assert.match(html, /<link rel="canonical"/);
    for (const needle of needles) assert.match(text, new RegExp(needle));
  }
})();
  await (async () => {
  const sitemap = await read("sitemap.xml");
  for (const path of ["/", "/about", "/contact", "/corrections", "/privacy"]) {
    assert.match(sitemap, new RegExp(`<loc>https://irishvisaupdatetracker\\.pages\\.dev${path}</loc>`));
  }
  for (const page of PAGES) {
    if (page.file === "admin.html" || page.file === "404.html") continue;
    if (page.noindex) continue;
    assert.match(
      sitemap,
      new RegExp(`<loc>https://irishvisaupdatetracker\\.pages\\.dev${page.route}</loc>`),
      `${page.file} is missing from sitemap.xml`,
    );
  }
  assert.doesNotMatch(sitemap, /<loc>https:\/\/irishvisaupdatetracker\.pages\.dev\/community-timelines<\/loc>/);
  for (const [, block] of sitemap.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
    assert.match(block, /<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/, "every sitemap entry needs a lastmod");
  }
  const robots = await read("robots.txt");
  assert.match(robots, /Sitemap: https:\/\/irishvisaupdatetracker\.pages\.dev\/sitemap\.xml/);
  const llms = await read("llms.txt");
  assert.match(llms, /## When to use this/);
  assert.match(llms, /Accept: text\/markdown/);
  assert.doesNotMatch(llms, /\/after-approval\.md|\/after-refusal\.md/);
  assert.match(llms, /\/approved-or-refused#after-approval/);
})();
});

test("every negotiated document maps to a Markdown alternate and an HTML file", () => {
  for (const [path, doc] of DOCUMENTS) {
    assert.ok(doc.markdown.length > 500, path);
    assert.ok(doc.alternate.endsWith(".md"), path);
    assert.ok(MARKDOWN_ALIASES.has(doc.alternate), path);
    assert.ok(doc.file.endsWith(".html"), path);
  }
});

test("robots.txt uses only standard directives and has no Feed lines", async () => {
  const robots = await read("robots.txt");
  assert.doesNotMatch(robots, /^\s*Feed:/m);
  const directives = robots.split(/\r?\n/).map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
  for (const line of directives) {
    assert.match(line, /^(?:User-agent|Allow|Disallow|Sitemap):\s*\S+/, `unexpected robots.txt directive: ${line}`);
  }
});

test("retired after-decision Markdown aliases redirect to the merged page", async () => {
  assert.equal(DOCUMENTS.has("/after-approval"), false);
  assert.equal(DOCUMENTS.has("/after-refusal"), false);
  assert.equal(MARKDOWN_ALIASES.has("/after-approval.md"), false);
  assert.equal(MARKDOWN_ALIASES.has("/after-refusal.md"), false);
  for (const [path, target] of [
    ["/after-approval.md", "/approved-or-refused#after-approval"],
    ["/after-refusal.md", "/approved-or-refused#after-refusal"],
  ]) {
    const response = await call(path, "text/markdown");
    assert.equal(response.status, 301, path);
    assert.equal(
      response.headers.get("Location"),
      new URL(target, "https://irishvisaupdatetracker.pages.dev").href,
      path,
    );
  }
});
