import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { buildGrowthPages } from '../tools/growth-pages.mjs';
import { buildIndexNowUrls, eligibleDecisionDates, filterIndexNowUrls } from '../tools/indexnow.mjs';
import { pageFamily, refreshCoverage, renderCoverageDashboard, summariseSearchIntent } from '../tools/coverage-dashboard.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('writeSource emits retired bodies only under content/merged', async (t) => {
  const temp = await mkdtemp(path.join(tmpdir(), 'iv-growth-source-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  await mkdir(path.join(temp, 'data', 'reports'), { recursive: true });
  for (const file of ['data_manifest.json', 'freshness.json', 'visa_meta.json']) {
    await copyFile(path.join(ROOT, 'data', file), path.join(temp, 'data', file));
  }
  await copyFile(path.join(ROOT, 'data', 'reports', 'index.json'), path.join(temp, 'data', 'reports', 'index.json'));

  const retired = ['after-approval.html', 'after-refusal.html',
    'new-delhi-or-dublin.html', 'vfs-reference-vs-application-number.html'];
  buildGrowthPages({ assetsRootDir: temp, writeSource: true, only: retired });
  for (const file of retired) {
    assert.equal(existsSync(path.join(temp, file)), false, `${file} was written to the source root`);
    assert.equal(existsSync(path.join(temp, 'content', 'merged', file)), true, `${file} was not written as a fragment`);
  }
});

