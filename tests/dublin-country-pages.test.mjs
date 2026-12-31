import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { buildGrowthPages } from '../tools/build/growth-pages.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => readFile(path.join(ROOT, file), 'utf8');
const readJson = async (file) => JSON.parse(await read(file));
const longDate = (value) => new Intl.DateTimeFormat('en-IE', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
}).format(new Date(`${value}T00:00:00Z`));
const number = (value) => Number(value).toLocaleString('en-IE');
const FILES = ['pakistan-visa-decisions.html', 'bangladesh-visa-decisions.html'];

async function buildPages(assetsRootDir, outDir) {
  buildGrowthPages({ assetsRootDir, outDir, only: FILES });
}

test('Pakistan and Bangladesh pages name Dublin and show the stored Dublin file', async (t) => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'iv-dublin-country-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  await buildPages(ROOT, temp);

  const manifest = await readJson('data/data_manifest.json');
  const freshness = await readJson('data/freshness.json');
  const office = manifest.offices.find((entry) => entry.slug === 'dublin');
  const fresh = freshness.offices.find((entry) => entry.slug === 'dublin');
  assert.ok(office, 'data_manifest.json must contain Dublin');
  assert.ok(fresh, 'freshness.json must contain Dublin');
  const count = number(office.decisions);
  const approved = number(office.approved);
  const refused = number(office.refused);
  const date = longDate(office.report_date);

  for (const [country, file] of [['Pakistan', 'pakistan-visa-decisions.html'], ['Bangladesh', 'bangladesh-visa-decisions.html']]) {
    const html = await readFile(path.join(temp, file), 'utf8');
    const title = html.match(/<title>([^<]+)<\/title>/)?.[1] || '';
    const description = html.match(/<meta name="description" content="([^"]+)"/)?.[1] || '';
    const firstH2At = html.indexOf('<h2');
    const firstScreen = html.slice(html.indexOf('<main'), firstH2At);

    assert.ok(title.length > 0 && title.length <= 60, `${country}: title is ${title.length} characters`);
    assert.ok(description.length > 0 && description.length <= 155, `${country}: description is ${description.length} characters`);
    assert.ok(title.includes(count), `${country}: title lacks the Dublin count`);
    assert.match(title, /Dublin/, `${country}: title lacks Dublin`);
    assert.match(description, /Not an approval rate\./, `${country}: description lacks the limit`);

    assert.match(html, new RegExp(`<h1>${country} visa decisions</h1>`), `${country}: heading is missing`);
    assert.ok(html.includes('Dublin office'), `${country}: page does not name the Dublin office`);
    assert.ok(
      html.includes(`Applications from ${country} are decided at the Irish Embassy in Dublin, not in a local office.`),
      `${country}: first screen does not state Dublin decides the applications`,
    );
    assert.ok(firstScreen.includes('href="/dublin-visa-decisions"'), `${country}: first screen lacks the Dublin office link`);
    assert.ok(firstScreen.includes(`${count} decisions`), `${country}: first screen lacks the decision count`);
    assert.ok(firstScreen.includes(`<time datetime="${office.report_date}">${date}</time>`), `${country}: first screen lacks the report date`);
    for (const value of [count, approved, refused]) {
      assert.ok(firstScreen.includes(`<strong>${value}</strong>`), `${country}: status cards lack ${value}`);
    }
    assert.match(html, /class="office-top-freshness"[^>]*>The newest stored Dublin list is the source of these figures\./);
    const blocked = fresh.status === 'error' || fresh.operational_status === 'down';
    if (blocked) {
      assert.match(html, /Dublin source unavailable at the last check\./);
      assert.match(html, /The official site blocked automated checks with an HTTP 403 Cloudflare challenge\./);
      assert.ok(html.includes(`Latest stored list: ${date}.`), `${country}: blocked wording lacks the stored date`);
      assert.match(html, /Newer official data may exist\./);
      assert.doesNotMatch(html, /Updated today|Latest official list/i, `${country}: Dublin figures are presented as fresh`);
    } else {
      assert.ok(html.includes(`Latest official list: ${date}.`), `${country}: readable wording lacks the stored date`);
      assert.ok(html.includes(`Last checked: ${fresh.last_success_label}.`), `${country}: readable wording lacks the check time`);
      assert.doesNotMatch(html, /Updated today/, `${country}: allowToday is false on country pages`);
      assert.doesNotMatch(html, /source unavailable|blocked automated checks|Newer official data may exist/i, `${country}: readable source still shows blocked wording`);
    }

    assert.match(html, /Not an approval rate/, `${country}: page lacks the approval-rate limit`);
    assert.doesNotMatch(html, /\b\d+(?:\.\d+)?%/, `${country}: page invents a percentage`);
    assert.match(html, /What the data does and does not say/);
    assert.ok(
      html.includes(`The newest stored Dublin list is dated ${date} and has ${count} decisions.`),
      `${country}: body does not name the newest stored Dublin list`,
    );
    assert.ok(html.includes(`That is the office's count, not a ${country} count.`), `${country}: body lacks the country-count limit`);
  }
});

