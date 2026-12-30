#!/usr/bin/env node
/**
 * Turn Lighthouse CI results into one Markdown table.
 *
 * The page-speed workflow collects five runs into `.lighthouseci/<profile>/`:
 *
 *   phone    the six office pages, performance only, two samples (best shown)
 *   content  /check, /data-study and one daily page, two samples (median shown)
 *   home     the home page, performance only, three samples (median shown)
 *   quality  all seven pages, accessibility/best-practices/SEO only
 *   desktop  the home page, performance only
 *
 * The table shows the number each budget judges: the best of two for a static
 * office page, the median of three for the hydrated home page.
 *
 * Lighthouse CI writes one `lhr-*.json` per run; this reads them and prints the
 * numbers each budget checks. Splitting timing from quality is deliberate: the
 * quality categories inject axe-core into the page, which inflates blocking
 * time, so the two are measured apart. It is the summary the pull request
 * comment and the job summary both use, so a reader sees the numbers without
 * opening an artifact.
 *
 * Usage:
 *   node tools/qa/lighthouse-summary.mjs
 *   node tools/qa/lighthouse-summary.mjs --out comment.md
 *
 * A plain `npx lhci collect` on the PC writes to `.lighthouseci/` itself, so a
 * profile with no subfolder falls back to that directory and keeps only the
 * runs that carry its categories on its form factor.
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const ROOT = process.cwd();
const RESULTS = path.join(ROOT, '.lighthouseci');

const PAGES = new Map([
  ['/', 'Home'],
  ['/index.html', 'Home'],
  ['/new-delhi-visa-decisions.html', 'New Delhi'],
  ['/beijing-visa-decisions.html', 'Beijing'],
  ['/dublin-visa-decisions.html', 'Dublin'],
  ['/abu-dhabi-visa-decisions.html', 'Abu Dhabi'],
  ['/abuja-visa-decisions.html', 'Abuja'],
  ['/ankara-visa-decisions.html', 'Ankara'],
  ['/check.html', 'Check'],
  ['/data-study.html', 'Data study'],
  ['/decisions/2026-12-22.html', 'Daily 22 Dec'],
]);

const RANK = ['Home', 'New Delhi', 'Beijing', 'Dublin', 'Abu Dhabi', 'Abuja', 'Ankara', 'Check', 'Data study', 'Daily 22 Dec'];

const PROFILES = {
  // Office pages and the home page are one table but two steps: the office
  // pages run twice and the home page three times.
  office: { dirs: ['phone'], formFactor: 'mobile', categories: ['performance'], aggregation: 'best' },
  content: { dirs: ['content'], formFactor: 'mobile', categories: ['performance'], aggregation: 'median' },
  home: { dirs: ['home'], formFactor: 'mobile', categories: ['performance'], aggregation: 'median' },
  quality: { dirs: ['quality'], formFactor: 'mobile', categories: ['accessibility', 'best-practices', 'seo'], aggregation: 'median' },
  desktop: { dirs: ['desktop'], formFactor: 'desktop', categories: ['performance'], aggregation: 'median' },
};

function arg(name) {
  const index = process.argv.indexOf(name);
  return index === -1 ? null : process.argv[index + 1];
}

function readRunsFrom(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((file) => /^lhr-.*\.json$/.test(file))
    .map((file) => {
      try {
        return JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

function hasCategories(run, categories) {
  return categories.every((name) => run.categories && run.categories[name]);
}

function readRuns(profile) {
  const own = profile.dirs
    .flatMap((dir) => readRunsFrom(path.join(RESULTS, dir)))
    .filter((run) => hasCategories(run, profile.categories));
  if (own.length) return own;
  // A plain local `lhci collect` writes every profile to `.lighthouseci`
  // itself, so fall back to that directory and keep only the runs that carry
  // this profile's categories on its form factor.
  return readRunsFrom(RESULTS).filter((run) =>
    (run.configSettings && run.configSettings.formFactor) === profile.formFactor &&
    hasCategories(run, profile.categories));
}

function pageName(url) {
  try {
    const { pathname } = new URL(url);
    if (PAGES.has(pathname)) return PAGES.get(pathname);
    if (pathname === '/' || pathname === '') return 'Home';
    return pathname.replace(/\.html$/, '').replace(/^\//, '');
  } catch {
    return url;
  }
}

function score(run, category) {
  const value = run.categories && run.categories[category] ? run.categories[category].score : null;
  return typeof value === 'number' ? Math.round(value * 100) : null;
}

function audit(run, id) {
  const entry = run.audits && run.audits[id] ? run.audits[id] : null;
  return entry && typeof entry.numericValue === 'number' ? entry.numericValue : null;
}

function median(values) {
  const numbers = values.filter((value) => typeof value === 'number').sort((a, b) => a - b);
  if (!numbers.length) return null;
  const middle = Math.floor(numbers.length / 2);
  return numbers.length % 2 ? numbers[middle] : (numbers[middle - 1] + numbers[middle]) / 2;
}

function best(values) {
  const numbers = values.filter((value) => typeof value === 'number');
  return numbers.length ? Math.max(...numbers) : null;
}

function worst(values) {
  const numbers = values.filter((value) => typeof value === 'number');
  return numbers.length ? Math.min(...numbers) : null;
}

/** One row per page, aggregated the way its budget asserts it. */
function pageStats(runs, aggregation = 'median') {
  const grouped = new Map();
  for (const run of runs) {
    const name = pageName(run.finalDisplayedUrl || run.finalUrl || '');
    if (!grouped.has(name)) grouped.set(name, []);
    grouped.get(name).push(run);
  }
  // A score is better when higher; a timing is better when lower.
  const up = aggregation === 'best' ? best : median;
  const down = aggregation === 'best' ? worst : median;
  const stats = new Map();
  for (const [name, list] of grouped) {
    stats.set(name, {
      runs: list.length,
      performance: up(list.map((run) => score(run, 'performance'))),
      lcp: down(list.map((run) => audit(run, 'largest-contentful-paint'))),
      tbt: down(list.map((run) => audit(run, 'total-blocking-time'))),
      cls: down(list.map((run) => audit(run, 'cumulative-layout-shift'))),
      accessibility: up(list.map((run) => score(run, 'accessibility'))),
      bestPractices: up(list.map((run) => score(run, 'best-practices'))),
      seo: up(list.map((run) => score(run, 'seo'))),
    });
  }
  return stats;
}

