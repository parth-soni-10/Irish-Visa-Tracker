#!/usr/bin/env node
/**
 * Turn Lighthouse CI results into one Markdown table.
 *
 * The page-speed workflow collects three runs into `.lighthouseci/<profile>/`:
 *
 *   phone    seven pages, performance only, one sample each (the timings)
 *   quality  the same seven pages, accessibility/best-practices/SEO only
 *   desktop  the home page, performance only
 *
 * Lighthouse CI writes one `lhr-*.json` per run; this reads them and prints the
 * numbers each budget checks. Splitting timing from quality is deliberate: the
 * quality categories inject axe-core into the page, which inflates blocking
 * time, so the two are measured apart. It is the summary the pull request
 * comment and the job summary both use, so a reader sees the numbers without
 * opening an artifact.
 *
 * Usage:
 *   node tools/lighthouse-summary.mjs
 *   node tools/lighthouse-summary.mjs --out comment.md
 *
 * A plain `npx lhci collect` on the PC writes to `.lighthouseci/` itself, so a
 * profile with no subfolder falls back to that directory and keeps only the
 * runs collected with its own settings.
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
]);

const PROFILES = {
  phone: { dir: 'phone', formFactor: 'mobile', categories: ['performance'] },
  quality: { dir: 'quality', formFactor: 'mobile', categories: ['accessibility', 'best-practices', 'seo'] },
  desktop: { dir: 'desktop', formFactor: 'desktop', categories: ['performance'] },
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
  const own = readRunsFrom(path.join(RESULTS, profile.dir));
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

function ms(value) {
  return value === null ? '—' : `${(value / 1000).toFixed(2)} s`;
}

function cell(value) {
  return value === null ? '—' : String(value);
}

function byPage(runs) {
  const map = new Map();
  for (const run of runs) {
    map.set(pageName(run.finalDisplayedUrl || run.finalUrl || ''), run);
  }
  return map;
}

function timingRow(name, run, quality) {
  return [
    name,
    cell(score(run, 'performance')),
    quality ? cell(score(quality, 'accessibility')) : null,
    quality ? cell(score(quality, 'best-practices')) : null,
    quality ? cell(score(quality, 'seo')) : null,
    ms(audit(run, 'largest-contentful-paint')),
    ms(audit(run, 'total-blocking-time')),
    audit(run, 'cumulative-layout-shift') === null ? '—' : audit(run, 'cumulative-layout-shift').toFixed(3),
  ];
}

const phoneRuns = readRuns(PROFILES.phone);
const qualityRuns = readRuns(PROFILES.quality);
const desktopRuns = readRuns(PROFILES.desktop);
const qualityByPage = byPage(qualityRuns);

const sections = [];

if (phoneRuns.length) {
  sections.push(
    '**Phone (412×823, simulated 4G)**',
    '',
    '| Page | Performance | Accessibility | Best practices | SEO | LCP | TBT | CLS |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  );
  const phoneByPage = byPage(phoneRuns);
  for (const name of [...phoneByPage.keys()].sort()) {
    const row = timingRow(name, phoneByPage.get(name), qualityByPage.get(name));
    sections.push('| ' + row.map((value) => (value === null ? '—' : value)).join(' | ') + ' |');
  }
  sections.push('');
}

if (desktopRuns.length) {
  sections.push(
    '**Desktop (1350×940, no throttling)**',
    '',
    '| Page | Performance | LCP | TBT | CLS |',
    '| --- | ---: | ---: | ---: | ---: |',
  );
  for (const run of desktopRuns) {
    sections.push('| ' + [
      pageName(run.finalDisplayedUrl || run.finalUrl || ''),
      cell(score(run, 'performance')),
      ms(audit(run, 'largest-contentful-paint')),
      ms(audit(run, 'total-blocking-time')),
      audit(run, 'cumulative-layout-shift') === null ? '—' : audit(run, 'cumulative-layout-shift').toFixed(3),
    ].join(' | ') + ' |');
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
  'count as page work.',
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
