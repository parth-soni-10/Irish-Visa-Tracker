import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { test } from "node:test";

const ROOT = new URL("../", import.meta.url);

const SKIP = new Set([".git", ".worktrees", ".pages-dist", "dist", "node_modules"]);

async function htmlFiles(dir = ROOT, found = []) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue;
    const url = new URL(entry.name + (entry.isDirectory() ? "/" : ""), dir);
    if (entry.isDirectory()) await htmlFiles(url, found);
    else if (entry.name.endsWith(".html")) found.push(url);
  }
  return found;
}

function collectDatasets(node, found = []) {
  if (Array.isArray(node)) {
    for (const item of node) collectDatasets(item, found);
    return found;
  }
  if (!node || typeof node !== "object") return found;
  if (node["@type"] === "Dataset") found.push(node);
  for (const value of Object.values(node)) collectDatasets(value, found);
  return found;
}

test("no served page carries a Dataset block", async () => {
  const files = await htmlFiles();
  let blocks = 0;
  let datasets = 0;

  for (const file of files) {
    const name = file.pathname.split("/").slice(-2).join("/");
    const html = await readFile(file, "utf8");
    for (const match of html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)) {
      blocks += 1;
      let parsed;
      assert.doesNotThrow(() => {
        parsed = JSON.parse(match[1]);
      }, `${name}: JSON-LD does not parse`);
      const found = collectDatasets(parsed);
      datasets += found.length;
      assert.equal(
        found.length,
        0,
        `${name}: Dataset block found (${found.map((node) => node.name || node["@id"] || "unnamed").join(", ")})`,
      );
    }
  }

  assert.ok(blocks >= 10, `expected JSON-LD blocks on served pages, found ${blocks}`);
  assert.equal(datasets, 0, "Dataset blocks must not come back");
});

test("the home page keeps its Organization, WebSite and SoftwareApplication blocks", async () => {
  const html = await readFile(new URL("index.html", ROOT), "utf8");
  for (const type of ["Organization", "WebSite", "SoftwareApplication"]) {
    assert.ok(html.includes(`"@type": "${type}"`), `home page is missing ${type}`);
  }
  assert.equal(collectDatasets(JSON.parse(html.match(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/)[1])).length, 0);
});
