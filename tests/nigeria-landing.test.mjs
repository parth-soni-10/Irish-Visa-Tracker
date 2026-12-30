import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { compactDate } from '../tools/build/office-seo.mjs';
import { buildGrowthPages } from '../tools/build/growth-pages.mjs';
import { officeWaitingStateHTML } from '../tools/build/freshness-ui.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASELINE_FILE = path.join(ROOT, 'data/search-console-baseline-2026-12-26.json');
const LONG_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];

function longDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!m) return String(iso || '');
  return `${Number(m[3])} ${LONG_MONTHS[Number(m[2]) - 1]} ${m[1]}`;
}

function number(n) {
  return Number(n).toLocaleString('en-IE');
}

async function readBuildFixture(mutator) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'nigeria-landing-'));
  await mkdir(path.join(dir, 'data', 'reports'), { recursive: true });
  for (const file of ['data_manifest.json', 'freshness.json', 'visa_meta.json', 'office-figure-history.json']) {
    await copyFile(path.join(ROOT, 'data', file), path.join(dir, 'data', file));
  }
  await copyFile(path.join(ROOT, 'data', 'reports', 'index.json'), path.join(dir, 'data', 'reports', 'index.json'));
  const manifest = JSON.parse(await readFile(path.join(dir, 'data', 'data_manifest.json'), 'utf8'));
  const office = manifest.offices.find((o) => o.slug === 'abuja');
  const freshness = JSON.parse(await readFile(path.join(dir, 'data', 'freshness.json'), 'utf8'));
  const fresh = freshness.offices.find((o) => o.slug === 'abuja');
  if (mutator) {
    mutator({ office, fresh });
    await writeFile(path.join(dir, 'data', 'data_manifest.json'), JSON.stringify(manifest));
    await writeFile(path.join(dir, 'data', 'freshness.json'), JSON.stringify(freshness));
  }
  const out = path.join(dir, 'out');
  await buildGrowthPages({ assetsRootDir: dir, outDir: out, only: ['nigeria-visa-decisions.html'] });
  const html = await readFile(path.join(out, 'nigeria-visa-decisions.html'), 'utf8');
  return { dir, manifest, office, fresh, html };
}

async function withFixture(mutator, fn) {
  const { dir, ...rest } = await readBuildFixture(mutator);
  try {
    return await fn(rest);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('Nigeria landing page uses the real Abuja query wording and counts above the intro', async () => {
  await withFixture(null, async ({ office, fresh, html }) => {
    const decisions = number(office.decisions);
    const date = longDate(office.report_date);
    const checked = compactDate(fresh.last_attempt_at || fresh.last_success_at || fresh.checked_at);
    const checkedLabel = fresh.last_attempt_label || fresh.last_success_label || fresh.checked_label || checked;
    const readLabel = fresh.last_success_label || fresh.checked_label || fresh.last_attempt_label || checkedLabel;
    const title = /<title>([^<]+)<\/title>/.exec(html)?.[1] || '';
    const description = /<meta name="description" content="([^"]*)"/.exec(html)?.[1] || '';
    assert.equal(title, `Ireland visa decisions Abuja: Nigeria, ${decisions} decisions, ${compactDate(office.report_date).replace(/ \d{4}$/, '')}`);
    assert.ok(title.length <= 60, `title is ${title.length} chars`);
    assert.ok(description.length <= 155, `description is ${description.length} chars`);
    assert.equal(
      description,
      `Visa decisions Ireland Abuja: ${decisions} Abuja office decisions for Nigeria, ${date}. Checked ${checked}. No count by nationality. Not an approval rate.`,
    );

    assert.match(html, /<h1>Nigeria visa decisions<\/h1>/);
    assert.match(html, /<p class="page-meta">Abuja office &bull; Published decisions only &bull; Not an approval rate &bull; Not legal advice<\/p>/);
    assert.match(html, /This page shows the latest official Abuja office file for Ireland visa decisions for Nigeria\./);
    assert.match(html, /Abuja covers Nigeria, Ghana,/);
    assert.match(html, /not a count for Nigeria alone\./);
    assert.match(html, /This is not an approval rate or a promise of an outcome\./);

    const answerAt = html.indexOf('class="answer-figure"');
    const gridAt = html.indexOf('<div class="status-grid">');
    const waitingAt = html.indexOf('<div data-country-waiting="abuja">');
    const introAt = html.indexOf('class="country-intro"');
    const firstH2At = html.indexOf('<h2');
    assert.ok(answerAt > -1 && gridAt > answerAt, 'status grid must follow the answer figure');
    assert.ok(waitingAt > gridAt && introAt > waitingAt, 'waiting slot and intro must follow the status grid');
    assert.ok(firstH2At > introAt, 'status grid and intro must appear above the first h2');
    assert.equal((html.match(/<div class="status-grid">/g) || []).length, 1, 'there must be one status grid');
    assert.ok(html.indexOf('Report date') < firstH2At);
    assert.ok(html.indexOf(date) < firstH2At);
    assert.ok(html.indexOf('Released rows') === -1);
    for (const value of [decisions, number(office.approved), number(office.refused)]) {
      assert.ok(html.slice(gridAt, introAt).includes(`<strong>${value}</strong>`), `status grid missing ${value}`);
    }

    assert.match(html, /class="small-note country-trust"/);
    const trustLine = `Source file: <a href="${office.source_file}" target="_blank" rel="noopener noreferrer">official Abuja decision report for ${date}</a>. ` +
      `Office file read ${readLabel}; last checked ${checkedLabel}. ` +
      'The counts are published rows in the Abuja office file. They are not a count for Nigeria alone and not an approval rate.';
    assert.ok(html.includes(trustLine), `missing Abuja source line: ${trustLine}`);
    assert.ok(html.indexOf('country-trust') < firstH2At, 'trust line must appear above the first h2');

    assert.equal(fresh.overdue, false);
    assert.match(html, /<div data-country-waiting="abuja"><\/div>/, 'current fresh data must leave the waiting slot empty');
    assert.doesNotMatch(html, /Waiting for an official update|source (?:down|unavailable)/i);
  });
});

