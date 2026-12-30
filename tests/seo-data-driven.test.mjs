import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { OFFICE_SLUGS } from '../shared/offices.js';
import { HOMEPAGE_SEO_FALLBACK, homepageSeo } from '../tools/build/deploy-inject-base.mjs';
import { compactDate, fullDate, officeDescription, officeTitle } from '../tools/build/office-seo.mjs';
import {
  COUNTRY_PAGES,
  approvalListSeo,
  countrySeo,
  dateArchiveSeo,
  decisionsIndexSeo,
} from '../tools/build/growth-pages.mjs';
import { studySeo } from '../tools/build/insight-pages-core.mjs';
import { monthlySeo } from '../tools/build/monthly-pages.mjs';
import { buildWhenPages, descriptionFor, loadWhenData } from '../tools/build/when-pages.mjs';
import { officeThroughput } from '../tools/build/when-data.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const readJson = (file) => JSON.parse(read(file));

function assertSnippet({ title, description }, label) {
  assert.ok(title.length > 0 && title.length <= 60, `${label}: title is ${title.length} characters: ${title}`);
  assert.ok(description.length > 0 && description.length <= 155, `${label}: description is ${description.length} characters: ${description}`);
}

test('the raw index.html head has no hardcoded count or date fallback', () => {
  const html = read('index.html');
  const title = html.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || '';
  const meta = (attr) => html.match(new RegExp(`<meta ${attr} content="([^"]*)"`, 'i'))?.[1] || '';
  const fields = [
    title,
    meta('name="description"'),
    meta('property="og:title"'),
    meta('property="og:description"'),
    meta('name="twitter:title"'),
    meta('name="twitter:description"'),
  ];
  assert.equal(title, HOMEPAGE_SEO_FALLBACK.title);
  assert.equal(meta('name="description"'), HOMEPAGE_SEO_FALLBACK.description);
  for (const value of fields) {
    assert.ok(value.length > 0);
    assert.ok(value.length <= 155, `raw head text is too long: ${value}`);
    assert.doesNotMatch(value, /\b\d[\d,]*\b/, `raw head text carries a hardcoded number: ${value}`);
    assert.doesNotMatch(value, /\b\d{1,2} (January|February|March|April|May|June|July|August|September|October|November|December) \d{4}\b/i, `raw head text carries a hardcoded date: ${value}`);
    assert.doesNotMatch(value, /47,925|23 December 2026|27 Dec 2026/, `raw head text carries a stale value: ${value}`);
  }
});

test('the homepage snippet follows changed New Delhi data and falls back honestly when missing', () => {
  const changed = homepageSeo(
    { report_date: '2027-02-05', decisions: 1234567, approved: 1000000, refused: 234567 },
    '2027-02-07',
  );
  assertSnippet(changed, 'homepage changed fixture');
  assert.match(changed.title, /^Ireland visa decisions: 1,234,567 New Delhi,/);
  assert.match(changed.description, /^Ireland visa decisions by office: 1,234,567 New Delhi on 5 February 2027/);
  assert.match(changed.description, /Checked 7 Feb 2027/);
  assert.match(changed.description, /Not an approval rate\./);
  assert.doesNotMatch(`${changed.title} ${changed.description}`, /47,925|39,982|7,943|23 December 2026|27 Dec 2026/);

  const missing = homepageSeo({}, '');
  assertSnippet(missing, 'homepage missing fixture');
  assert.equal(missing.title, HOMEPAGE_SEO_FALLBACK.title);
  assert.equal(missing.description, HOMEPAGE_SEO_FALLBACK.description);
  assert.doesNotMatch(`${missing.title} ${missing.description}`, /\b\d[\d,]*\b|\b\d{4}-\d{2}-\d{2}\b/);
  assert.match(missing.description, /Not an approval rate\./);
});

