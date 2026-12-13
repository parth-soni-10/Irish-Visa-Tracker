#!/usr/bin/env node
/**
 * Turn Lighthouse CI results into one Markdown table.
 *
 * The page-speed workflow collects two runs (phone and desktop) into
 * `.lighthouseci/<profile>/`. Lighthouse CI writes one `lhr-*.json` per run;
 * this reads them and prints the score and the four timing numbers that the
 * budget checks. It is the summary the pull request comment and the job
 * summary both use, so a reader sees the numbers without opening an artifact.
 *
 * Usage:
 *   node tools/lighthouse-summary.mjs
 *   node tools/lighthouse-summary.mjs --out comment.md
 *
 * A plain `npx lhci collect` on the PC writes to `.lighthouseci/` itself, so
 * the phone profile falls back to that directory when the workflow's
 * subfolder is missing.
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

const PROFILES = [
  { dir: 'phone', title: 'Phone (412×823, simulated 4G)', formFactor: 'mobile' },
  { dir: 'desktop', title: 'Desktop (1350×940, no throttling)', formFactor: 'desktop' },
];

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

function readRuns(profile) {
  const own = readRunsFrom(path.join(RESULTS, profile.dir));
  if (own.length) return own;
  // A plain local `lhci collect` writes every profile to `.lighthouseci`
  // itself, so fall back to that directory and keep only the runs collected
  // with this profile's form factor.
  return readRunsFrom(RESULTS)
    .filter((run) => (run.configSettings && run.configSettings.formFactor) === profile.formFactor);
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

function table(runs) {
  const lines = [
    '| Page | Performance | Accessibility | Best practices | SEO | LCP | TBT | CLS |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  ];
  const ordered = [...runs].sort((a, b) =>
    pageName(a.finalDisplayedUrl || a.finalUrl).localeCompare(pageName(b.finalDisplayedUrl || b.finalUrl)));
  for (const run of ordered) {
    const url = run.finalDisplayedUrl || run.finalUrl || '';
    const shift = audit(run, 'cumulative-layout-shift');
    lines.push([
      pageName(url),
      cell(score(run, 'performance')),
      cell(score(run, 'accessibility')),
      cell(score(run, 'best-practices')),
      cell(score(run, 'seo')),
      ms(audit(run, 'largest-contentful-paint')),
      ms(audit(run, 'total-blocking-time')),
      shift === null ? '—' : shift.toFixed(3),
    ].join(' | ').replace(/^/, '| ').replace(/$/, ' |'));
  }
  return lines;
}

const sections = [];
let total = 0;
for (const profile of PROFILES) {
  const runs = readRuns(profile);
  if (!runs.length) continue;
  total += runs.length;
  sections.push(`**${profile.title}**`, '', ...table(runs), '');
}

if (!total) {
  console.error('No Lighthouse results found under .lighthouseci/. Run the collect step first.');
  process.exit(1);
}

const markdown = [
  '## Page speed',
  '',
  'Lighthouse CI ran against the built tree (`.pages-dist`), the same files this deploy uploads.',
  'Scores are out of 100. Budgets: performance needs 85 or more, accessibility, best practices and SEO',
  'need 90 or more, largest contentful paint must stay under 4.0 s, total blocking time under 600 ms,',
  'and layout shift under 0.1.',
  '',
  ...sections,
].join('\n').trimEnd() + '\n';

const out = arg('--out');
if (out) {
  fs.writeFileSync(path.resolve(ROOT, out), markdown);
  console.log(`Wrote ${out} (${total} run(s)).`);
} else {
  console.log(markdown);
}