test('Nigeria landing copy uses the pulled Search Console query rows', async () => {
  await withFixture(null, async ({ html }) => {
    assert.match(html, /<strong>abuja visa decisions<\/strong> had 102 impressions/);
    assert.match(html, /<strong>irish embassy abuja visa decision<\/strong> had 77 impressions/);
    assert.match(html, /<strong>ireland visa tracking weekly decisions nigeria<\/strong> had 106 impressions and 1 click/);
  });
});

test('Nigeria page shows the existing waiting-on-official-publication state when Abuja is overdue', async () => {
  await withFixture(({ office, fresh }) => {
    office.report_date = '2026-12-13';
    office.source_file = 'https://www.ireland.ie/5485/ApplicationDecisionReport_07.12to13.12.pdf';
    fresh.report_date = '2026-12-13';
    fresh.overdue = true;
    fresh.publication_status = 'overdue';
  }, async ({ html }) => {
    assert.match(html, /<div class="status-grid">/);
    assert.match(html, /<strong>13 December 2026<\/strong>/);
    assert.match(html, /Waiting for an official update/);
    assert.match(html, /has not been updated since 13 December 2026/);
    assert.match(html, /The last real date is 13 December 2026\./);
    assert.doesNotMatch(html, /source (?:down|unavailable)/i);
    assert.doesNotMatch(html, /16 December 2026|20 December 2026|21 December 2026|24 December 2026/);
    const gridAt = html.indexOf('<div class="status-grid">');
    const waitingAt = html.indexOf('<div data-country-waiting="abuja">');
    const introAt = html.indexOf('class="country-intro"');
    const firstH2At = html.indexOf('<h2');
    assert.ok(gridAt < waitingAt && waitingAt < introAt && introAt < firstH2At);
  });
});

test('Nigeria waiting state renders only the existing waiting-on-official-publication wording', () => {
  const waiting = officeWaitingStateHTML({
    name: 'Abuja',
    reportDate: '2026-12-13',
    overdue: true,
    sourceUrl: 'https://www.ireland.ie/en/nigeria/abuja/services/visas/weekly-decision-reports/',
  });
  assert.match(waiting, /Waiting for an official update/);
  assert.match(waiting, /has not been updated since 13 December 2026/);
  assert.match(waiting, /The last real date is 13 December 2026\./);
  assert.match(waiting, /href="https:\/\/www\.ireland\.ie\/en\/nigeria\/abuja\/services\/visas\/weekly-decision-reports\/"/);
  assert.doesNotMatch(waiting, /source (?:down|unavailable)|%|expected/i);
});

test('Nigeria Search Console baseline records the pulled rows and where the brief differed', async () => {
  const baseline = JSON.parse(await readFile(BASELINE_FILE, 'utf8')).supporting_studies.nigeria_2026_11_29_to_2026_12_26;
  assert.equal(baseline.window.start, '2026-11-29');
  assert.equal(baseline.window.end, '2026-12-26');
  assert.equal(baseline.country.impressions, 927);
  assert.equal(baseline.country.clicks, 16);
  assert.equal(baseline.page.impressions, 966);
  assert.equal(baseline.page.clicks, 5);
  assert.equal(baseline.query.global.impressions, 133);
  assert.equal(baseline.query.global.clicks, 1);
  assert.equal(baseline.page_queries.length, 31);
  assert.equal(baseline.home_queries[0].query, 'ireland visa tracking weekly decisions nigeria');
  assert.equal(baseline.home_queries[0].impressions, 27);
  assert.equal(baseline.brief_figures.country.views, 911);
  assert.equal(baseline.brief_figures.query.impressions, 131);
  assert.equal(baseline.abuja_data_check.manifest_report_date, '2026-12-25');
  assert.match(baseline.abuja_data_check.note, /7 to 13 December 2026/);
});
