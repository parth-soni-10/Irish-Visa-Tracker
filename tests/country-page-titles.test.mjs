import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { OFFICE_SLUGS } from '../shared/offices.js';
import { longDate } from '../tools/data/freshness.mjs';
import { COUNTRY_PAGES, countrySeo } from '../tools/build/growth-pages.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const manifest = JSON.parse(read('data/data_manifest.json'));
const freshness = JSON.parse(read('data/freshness.json'));

const PAGES = [
  { file: 'india-visa-decisions.html', country: 'India', office: 'new-delhi', officeName: 'New Delhi' },
  { file: 'bangladesh-visa-decisions.html', country: 'Bangladesh', office: 'dublin', officeName: 'Dublin' },
  { file: 'pakistan-visa-decisions.html', country: 'Pakistan', office: 'dublin', officeName: 'Dublin' },
  { file: 'nepal-visa-decisions.html', country: 'Nepal', office: 'new-delhi', officeName: 'New Delhi' },
  { file: 'sri-lanka-visa-decisions.html', country: 'Sri Lanka', office: 'new-delhi', officeName: 'New Delhi' },
  { file: 'nigeria-visa-decisions.html', country: 'Nigeria', office: 'abuja', officeName: 'Abuja' },
];


/** Figures in a title, with years removed. Days of the month are 1-2 digits. */
function titleFigures(title) {
  const noYears = String(title).replace(/\b(?:19|20)\d{2}\b/g, ' ');
  return (noYears.match(/\b\d[\d,]*\b/g) || [])
    .filter((value) => value.replace(/,/g, '').length >= 3);
}

/** A country title may carry a figure only when the title names it as an office figure. */
export function titleCarriesUnsupportedCount(title) {
  return titleFigures(title).length > 0 &&
    !/\boffice\b/i.test(title) &&
    !/\b(?:New Delhi|Beijing|Abu Dhabi|Abuja|Ankara|Dublin)\b/.test(title);
}

test('a country title with a figure must label it as an office figure', () => {
  assert.equal(titleCarriesUnsupportedCount('Bangladesh Irish visa decision list: 46,384, 10 Dec 2026'), true);
  assert.equal(titleCarriesUnsupportedCount('Nigeria Irish visa decision list: 420, 6 Dec 2026'), true);
  assert.equal(titleCarriesUnsupportedCount('Bangladesh Irish visa decisions: no count by nationality'), false);
  assert.equal(titleCarriesUnsupportedCount('New Delhi office: 46,384 decisions, 10 Dec 2026'), false);
});

test('every country page title avoids a figure it cannot support as a country count', () => {
  const files = fs.readdirSync(ROOT).filter((file) => file.endsWith('-visa-decisions.html'));
  const officeFiles = new Set(OFFICE_SLUGS.map((slug) => `${slug}-visa-decisions.html`));
  for (const file of files) {
    if (officeFiles.has(file)) continue;
    const html = read(file);
    const title = html.match(/<title>([^<]+)<\/title>/)?.[1] || '';
    assert.equal(
      titleCarriesUnsupportedCount(title),
      false,
      `${file}: "${title}" carries a figure without naming it as an office figure`,
    );
  }
});

test('the six country pages say no count by nationality and keep the office figure in context', () => {
  for (const page of PAGES) {
    const html = read(page.file);
    const title = html.match(/<title>([^<]+)<\/title>/)?.[1] || '';
    const description = html.match(/<meta name="description" content="([^"]+)"/)?.[1] || '';
    const office = manifest.offices.find((item) => item.slug === page.office);
    const decisions = Number(office.decisions).toLocaleString('en-IE');
    const date = longDate(office.report_date);
    const article = /^[aeiou]/i.test(page.country) ? 'an' : 'a';
    const config = COUNTRY_PAGES.find((entry) => entry.file === page.file);
    assert.ok(config, `${page.file}: missing country config`);
    const fresh = freshness.offices.find((item) => item.slug === page.office);
    const checkedAt = fresh && (fresh.last_attempt_at || fresh.last_success_at || fresh.checked_at);
    const expected = countrySeo(config, office, { checkedAt });

    assert.equal(title, expected.title, page.file);
    assert.equal(description, expected.description, page.file);
    assert.ok(title.length <= 60, `${page.file}: title is ${title.length} characters`);
    assert.ok(title.includes(decisions), `${page.file}: title lacks the office count`);
    assert.ok(title.includes(page.officeName), `${page.file}: title lacks the office name`);
    assert.match(description, /Not an approval rate\./, page.file);
    assert.ok(description.length <= 155, `${page.file}: description is ${description.length} characters`);

    if (page.file === 'nigeria-visa-decisions.html') {
      assert.match(title, /^Ireland visa decisions Abuja:/, page.file);
      assert.match(description, /^Visa decisions Ireland Abuja:/, page.file);
      assert.match(description, /Abuja office/, page.file);
      assert.ok(description.includes(`${decisions} Abuja office decisions`), page.file);
      assert.match(description, /No count by nationality\./, page.file);
      assert.match(description, /Not an approval rate\./, page.file);
      assert.ok(description.includes(date), page.file);
      assert.match(description, /Checked \d{1,2} [A-Z][a-z]{2} \d{4}\./, page.file);
    } else if (page.file === 'india-visa-decisions.html') {
      assert.match(title, /^Ireland visa decisions India: /, page.file);
      assert.match(description, /^Ireland visa decision India list: /, page.file);
      assert.match(description, /No count by nationality\./, page.file);
      assert.match(description, /Not an India count\./, page.file);
      assert.ok(description.includes(`${decisions} ${page.officeName} office decisions, ${date}.`), page.file);
    } else {
      assert.match(description, /No count by nationality\./, page.file);
      assert.ok(description.includes(`${page.country} uses the ${page.officeName} office:`), page.file);
      assert.ok(description.includes(`${decisions} decisions in the ${date} file`), page.file);
      assert.ok(description.includes(`Not ${article} ${page.country} count`), page.file);
    }

    assert.match(html, /<h2>What the data does and does not say<\/h2>/, page.file);
    assert.match(html, /The published files do not record nationality\./, page.file);
    if (page.office === 'dublin') {
      assert.ok(html.includes(`Applications from ${page.country} are decided at the Irish Embassy in Dublin, not in a local office.`), page.file);
      assert.ok(html.includes(`The newest stored Dublin list is dated ${date} and has ${decisions} decisions.`), page.file);
    } else {
      assert.ok(html.includes(`Applications from ${page.country} are handled by the ${page.officeName} office.`), page.file);
      assert.ok(html.includes(`The latest ${page.officeName} file is dated ${date} and has ${decisions} decisions.`), page.file);
    }
    assert.ok(html.includes(`That is the office's count, not ${article} ${page.country} count.`), page.file);
    assert.match(html, /Not an approval rate/, page.file);
  }
});