test('office titles and descriptions follow changed data, fit SERP limits and keep the limit wording', () => {
  for (const slug of OFFICE_SLUGS) {
    const checkedAt = '2027-02-07T09:00:00Z';
    const title = officeTitle(slug, '2027-02-05', 1234567, 900000);
    const description = officeDescription(slug, '2027-02-05', 1234567, 900000, 334567, checkedAt);
    assertSnippet({ title, description }, `office ${slug} changed fixture`);
    assert.match(description, /Not an approval rate\./);
    assert.doesNotMatch(`${title} ${description}`, /47,925|39,982|7,943|23 December 2026/);
    if (slug === 'ankara') {
      assert.match(title, /^Ankara visa decisions Ireland: 1,234,567 decisions/);
      assert.match(description, /^Ankara visa decisions Ireland: 1,234,567 decisions in the 5 February 2027 weekly file\./);
      assert.match(description, /Checked 7 Feb 2027\./);
      assert.doesNotMatch(description, /decided by/i);
    } else if (slug === 'new-delhi') {
      assert.match(title, /^Ireland visa decision New Delhi: 1,234,567 decisions/);
      assert.match(description, /^Ireland visa decision New Delhi: 1,234,567 decisions, .*5 February 2027\. Ireland visa decisions Delhi\./);
    } else {
      assert.match(title, /^Ireland visa decisions /);
      assert.match(description, /1,234,567|5 February 2027|official file/);
    }
    const missing = {
      title: officeTitle(slug, '', 0, 0),
      description: officeDescription(slug, '', 0, 0, 0, ''),
    };
    assertSnippet(missing, `office ${slug} missing fixture`);
    assert.match(missing.description, /Not an approval rate\./);
    assert.doesNotMatch(`${missing.title} ${missing.description}`, /\b\d[\d,]*\b|\b\d{1,2} [A-Z][a-z]+ \d{4}\b/);
    if (slug === 'ankara') {
      assert.equal(missing.title, 'Ankara visa decisions Ireland');
      assert.match(missing.description, /^Ankara visa decisions Ireland:/);
      assert.match(missing.description, /weekly decisions from the Ankara office/);
      assert.match(missing.description, /No count by nationality\./);
    }
  }
});

test('the Ankara office page uses plain searched wording with real data and checked date', () => {
  const manifest = readJson('data/data_manifest.json');
  const freshness = readJson('data/freshness.json');
  const office = manifest.offices.find((entry) => entry.slug === 'ankara');
  const fresh = freshness.offices.find((entry) => entry.slug === 'ankara');
  assert.ok(office && fresh, 'Ankara data must exist');
  const checkedAt = fresh.last_success_at || fresh.checked_at;
  const title = officeTitle('ankara', office.report_date, office.decisions, office.refused);
  const description = officeDescription('ankara', office.report_date, office.decisions, office.approved, office.refused, checkedAt);
  const count = Number(office.decisions).toLocaleString('en-IE');
  assertSnippet({ title, description }, 'Ankara current data');
  assert.ok(title.startsWith('Ankara visa decisions Ireland: '), 'Ankara title lacks the searched Ankara wording');
  assert.ok(title.includes(`${count} decisions`), 'Ankara title lacks the real count');
  assert.ok(title.includes(compactDate(office.report_date)), 'Ankara title lacks the newest report date');
  assert.ok(
    description.startsWith(`Ankara visa decisions Ireland: ${count} decisions in the ${fullDate(office.report_date)} weekly file`),
    'Ankara description lacks the searched wording, real count and date',
  );
  assert.ok(description.includes(`Checked ${compactDate(checkedAt)}.`), 'Ankara description lacks the checked date');
  assert.match(description, /Not an approval rate\./);
  assert.doesNotMatch(description, /decided by/i);
});

