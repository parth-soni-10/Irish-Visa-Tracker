import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { longDate } from "../shared/dates.js";
import {
  AI_QA_PAGES,
  aiAnswers,
  aiAnswersBlock,
} from "../tools/build/ai-answers.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST = path.join(ROOT, ".pages-dist");
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");
const readDist = (file) => fs.readFileSync(path.join(DIST, file), "utf8");
const readJson = (file) => JSON.parse(read(file));
const num = (value) => Number(value).toLocaleString("en-IE");

const manifest = readJson("data/data_manifest.json");
const freshness = readJson("data/freshness.json");
const newDelhi = manifest.offices.find((office) => office.slug === "new-delhi");

const escapeRegExp = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const HTML_ENTITIES = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };

function decodeHtml(value) {
  return String(value).replace(/&(?:amp|lt|gt|quot|#39);/g, (entity) => HTML_ENTITIES[entity]);
}

function parseBlock(html, route) {
  const pattern = new RegExp(`<section[^>]*data-ai-qa="${escapeRegExp(route)}"[^>]*>([\\s\\S]*?)<\\/section>`);
  const match = html.match(pattern);
  assert.ok(match, `missing Q&A block for ${route}`);
  const heading = decodeHtml(match[1].match(/<h2>([\s\S]*?)<\/h2>/)?.[1] || "");
  const items = [...match[1].matchAll(/<h3>([\s\S]*?)<\/h3><p>([\s\S]*?)<\/p>/g)]
    .map((item) => ({ question: decodeHtml(item[1]), answer: decodeHtml(item[2]) }));
  return { heading, items, html: match[0] };
}

function sentences(text) {
  return String(text).split(/[.!?](?:\s+|$)/).map((part) => part.trim()).filter(Boolean);
}

test("Q&A blocks on the four target pages match the manifest-derived answers", () => {
  assert.ok(fs.existsSync(DIST), "run npm run build first");
  for (const [route, file] of Object.entries(AI_QA_PAGES)) {
    const expected = aiAnswers({ route, manifest, freshness });
    const block = aiAnswersBlock({ route, manifest, freshness });
    for (const [label, html] of [["source", read(file)], ["dist", readDist(file)]]) {
      const parsed = parseBlock(html, route);
      assert.equal(parsed.heading, expected.heading, `${label} ${file}: heading`);
      assert.deepEqual(parsed.items, expected.items, `${label} ${file}: Q&A items differ from manifest data`);
      assert.equal(parsed.html, block, `${label} ${file}: block differs from generated block`);
    }
    assert.ok(expected.items.length >= 2, `${route}: expected at least two questions`);
    for (const item of expected.items) {
      assert.ok(item.question.endsWith("?"), `${route}: question is not a question: ${item.question}`);
      assert.ok(sentences(item.answer).length >= 1 && sentences(item.answer).length <= 2,
        `${route}: answer is longer than two sentences: ${item.answer}`);
      assert.doesNotMatch(`${item.question} ${item.answer}`, /\b(?:chance|odds|guarantee)\b/i,
        `${route}: answer uses a banned word`);
    }
  }
});

test("Q&A answers use the real New Delhi figures and cover the five searcher questions", () => {
  const allQuestions = new Set();
  const texts = {};
  for (const [route, file] of Object.entries(AI_QA_PAGES)) {
    const dist = parseBlock(readDist(file), route);
    const text = `${dist.heading} ${dist.items.map((item) => `${item.question} ${item.answer}`).join(" ")}`;
    texts[route] = text;
    for (const item of dist.items) allQuestions.add(item.question);
    assert.ok(text.includes(num(newDelhi.decisions)), `${route}: missing New Delhi decision count`);
    assert.ok(text.includes(longDate(newDelhi.report_date)), `${route}: missing New Delhi report date`);
    assert.doesNotMatch(text, /46,384|10 December 2026/, `${route}: stale answer figures`);
  }
  for (const route of ["/", "/how-to-read-irish-visa-decision-list", "/check"]) {
    assert.ok(texts[route].includes(num(newDelhi.approved)), `${route}: missing approved count`);
    assert.ok(texts[route].includes(num(newDelhi.refused)), `${route}: missing refused count`);
  }
  for (const question of [
    "Are Irish visa decisions published weekly?",
    "How often are the lists updated?",
    "How do I check my decision?",
    "What does approved or refused mean?",
    "Why is my application number not on the list?",
  ]) {
    assert.ok(allQuestions.has(question), `missing searcher question: ${question}`);
  }
});

test("Q&A answers follow changed manifest figures instead of drifting", () => {
  const changedManifest = structuredClone(manifest);
  const changedFreshness = structuredClone(freshness);
  const office = changedManifest.offices.find((entry) => entry.slug === "new-delhi");
  office.report_date = "2027-02-05";
  office.decisions = 12345;
  office.approved = 10000;
  office.refused = 2345;
  const freshOffice = changedFreshness.offices.find((entry) => entry.slug === "new-delhi");
  freshOffice.report_date = "2027-02-05";
  freshOffice.published_at = "2027-02-05";

  for (const route of Object.keys(AI_QA_PAGES)) {
    const { items } = aiAnswers({ route, manifest: changedManifest, freshness: changedFreshness });
    const text = items.map((item) => `${item.question} ${item.answer}`).join(" ");
    assert.match(text, /5 February 2027/, `${route}: changed report date missing`);
    assert.match(text, /12,345/, `${route}: changed decision count missing`);
    assert.doesNotMatch(text, /48,002|28 December 2026/, `${route}: old figures kept after data change`);
  }
  const check = aiAnswers({ route: "/check", manifest: changedManifest, freshness: changedFreshness });
  const checkText = check.items.map((item) => item.answer).join(" ");
  assert.match(checkText, /10,000/);
  assert.match(checkText, /2,345/);
});
