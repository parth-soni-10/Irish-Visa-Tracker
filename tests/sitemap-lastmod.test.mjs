import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { updateSitemap } from "../tools/sitemap-lastmod.mjs";

const sitemap = (routes) => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${routes.map((route) => `  <url>\n    <loc>${route}</loc>\n    <lastmod>2026-12-01</lastmod>\n  </url>`).join("\n")}
</urlset>
`;

test("a route that _redirects answers with 301 is pruned even when its file exists", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sitemap-redirects-"));
  try {
    await fs.writeFile(path.join(dir, "_redirects"), "/retired /new#part 301\n/splat/* /new 301\n/rewrite /other 200\n");
    // The legacy file is still on disk, which is what used to keep the URL in
    // the sitemap after the rule retired it.
    await fs.writeFile(path.join(dir, "retired.html"), "<!doctype html><title>old</title>");
    await fs.writeFile(path.join(dir, "rewrite.html"), "<!doctype html><title>kept</title>");
    // `/splat/*` is a splat rule, so it must not shadow this real page.
    await fs.mkdir(path.join(dir, "splat"));
    await fs.writeFile(path.join(dir, "splat", "thing.html"), "<!doctype html><title>thing</title>");
    const file = path.join(dir, "sitemap.xml");
    await fs.writeFile(file, sitemap([
      "https://example.com/retired",
      "https://example.com/rewrite",
      "https://example.com/splat/thing",
    ]));

    const result = updateSitemap(file, new Map([
      ["/rewrite", "2026-12-01"],
      ["/splat/thing", "2026-12-01"],
    ]), dir);
    const xml = await fs.readFile(file, "utf8");

    assert.equal(result.pruned, 1);
    assert.equal(result.withoutLastmod, 0);
    assert.doesNotMatch(xml, /<loc>https:\/\/example\.com\/retired<\/loc>/);
    assert.match(xml, /<loc>https:\/\/example\.com\/rewrite<\/loc>/);
    assert.match(xml, /<loc>https:\/\/example\.com\/splat\/thing<\/loc>/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("a sitemap index is left alone", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sitemap-index-"));
  try {
    const file = path.join(dir, "sitemap.xml");
    const index = `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap><loc>https://example.com/sitemap-pages.xml</loc></sitemap>
</sitemapindex>
`;
    await fs.writeFile(file, index);

    const result = updateSitemap(file, new Map([["/about", "2026-12-01"]]), dir);

    assert.deepEqual(result, { updated: 0, pruned: 0, withoutLastmod: 0, added: 0, removed: 0 });
    assert.equal(await fs.readFile(file, "utf8"), index);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("a redirect target may still be listed when it is a real page", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sitemap-target-"));
  try {
    await fs.writeFile(path.join(dir, "_redirects"), "/old /new 301\n");
    await fs.writeFile(path.join(dir, "new.html"), "<!doctype html><title>new</title>");
    const file = path.join(dir, "sitemap.xml");
    await fs.writeFile(file, sitemap(["https://example.com/new"]));

    updateSitemap(file, new Map([["/new", "2026-12-01"]]), dir);
    const xml = await fs.readFile(file, "utf8");

    assert.match(xml, /<loc>https:\/\/example\.com\/new<\/loc>/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