test('country pages follow changed office data, keep office wording and stay inside limits', () => {
  const current = readJson('data/data_manifest.json').offices;
  for (const config of COUNTRY_PAGES) {
    const old = current.find((office) => office.slug === config.office) || {};
    const seo = countrySeo(
      config,
      { ...old, decisions: 1234567, report_date: '2027-02-05' },
      { checkedAt: '2027-02-07T09:00:00Z' },
    );
    assertSnippet(seo, `country ${config.country} changed fixture`);
    assert.match(seo.title, new RegExp(config.country));
    if (config.route === '/india-visa-decisions') {
      assert.match(seo.title, /^Ireland visa decisions India:/);
      assert.match(seo.description, /^Ireland visa decision India list: /);
    } else if (config.weekly) {
      assert.match(seo.title, /^Ireland visa decisions Abuja:/);
    } else {
      assert.match(seo.title, /Irish visa decisions/);
    }
    assert.match(seo.description, /1,234,567/);
    assert.match(seo.description, /Not an approval rate\./);
    assert.match(seo.description, /office/i);
    assert.doesNotMatch(`${seo.title} ${seo.description}`, /47,925|23 December 2026/);
    if (config.weekly) {
      assert.match(seo.title, /^Ireland visa decisions Abuja:/);
      assert.match(seo.description, /^Visa decisions Ireland Abuja:/);
      assert.match(seo.description, /Abuja office/);
      assert.match(seo.description, /No count by nationality\./);
      assert.match(seo.description, /Nigeria/);
      assert.match(seo.description, /Checked 7 Feb 2027\./);
    } else {
      assert.match(seo.description, /No count by nationality\./);
    }
    const missing = countrySeo(config, {});
    assertSnippet(missing, `country ${config.country} missing fixture`);
    assert.match(missing.description, /Not an approval rate\./);
    assert.match(missing.description, /No count by nationality\./);
    if (config.weekly) {
      assert.match(missing.title, /^Ireland visa decisions Abuja:/);
      assert.match(missing.description, /^Visa decisions Ireland Abuja:/);
      assert.match(missing.description, /Abuja office/);
      assert.match(missing.description, /No count by nationality\./);
    }
    assert.doesNotMatch(`${missing.title} ${missing.description}`, /\b\d[\d,]*\b|\b\d{1,2} [A-Z][a-z]+ \d{4}\b/);
  }
});

test('approval list, decisions index and dated archive snippets follow changed data', () => {
  const approval = approvalListSeo({ decisions: 1234567, report_date: '2027-02-05' });
  assertSnippet(approval, 'approval list changed fixture');
  assert.match(approval.title, /^Ireland visa approval list: 1,234,567 New Delhi/);
  assert.match(approval.description, /1,234,567/);
  assert.match(approval.description, /not an approval rate/i);
  assert.doesNotMatch(`${approval.title} ${approval.description}`, /47,925|23 Dec 2026/);

  const missingApproval = approvalListSeo({});
  assertSnippet(missingApproval, 'approval list missing fixture');
  assert.doesNotMatch(`${missingApproval.title} ${missingApproval.description}`, /\b\d[\d,]*\b|\b\d{1,2} [A-Z][a-z]+ \d{4}\b/);

  const decisions = decisionsIndexSeo({ freshness: { as_of: '2027-02-05' } }, [{ date: '2027-02-05' }]);
  assertSnippet(decisions, 'decisions index changed fixture');
  assert.match(decisions.title, /5 Feb 2027/);
  assert.match(decisions.description, /5 February 2027/);
  assert.match(decisions.description, /Not an approval rate\./);
  assert.doesNotMatch(`${decisions.title} ${decisions.description}`, /27 Dec 2026|27 December 2026/);

  const missingDecisions = decisionsIndexSeo({}, []);
  assertSnippet(missingDecisions, 'decisions index missing fixture');
  assert.doesNotMatch(`${missingDecisions.title} ${missingDecisions.description}`, /\b\d[\d,]*\b|\b\d{1,2} [A-Z][a-z]+ \d{4}\b/);

  const archive = dateArchiveSeo({ date: '2027-02-05', total: 1234567, approved: 900000, refused: 334567 });
  assertSnippet(archive, 'dated archive changed fixture');
  assert.match(archive.title, /5 February 2027/);
  assert.match(archive.description, /1,234,567/);
  assert.doesNotMatch(`${archive.title} ${archive.description}`, /26 December 2026|27 Dec 2026/);
});