test('a future Dublin data drop moves Pakistan and Bangladesh figures without editing HTML', async (t) => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'iv-dublin-country-change-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  await mkdir(path.join(temp, 'data', 'reports'), { recursive: true });
  for (const file of ['data_manifest.json', 'freshness.json', 'visa_meta.json', 'office-figure-history.json']) {
    await copyFile(path.join(ROOT, 'data', file), path.join(temp, 'data', file));
  }
  await copyFile(path.join(ROOT, 'data', 'reports', 'index.json'), path.join(temp, 'data', 'reports', 'index.json'));

  const manifestFile = path.join(temp, 'data', 'data_manifest.json');
  const freshnessFile = path.join(temp, 'data', 'freshness.json');
  const manifest = JSON.parse(await readFile(manifestFile, 'utf8'));
  const freshness = JSON.parse(await readFile(freshnessFile, 'utf8'));
  const office = manifest.offices.find((entry) => entry.slug === 'dublin');
  const fresh = freshness.offices.find((entry) => entry.slug === 'dublin');
  for (const target of [office, fresh]) {
    target.decisions = 6123;
    target.approved = 4001;
    target.refused = 2122;
    target.report_date = '2027-01-05';
    target.published_at = '2027-01-05';
    target.official_data_through = '2027-01-05';
    target.latest_decision_date = '2027-01-05';
  }
  fresh.checked_at = '2027-01-07T08:30:00.000Z';
  fresh.last_success_at = '2027-01-07T08:30:00.000Z';
  fresh.checked_label = '7 January 2027, 08:30 UTC';
  fresh.last_success_label = '7 January 2027, 08:30 UTC';
  fresh.last_attempt_at = '2027-01-07T08:30:00.000Z';
  fresh.last_attempt_label = '7 January 2027, 08:30 UTC';
  fresh.last_read_at = '2027-01-07T08:30:00.000Z';
  fresh.last_read_label = '7 January 2027, 08:30 UTC';
  fresh.status = 'error';
  fresh.operational_status = 'down';
  fresh.operational_status_label = 'Source unavailable';
  fresh.note = 'HTTP 403 Cloudflare challenge for https://www.irishimmigration.ie/visa-decisions/';
  office.status = 'error';
  office.note = fresh.note;
  await writeFile(manifestFile, JSON.stringify(manifest));
  await writeFile(freshnessFile, JSON.stringify(freshness));

  const out = path.join(temp, 'out');
  await buildPages(temp, out);

  for (const file of FILES) {
    const html = await readFile(path.join(out, file), 'utf8');
    const title = html.match(/<title>([^<]+)<\/title>/)?.[1] || '';
    assert.ok(html.includes('6,123 decisions'), `${file}: changed decision count is missing`);
    assert.ok(html.includes('<strong>6,123</strong>'), `${file}: changed status card is missing`);
    assert.ok(html.includes('<strong>4,001</strong>'), `${file}: changed approved count is missing`);
    assert.ok(html.includes('<strong>2,122</strong>'), `${file}: changed refused count is missing`);
    assert.ok(html.includes('<time datetime="2027-01-05">5 January 2027</time>'), `${file}: changed report date is missing`);
    assert.ok(html.includes('Latest stored list: 5 January 2027.'), `${file}: changed blocked-source date is missing`);
    assert.ok(html.includes('Last successful check: 7 January 2027, 08:30 UTC.'), `${file}: changed check time is missing`);
    assert.match(title, /6,123/, `${file}: title did not move with the data`);
    assert.match(title, /5 Jan 2027/, `${file}: title date did not move with the data`);
    assert.doesNotMatch(html, /5,805|3,629|2,176|22 December 2026/, `${file}: old Dublin figures remain`);
  }
});