function order(names) {
  return [...names].sort((a, b) => {
    const left = RANK.indexOf(a);
    const right = RANK.indexOf(b);
    return (left === -1 ? 99 : left) - (right === -1 ? 99 : right) || a.localeCompare(b);
  });
}

function missing(value) {
  return typeof value !== 'number' || Number.isNaN(value);
}

function seconds(value) {
  return missing(value) ? '—' : `${(value / 1000).toFixed(2)} s`;
}

function number(value) {
  return missing(value) ? '—' : String(Math.round(value));
}

function shift(value) {
  return missing(value) ? '—' : value.toFixed(3);
}

const office = pageStats(readRuns(PROFILES.office), PROFILES.office.aggregation);
const content = pageStats(readRuns(PROFILES.content), PROFILES.content.aggregation);
const home = pageStats(readRuns(PROFILES.home), PROFILES.home.aggregation);
const quality = pageStats(readRuns(PROFILES.quality), PROFILES.quality.aggregation);
const desktop = pageStats(readRuns(PROFILES.desktop), PROFILES.desktop.aggregation);
// The phone table is one list: home first, then the office pages.
const phone = new Map([...home, ...office]);

const sections = [];

if (phone.size) {
  sections.push(
    '**Phone (412×823, simulated 4G)**',
    '',
    '| Page | Performance | Accessibility | Best practices | SEO | LCP | TBT | CLS |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  );
  for (const name of order(phone.keys())) {
    const row = phone.get(name);
    const graded = quality.get(name) || {};
    sections.push(`| ${name} | ${number(row.performance)} | ${number(graded.accessibility)} | ` +
      `${number(graded.bestPractices)} | ${number(graded.seo)} | ${seconds(row.lcp)} | ` +
      `${seconds(row.tbt)} | ${shift(row.cls)} |`);
  }
  sections.push('');
}

if (content.size) {
  sections.push(
    '**Phone content pages (median of two runs)**',
    '',
    '| Page | Performance | LCP | TBT | CLS |',
    '| --- | ---: | ---: | ---: | ---: |',
  );
  for (const name of order(content.keys())) {
    const row = content.get(name);
    sections.push(`| ${name} | ${number(row.performance)} | ${seconds(row.lcp)} | ${seconds(row.tbt)} | ${shift(row.cls)} |`);
  }
  sections.push('');
}

if (desktop.size) {
  sections.push(
    '**Desktop (1350×940, no throttling)**',
    '',
    '| Page | Performance | LCP | TBT | CLS |',
    '| --- | ---: | ---: | ---: | ---: |',
  );
  for (const name of order(desktop.keys())) {
    const row = desktop.get(name);
    sections.push(`| ${name} | ${number(row.performance)} | ${seconds(row.lcp)} | ${seconds(row.tbt)} | ${shift(row.cls)} |`);
  }
  sections.push('');
}

if (!sections.length) {
  console.error('No Lighthouse results found under .lighthouseci/. Run the collect step first.');
  process.exit(1);
}

const markdown = [
  '## Page speed',
  '',
  'Lighthouse CI ran against the built tree (`.pages-dist`), the same files this deploy uploads.',
  'Scores are out of 100. Budgets: performance needs 85 or more, accessibility, best practices and SEO',
  'need 90 or more, largest contentful paint must stay under 4.0 s, total blocking time under 600 ms,',
  'and layout shift under 0.1. Timings come from a performance-only run, so the quality audits do not',
  'count as page work. The home page is the median of three runs.',
  '',
  ...sections,
].join('\n').trimEnd() + '\n';

const out = arg('--out');
if (out) {
  fs.writeFileSync(path.resolve(ROOT, out), markdown);
  console.log(`Wrote ${out}.`);
} else {
  console.log(markdown);
}