test('a duplicate report-index snapshot cannot create a date archive page', async (t) => {
  const temp = await mkdtemp(path.join(tmpdir(), 'iv-growth-duplicates-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  await mkdir(path.join(temp, 'data', 'reports'), { recursive: true });
  for (const file of ['data_manifest.json', 'freshness.json', 'visa_meta.json']) {
    await copyFile(path.join(ROOT, 'data', file), path.join(temp, 'data', file));
  }
  const indexFile = path.join(temp, 'data', 'reports', 'index.json');
  const index = JSON.parse(await readFile(path.join(ROOT, 'data', 'reports', 'index.json'), 'utf8'));
  const dublin = index.offices.dublin.find((entry) => entry.report_date === '2026-11-30');
  index.offices.dublin.push({ ...dublin, report_date: '2026-10-27' });
  await writeFile(indexFile, JSON.stringify(index));

  buildGrowthPages({ assetsRootDir: temp, outDir: path.join(temp, 'dist') });
  assert.equal(
    existsSync(path.join(temp, 'dist', 'decisions', '2026-10-27.html')),
    false,
    'a repeated snapshot was emitted as a date archive page',
  );
});

test("the growth hub has a plain link path and a quality-gated date archive (+2 more)", async (t) => {
  await (async (t) => {
  const dist = await mkdtemp(path.join(tmpdir(), 'iv-growth-'));
  t.after(() => rm(dist, { recursive: true, force: true }));
  const result = buildGrowthPages({ assetsRootDir: ROOT, outDir: dist });
  assert.equal(result.pages.length, 8);
  assert.ok(result.datePages >= 1);
  // The retired routes are merge sources only; the build must not recreate a
  // standalone HTML file for any of them.
  for (const file of ['all-pages.html', 'after-approval.html', 'after-refusal.html',
    'new-delhi-or-dublin.html', 'vfs-reference-vs-application-number.html']) {
    assert.equal(existsSync(path.join(dist, file)), false, `${file} was rebuilt as a page`);
  }
  assert.ok(result.fragments['after-approval.html']);
  assert.ok(result.fragments['after-refusal.html']);

  const decision = await readFile(path.join(dist, 'decisions', '2026-11-23.html'), 'utf8');
  assert.match(decision, /Irish visa decisions published on 23 November 2026/);
  assert.match(decision, /Official report/);
  assert.match(decision, /approved share/i);
  assert.match(decision, /not a refusal|not a statement about any application/i);
  assert.match(decision, /<th scope="col">Source<\/th>/);
  assert.match(decision, /Report a correction for this date/);
  assert.match(decision, /contact\?report_date=2026-11-23#report-error/);
  assert.doesNotMatch(decision, /<meta name="robots" content="noindex"/);
  assert.doesNotMatch(decision, /href="\/all-pages"/);

  const index = await readFile(path.join(dist, 'decisions.html'), 'utf8');
  assert.match(index, /Weekdays only/);
  assert.match(index, /2026-11-23/);
  assert.doesNotMatch(index, /2026-11-22/);
  assert.doesNotMatch(index, /href="\/all-pages"/);
  assert.match(index, /href="\/">All pages<\/a>/);

  const datesArchive = await readFile(path.join(dist, 'irish-visa-decision-dates-2026.html'), 'utf8');
  assert.match(datesArchive, /Irish visa decision dates 2026/);
  assert.match(datesArchive, /Month by month/);
  assert.match(datesArchive, /November 2026/);
  // Dates stay on the page even without the leaf links, and snapshot checks
  // are not called dated reports.
  assert.match(datesArchive, /Report dates/);
  assert.match(datesArchive, /dated \+ \d+ snapshot checks/);
  assert.match(datesArchive, /dated reports plus snapshot checks/);
  // A month-level overview, not another copy of the report or date archives.
  assert.match(datesArchive, /href="\/reports\/new-delhi"/);
  assert.match(datesArchive, /href="\/decisions"/);
  assert.doesNotMatch(datesArchive, /\/reports\/new-delhi\/2026-/);
  assert.doesNotMatch(datesArchive, /\/decisions\/2026-/);
})(t);
  await (async (t) => {
  const dist = await mkdtemp(path.join(tmpdir(), 'iv-growth-trust-'));
  t.after(() => rm(dist, { recursive: true, force: true }));
  const { fragments } = buildGrowthPages({ assetsRootDir: ROOT, outDir: dist });
  const guide = await readFile(path.join(dist, 'how-to-read-irish-visa-decision-list.html'), 'utf8');
  assert.match(guide, /By <a href="\/about">Parth Soni<\/a>/);
  assert.match(guide, /Last reviewed: <time datetime="2026-11-28">28 November 2026<\/time>/);
  assert.match(guide, /Report date is not always decision date/);
  assert.match(guide, /Illustrative example, not an official report/);
  assert.match(guide, /href="\/approved-or-refused"/);
  assert.match(guide, /"@type": "FAQPage"/);

  const transfer = fragments['new-delhi-or-dublin.html'];
  assert.match(transfer, /EU Free Movement family applications/);
  assert.match(transfer, /Latest file/);
  assert.match(transfer, /href="https:\/\/www\.irishimmigration\.ie\/visa-decisions\/"/);

  const method = await readFile(path.join(dist, 'methodology.html'), 'utf8');
  assert.match(method, /Methodology and revision log/);
  assert.match(method, /2026-11-28/);
  assert.match(method, /Latest source file/);
  assert.match(method, /href="\/corrections"/);
  assert.match(method, /isPartOf/);
})(t);
  await (async (t) => {
  const dist = await mkdtemp(path.join(tmpdir(), 'iv-growth-copy-'));
  t.after(() => rm(dist, { recursive: true, force: true }));
  const { fragments } = buildGrowthPages({ assetsRootDir: ROOT, outDir: dist });
  const refusal = fragments['after-refusal.html'];
  assert.match(refusal, /1 June 2026/);
  assert.match(refusal, /EU Free Movement Directive/);
  assert.match(refusal, /not legal advice/i);
  assert.match(refusal, /appeal-a-negative-decision/);
  const approval = fragments['after-approval.html'];
  assert.match(approval, /not the same as a residence permission/i);
  assert.match(approval, /passport/i);
  const bulk = await readFile(path.join(dist, 'bulk-tools.html'), 'utf8');
  assert.match(bulk, /Nothing uploaded/);
  assert.match(bulk, /Up to 100/);
  assert.match(bulk, /scripts\/bulk\.js/);
  const finder = await readFile(path.join(dist, 'find-my-office.html'), 'utf8');
  assert.match(finder, /not a prediction/i);
  assert.match(finder, /scripts\/find-office\.js/);
})(t);
});

test("IndexNow covers report permalinks, date pages and growth pages without duplicates (+2 more)", async () => {
  await (async () => {
  const urls = buildIndexNowUrls(ROOT);
  assert.equal(new Set(urls).size, urls.length);
  assert.ok(urls.some((url) => /\/reports\/new-delhi\/2026-11-23$/.test(url)));
  assert.ok(urls.some((url) => /\/decisions\/2026-11-23$/.test(url)));
  assert.ok(urls.includes('https://irishvisaupdatetracker.pages.dev/refusal-reasons'));
  assert.ok(urls.includes('https://irishvisaupdatetracker.pages.dev/seasonal'));
  // /data-study now serves a 200 page instead of redirecting, so it is submitted again.
  assert.ok(urls.includes('https://irishvisaupdatetracker.pages.dev/data-study'));
  for (const retired of ['/all-pages', '/press', '/after-approval', '/after-refusal']) {
    assert.ok(!urls.some((url) => url.endsWith(retired)), `IndexNow must not include retired ${retired}`);
  }
  assert.ok(urls.includes('https://irishvisaupdatetracker.pages.dev/bulk-tools'));
  assert.ok(urls.includes('https://irishvisaupdatetracker.pages.dev/irish-visa-decisions-today'));
  assert.ok(urls.includes('https://irishvisaupdatetracker.pages.dev/vfs-tracking'));
  assert.ok(urls.includes('https://irishvisaupdatetracker.pages.dev/help'));
  for (const slug of ['new-delhi', 'beijing', 'abu-dhabi', 'abuja', 'ankara', 'dublin']) {
    assert.ok(urls.includes(`https://irishvisaupdatetracker.pages.dev/${slug}-visa-decisions`), `IndexNow includes ${slug}`);
  }
  assert.ok(urls.every((url) => url.startsWith('https://irishvisaupdatetracker.pages.dev/')));
  assert.ok(eligibleDecisionDates(ROOT).every((date) => new Date(`${date}T00:00:00Z`).getUTCDay() !== 0 && new Date(`${date}T00:00:00Z`).getUTCDay() !== 6));
})();
  await (async () => {
  const urls = buildIndexNowUrls(ROOT);
  const filtered = filterIndexNowUrls(urls, [
    '/irish-visa-decisions-today',
    '/help.html',
    'https://irishvisaupdatetracker.pages.dev/daily-summaries',
    '/not-a-public-page',
  ]);
  assert.deepEqual(filtered.sort(), [
    'https://irishvisaupdatetracker.pages.dev/daily-summaries',
    'https://irishvisaupdatetracker.pages.dev/help',
    'https://irishvisaupdatetracker.pages.dev/irish-visa-decisions-today',
  ]);
})();
  await (async () => {
  const seed = JSON.parse(await readFile(path.join(ROOT, 'data', 'search-coverage.json'), 'utf8'));
  const html = renderCoverageDashboard(seed);
  assert.match(html, /<meta name="robots" content="noindex, follow">/);
  assert.match(html, /Search coverage dashboard/);
  assert.match(html, /URL is unknown to Google/);
  assert.match(html, /Pending/);
  assert.match(html, /Bing and IndexNow/);
  assert.match(html, /Cloudflare Web Analytics/);
  assert.match(html, /Mobile LCP \(p75 \/ p95\)/);
  assert.match(html, /Core Web Vitals \(p75 \/ p95 \/ p99, human traffic\)/);
  assert.match(html, /Field gate \(p75 \+ p95\)/);
  assert.match(html, /Indexing scorecard by engine/);
  assert.match(html, /By page family/);
  assert.match(html, /Leading indicators/);
  assert.match(html, /Manual indexing queue/);
  assert.match(html, /Office-query pairs/);
  assert.match(html, /Bing indexed/);
  assert.match(html, /Office-intent queries landing on the homepage/);
  assert.match(html, /132/);
  assert.match(html, /Request indexing/);
  assert.match(html, /not part of the deployed site/);
})();
});

test("leading indicators classify office pages and keep branding narrow (+1 more)", async () => {
  await (async () => {
  assert.equal(pageFamily('https://irishvisaupdatetracker.pages.dev/'), 'homepage');
  assert.equal(pageFamily('/new-delhi-visa-decisions'), 'office');
  assert.equal(pageFamily('/reports/new-delhi/2026-11-26'), 'report');
  assert.equal(pageFamily('/data-study'), 'other');

  const intent = summariseSearchIntent({
    queryPages: [
      { query: 'delhi ireland embassy visa decisions', page: 'https://tracker.test/new-delhi-visa-decisions', clicks: 2, impressions: 10 },
      { query: 'irish visa decisions', page: 'https://tracker.test/', clicks: 1, impressions: 20 },
    ],
    queries: [
      { query: 'ireland visa tracking', clicks: 11, impressions: 18 },
      { query: 'ireland visa tracking weekly decisions', clicks: 2, impressions: 61 },
    ],
  }, {
    engines: [{ engine: 'Bing', indexed: 32 }],
    families: [{ family: 'Office hub', submitted: 6, google: { indexed: 0 } }],
  });
  assert.equal(intent.captured, 2);
  assert.equal(intent.homepagePairs, 1);
  assert.equal(intent.officePairs, 1);
  assert.equal(intent.officeClicks, 2);
  assert.equal(intent.brandedClicks, 11);
  assert.equal(intent.nonBrandedClicks, 2);
  assert.equal(intent.bingIndexed, 32);
})();
  await (async () => {
  const seed = JSON.parse(await readFile(path.join(ROOT, 'data', 'search-coverage.json'), 'utf8'));
  // No env, and no .dev.vars/.env lookup, so every source is unreachable and
  // nothing is measured against a live API.
  const refreshed = await refreshCoverage({ root: ROOT, env: {}, envFiles: false });
  assert.equal(refreshed.source, 'seed');
  assert.equal(refreshed.generated_at, seed.generated_at, 'a run that measured nothing must not look fresh');
  assert.deepEqual(refreshed.gsc, seed.gsc);
  assert.deepEqual(refreshed.bing, seed.bing);
  assert.deepEqual(refreshed.cloudflare, seed.cloudflare);
  const warnings = refreshed.errors.join('\n');
  assert.match(warnings, /Search Console credentials were not provided/);
  assert.match(warnings, /Bing Webmaster credentials were not provided/);
  assert.match(warnings, /CLOUDFLARE_API_TOKEN is not set/);
})();
});