test('data study and monthly report snippets follow changed data and fit limits', () => {
  const study = studySeo({
    series: { decisions: 1234567 },
    latestDate: '2027-02-05',
    earliestDate: '2027-01-20',
  });
  assertSnippet(study, 'data study changed fixture');
  assert.match(study.title, /1,234,567 decisions/);
  assert.match(study.description, /1,234,567/);
  assert.match(study.description, /Not a prediction\./);
  assert.doesNotMatch(`${study.title} ${study.description}`, /69,286|26 Dec 2026/);

  const missingStudy = studySeo({ series: {}, latestDate: '', earliestDate: '' });
  assertSnippet(missingStudy, 'data study missing fixture');
  assert.doesNotMatch(`${missingStudy.title} ${missingStudy.description}`, /\b\d[\d,]*\b|\b\d{1,2} [A-Z][a-z]+ \d{4}\b/);

  const monthly = monthlySeo({
    month: '2027-02',
    label: 'February 2027',
    totals: { total: 1234567, approved: 900000, refused: 334567 },
  });
  assertSnippet(monthly, 'monthly report changed fixture');
  assert.match(monthly.title, /February 2027/);
  assert.match(monthly.description, /1,234,567/);
  assert.doesNotMatch(`${monthly.title} ${monthly.description}`, /1,801|December 2026/);

  const missingMonthly = monthlySeo({});
  assertSnippet(missingMonthly, 'monthly report missing fixture');
  assert.doesNotMatch(`${missingMonthly.title} ${missingMonthly.description}`, /\b\d[\d,]*\b|\b\d{1,2} [A-Z][a-z]+ \d{4}\b/);
});

test('when-will pages rebuild their titles and descriptions from a changed data fixture', (t) => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'when-seo-fixture-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const assets = path.join(temp, 'assets');
  const out = path.join(temp, 'out');
  fs.mkdirSync(path.join(assets, 'data', 'reports'), { recursive: true });
  fs.mkdirSync(out, { recursive: true });

  const figures = readJson('data/processing-times.json');
  figures.checked = '2027-02-10';
  figures.offices['new-delhi'].source_updated = '2027-02-05';
  const reports = readJson('data/reports/index.json');
  reports.offices['new-delhi'] = [
    { report_date: '2027-02-05', decisions: 100000, approved: 80000, refused: 20000, source_file: '' },
    { report_date: '2026-12-23', decisions: 47925, approved: 39982, refused: 7943, source_file: '' },
  ];
  fs.writeFileSync(path.join(assets, 'data', 'processing-times.json'), JSON.stringify(figures));
  fs.writeFileSync(path.join(assets, 'data', 'reports', 'index.json'), JSON.stringify(reports));

  const result = buildWhenPages({ assetsRootDir: assets, outDir: out });
  assert.equal(result.pages, 6);
  const html = fs.readFileSync(path.join(out, 'when-will-i-hear-new-delhi.html'), 'utf8');
  const title = html.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || '';
  const description = html.match(/<meta name="description" content="([^"]*)"/i)?.[1] || '';
  assertSnippet({ title, description }, 'when new-delhi changed fixture');
  assert.match(description, /52,075/);
  assert.match(description, /5 February 2027/);
  assert.doesNotMatch(description, /3,828|17 September 2026/);

  // Pure builder also reacts to the same fixture and keeps the official page date.
  const data = loadWhenData(assets);
  const throughput = officeThroughput('new-delhi', data.reports['new-delhi']);
  const pure = descriptionFor('new-delhi', throughput, data);
  assert.equal(pure, description);
  assert.ok(pure.length <= 155);

  // Missing processing-time data falls back to neutral wording with no numbers.
  const emptyAssets = path.join(temp, 'empty-assets');
  fs.mkdirSync(emptyAssets, { recursive: true });
  const fallbackOut = path.join(temp, 'fallback-out');
  fs.mkdirSync(fallbackOut, { recursive: true });
  fs.copyFileSync(path.join(out, 'when-will-i-hear-abuja.html'), path.join(fallbackOut, 'when-will-i-hear-abuja.html'));
  buildWhenPages({ assetsRootDir: emptyAssets, outDir: fallbackOut });
  const fallbackHtml = fs.readFileSync(path.join(fallbackOut, 'when-will-i-hear-abuja.html'), 'utf8');
  const fallbackTitle = fallbackHtml.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || '';
  const fallbackDescription = fallbackHtml.match(/<meta name="description" content="([^"]*)"/i)?.[1] || '';
  assertSnippet({ title: fallbackTitle, description: fallbackDescription }, 'when missing fixture');
  assert.doesNotMatch(`${fallbackTitle} ${fallbackDescription}`, /\b\d[\d,]*\b|\b\d{1,2} [A-Z][a-z]+ \d{4}\b/);
  assert.match(fallbackTitle, /when will I hear/);
});
