import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// README facts drift silently: the numbers were 42k/61k/65k for months while
// the data moved on. Every figure the README quotes about volume is generated
// from the same manifest the site reads, and this test fails when they diverge.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const fmt = (n) => n.toLocaleString('en-US');

const manifest = JSON.parse(read('data/data_manifest.json'));
const decisions = JSON.parse(read('data/visa_decisions.json'));
const readme = read('README.md');

const sum = (key) => manifest.offices.reduce((total, office) => total + Number(office[key] || 0), 0);
const placeholders = decisions.filter((row) => /NO_FILE|CLOSED|UPLOAD|SATURDAY|SUNDAY|EMBASSY/i.test(String(row[1] || ''))).length;
const archiveReports = (slug) => (manifest.offices.find((office) => office.slug === slug)?.archive_reports || []).length;

test('README volume figures match the data manifest', () => {
  const latest = fmt(sum('decisions'));
  const archive = fmt(sum('archive_decisions'));
  const newDelhi = fmt(decisions.length - placeholders);

  assert.ok(readme.includes(`**${latest} latest-report rows**`), `README must quote ${latest} latest-report rows`);
  assert.ok(readme.includes(`**${archive} rows**`), `README must quote ${archive} archived rows`);
  assert.ok(readme.includes(`**${newDelhi} decisions plus ${placeholders} dated placeholders**`),
    `README must quote ${newDelhi} decisions plus ${placeholders} placeholders`);
});

test('README dated-report counts match the archive', () => {
  for (const [slug, label] of [['abu-dhabi', 'Abu Dhabi'], ['abuja', 'Abuja'], ['ankara', 'Ankara']]) {
    const count = archiveReports(slug);
    assert.ok(readme.includes(`**${count} ${label}**`), `README must quote ${count} ${label} reports`);
  }
});

test('the New Delhi daily tracker and the latest file describe the same decisions', () => {
  const newDelhi = manifest.offices.find((office) => office.slug === 'new-delhi');
  assert.equal(decisions.length - placeholders, newDelhi.decisions,
    'the daily tracker (minus placeholders) and the latest official file must agree');
});
