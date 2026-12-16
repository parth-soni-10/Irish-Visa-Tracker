#!/usr/bin/env node
/**
 * Single source of truth for the shared site header and footer.
 *
 * Every page carries the same chrome. Keeping 17 hand-maintained copies in
 * sync produced two incidents: a header that only broke on some pages, and a
 * punctuation fix that re-encoded seven files. This module owns the markup;
 * `--write` splices it into the pages between marker comments, and `--check`
 * (run by `npm run build` and CI) fails when a page drifts.
 *
 * Phone-first rules:
 *   - one sticky header line: name, data date, menu;
 *   - one visible stamp under it, same words and place on every page;
 *   - one bottom bar with four journey links;
 *   - every other link in the menu sheet or the footer "All pages" sheet.
 *
 *   node tools/build/site-chrome.mjs --write   # regenerate the pages
 *   node tools/build/site-chrome.mjs --check   # fail if a page is stale
 */

import fs from 'node:fs';
import path from 'node:path';
import { writeFileIfChanged } from './write-json.mjs';
import { readStampState } from '../lib/last-updated.mjs';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const SKIP_LINKS = {
  tracker: { href: '#visa-dash', label: 'Skip to tracker' },
  content: { href: '#main-content', label: 'Skip to content' },
};

const DESKTOP_LINKS = [
  { href: '/', label: 'Latest' },
  { href: '/visa?tab=alerts', label: 'Alerts' },
  { href: '/#offices', label: 'Offices' },
  { href: '/visa-processing-times', label: 'Processing times' },
  { href: '/decisions', label: 'Decisions by date' },
  { href: '/about', label: 'About' },
  { href: '/page-index', label: 'All pages' },
];

const MENU_MORE = [
  { href: '/visa?tab=search', label: 'Search by number' },
  { href: '/daily-summaries', label: 'Daily summaries' },
  { href: '/visa-processing-times', label: 'Processing times' },
  { href: '/decisions', label: 'Decisions by date' },
  { href: '/status', label: 'Data status' },
  { href: '/about', label: 'About' },
  { href: '/page-index', label: 'All pages' },
];

const FOOTER_GROUPS = [
  {
    title: 'Data',
    links: [
      { href: '/status', label: 'Data status' },
      { href: '/reports', label: 'Report archive' },
      { href: '/monthly-report', label: 'Monthly report' },
      { href: '/data', label: 'Open data' },
    ],
  },
  {
    title: 'Offices',
    links: [
      { href: '/new-delhi-visa-decisions', label: 'New Delhi' },
      { href: '/beijing-visa-decisions', label: 'Beijing' },
      { href: '/abu-dhabi-visa-decisions', label: 'Abu Dhabi' },
      { href: '/abuja-visa-decisions', label: 'Abuja' },
      { href: '/ankara-visa-decisions', label: 'Ankara' },
      { href: '/dublin-visa-decisions', label: 'Dublin' },
    ],
  },
  {
    title: 'When will I hear',
    links: [
      { href: '/when-will-i-hear-new-delhi', label: 'New Delhi' },
      { href: '/when-will-i-hear-beijing', label: 'Beijing' },
      { href: '/when-will-i-hear-abu-dhabi', label: 'Abu Dhabi' },
      { href: '/when-will-i-hear-abuja', label: 'Abuja' },
      { href: '/when-will-i-hear-ankara', label: 'Ankara' },
      { href: '/when-will-i-hear-dublin', label: 'Dublin' },
    ],
  },
  {
    title: 'Help',
    links: [
      { href: '/help', label: 'Help' },
      { href: '/contact', label: 'Contact and corrections' },
      { href: '/corrections', label: 'Correction ledger' },
      { href: '/check', label: 'Check a case' },
      { href: '/check#saved', label: 'Saved cases' },
      { href: '/about', label: 'About the project' },
      { href: '/privacy', label: 'Privacy' },
      { href: '/terms', label: 'Terms' },
    ],
  },
];

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'];

export function stampInfo(assetsRoot = ROOT) {
  const saved = readStampState(assetsRoot);
  let report = saved && /^\d{4}-\d{2}-\d{2}$/.test(String(saved.report || '').slice(0, 10))
    ? String(saved.report).slice(0, 10) : '';
  let checked = saved && saved.checked ? String(saved.checked) : '';

  // Legacy fallback for a checkout before data/last-updated.json exists. The
  // state above is authoritative because it only moves when the report content
  // changes; this branch keeps the old pages rendering during the migration.
  if (!report || !checked) {
    let payload = null;
    try {
      payload = JSON.parse(fs.readFileSync(path.join(assetsRoot, 'data', 'freshness.json'), 'utf8'));
    } catch (error) {
      payload = null;
    }
    for (const office of (payload && payload.offices) || []) {
      const date = String(office.report_date || '').slice(0, 10);
      if (!report && /^\d{4}-\d{2}-\d{2}$/.test(date) && date > report) report = date;
      const at = office.last_attempt_at || office.checked_at || office.last_success_at || '';
      if (!checked && at && String(at) > checked) checked = String(at);
    }
  }
  const parts = report.split('-');
  const long = parts.length === 3
    ? `${Number(parts[2])} ${MONTHS[Number(parts[1]) - 1]} ${parts[0]}` : '';
  const short = parts.length === 3
    ? `${Number(parts[2])} ${MONTHS[Number(parts[1]) - 1].slice(0, 3)}` : '';
  let checkedLabel = '';
  const when = checked ? new Date(checked) : null;
  if (when && !Number.isNaN(when.getTime())) {
    checkedLabel = when.toLocaleString('en-GB', {
      day: 'numeric', month: 'short', year: 'numeric',
      hour: '2-digit', minute: '2-digit', timeZone: 'UTC', hourCycle: 'h23',
    }) + ' UTC';
  }
  return { report, long, short, checked, checkedLabel };
}

/** The report date shown in the site bar; same content-derived date as the stamp. */
export function sitebarDateMarkup(stamp = stampInfo()) {
  return `<p class="sitebar-date"><span class="sitebar-date-label">Data</span> <time datetime="${stamp.report}">${stamp.short || 'Today'}</time></p>`;
}

/**
 * The shared stamp. The build injects this into every served page.
 *
 * The stamp sits between the header and the tab bar, outside every landmark, so
 * it carries its own named complementary role. Without it the axe `region` rule
 * marks every page (559 findings on 2026-12-14): a paragraph of page content in
 * no landmark. It is `complementary`, not `region`: the tracker page already
 * has a results region, and a named region there made axe report the stamp as a
 * duplicated landmark.
 */
export function stampMarkup(stamp = stampInfo()) {
  return `<p class="iv-stamp" data-iv-stamp role="complementary" aria-label="Data freshness"><span class="iv-stamp-label">Last updated</span> <time datetime="${stamp.report}">${stamp.long || 'No data yet'}</time> <span aria-hidden="true">&middot;</span> checked <time datetime="${stamp.checked}">${stamp.checkedLabel || 'not yet checked'}</time></p>`;
}

function tabCurrent(page) {
  if (page.route === '/' || page.route === '/visa') return '/';
  if (page.route.endsWith('-visa-decisions')) return '/#offices';
  if (page.route.startsWith('/when-will-i-hear-')) return '/#offices';
  if (page.route === '/check') return '/check';
  if (page.route === '/help') return '/help';
  return '';
}

export const PAGES = [
  { file: 'index.html', route: '/', current: '/', skip: 'tracker' },
  // Static tracker entry: the search shell ships in the HTML so the lookup
  // copy is the first paint. Noindex; the canonical is the homepage.
  { file: 'visa.html', route: '/visa', current: '/', skip: 'tracker', noindex: true },
  // Office pages are part of the tracker section, so the primary Tracker
  // link stays current when a reader lands on one from search.
  { file: 'new-delhi-visa-decisions.html', route: '/new-delhi-visa-decisions', current: '/', skip: 'content' },
  { file: 'beijing-visa-decisions.html', route: '/beijing-visa-decisions', current: '/', skip: 'content' },
  { file: 'abu-dhabi-visa-decisions.html', route: '/abu-dhabi-visa-decisions', current: '/', skip: 'content' },
  { file: 'abuja-visa-decisions.html', route: '/abuja-visa-decisions', current: '/', skip: 'content' },
  { file: 'ankara-visa-decisions.html', route: '/ankara-visa-decisions', current: '/', skip: 'content' },
  { file: 'dublin-visa-decisions.html', route: '/dublin-visa-decisions', current: '/', skip: 'content' },
  { file: 'india-visa-decisions.html', route: '/india-visa-decisions', current: '/', skip: 'content' },
  { file: 'nigeria-visa-decisions.html', route: '/nigeria-visa-decisions', current: '/', skip: 'content' },
  { file: 'bangladesh-visa-decisions.html', route: '/bangladesh-visa-decisions', current: '/', skip: 'content' },
  { file: 'nepal-visa-decisions.html', route: '/nepal-visa-decisions', current: '/', skip: 'content' },
  { file: 'sri-lanka-visa-decisions.html', route: '/sri-lanka-visa-decisions', current: '/', skip: 'content' },
  { file: 'south-africa-visa-decisions.html', route: '/south-africa-visa-decisions', current: '/', skip: 'content' },
  { file: 'approval-list.html', route: '/approval-list', current: '/', skip: 'content' },
  { file: 'when-will-i-hear-new-delhi.html', route: '/when-will-i-hear-new-delhi', current: '/#offices', skip: 'content' },
  { file: 'when-will-i-hear-beijing.html', route: '/when-will-i-hear-beijing', current: '/#offices', skip: 'content' },
  { file: 'when-will-i-hear-abu-dhabi.html', route: '/when-will-i-hear-abu-dhabi', current: '/#offices', skip: 'content' },
  { file: 'when-will-i-hear-abuja.html', route: '/when-will-i-hear-abuja', current: '/#offices', skip: 'content' },
  { file: 'when-will-i-hear-ankara.html', route: '/when-will-i-hear-ankara', current: '/#offices', skip: 'content' },
  { file: 'when-will-i-hear-dublin.html', route: '/when-will-i-hear-dublin', current: '/#offices', skip: 'content' },
  { file: 'page-index.html', route: '/page-index', current: null, skip: 'content' },
  { file: 'decisions-by-office.html', route: '/decisions-by-office', current: null, skip: 'content' },
  { file: 'about.html', route: '/about', current: '/about', skip: 'content' },
  { file: 'data.html', route: '/data', current: null, skip: 'content' },
  // The study serves on its own URL; the /data#study anchor is the merged copy.
  { file: 'data-study.html', route: '/data-study', current: null, skip: 'content' },
  { file: 'embed.html', route: '/embed', current: null, skip: 'content' },
  { file: 'reports.html', route: '/reports', current: '/reports', skip: 'content' },
  { file: 'when-are-visa-decisions-published.html', route: '/when-are-visa-decisions-published', current: null, skip: 'content' },
  { file: 'contact.html', route: '/contact', current: null, skip: 'content' },
  { file: 'corrections.html', route: '/corrections', current: null, skip: 'content' },
  { file: 'daily-summaries.html', route: '/daily-summaries', current: null, skip: 'content' },
  { file: 'irish-visa-decisions-today.html', route: '/irish-visa-decisions-today', current: null, skip: 'content' },
  {
    file: 'employment-permit-processing-dates.html',
    route: '/employment-permit-processing-dates',
    current: null,
    skip: 'content',
  },
  { file: 'help.html', route: '/help', current: null, skip: 'content' },
  { file: 'vfs-tracking.html', route: '/vfs-tracking', current: null, skip: 'content' },
  { file: 'monthly-report.html', route: '/monthly-report', current: null, skip: 'content' },
  { file: 'privacy.html', route: '/privacy', current: null, skip: 'content' },
  {
    file: 'stamp-1g-processing-dates.html',
    route: '/stamp-1g-processing-dates',
    current: null,
    skip: 'content',
  },
  { file: 'status.html', route: '/status', current: null, skip: 'content' },
  { file: 'terms.html', route: '/terms', current: null, skip: 'content' },
  { file: 'visa-processing-times.html', route: '/visa-processing-times', current: '/visa-processing-times', skip: 'content' },
  { file: 'refusal-reasons.html', route: '/refusal-reasons', current: null, skip: 'content' },
  { file: 'wait-times.html', route: '/wait-times', current: null, skip: 'content' },
  { file: 'accuracy.html', route: '/accuracy', current: null, skip: 'content' },
  { file: 'seasonal.html', route: '/seasonal', current: null, skip: 'content' },
  { file: 'check.html', route: '/check', current: null, skip: 'content' },
  { file: 'how-to-read-irish-visa-decision-list.html', route: '/how-to-read-irish-visa-decision-list', current: null, skip: 'content' },
  { file: 'approved-or-refused.html', route: '/approved-or-refused', current: null, skip: 'content' },
  { file: 'methodology.html', route: '/methodology', current: null, skip: 'content' },
  { file: 'decisions.html', route: '/decisions', current: '/decisions', skip: 'content' },
  { file: 'irish-visa-decision-dates-2026.html', route: '/irish-visa-decision-dates-2026', current: null, skip: 'content' },
  // `wrangler pages dev` answers unknown paths with its own not-found page and
  // ignores the checked-in 404.html, so this page is covered by --check rather
  // than by the live layout/audit matrices.
  { file: '404.html', route: '/404.html', current: null, skip: 'content', layout: false },
];

const HEADER_START = '<!-- site-chrome:start -->';
const HEADER_END = '<!-- site-chrome:end -->';
const FOOTER_START = '<!-- site-footer:start -->';
const FOOTER_END = '<!-- site-footer:end -->';

function currentAttr(page, href) {
  return page.current === href ? ' aria-current="page"' : '';
}

function navLink(page, { href, label }, indent) {
  return `${indent}<a href="${href}"${currentAttr(page, href)}>${label}</a>`;
}

function prefRows(indent) {
  return [
    `${indent}<div class="sitebar-pref-row">`,
    `${indent}  <span class="sitebar-pref-label">Time zone</span>`,
    `${indent}  <button class="sitebar-pref-button" type="button" data-time-mode-toggle data-mode="local" aria-pressed="true">`,
    `${indent}    <span data-time-mode-label>Local</span>`,
    `${indent}  </button>`,
    `${indent}</div>`,
    `${indent}<div class="sitebar-pref-row">`,
    `${indent}  <span class="sitebar-pref-label">Theme</span>`,
    `${indent}  <button class="sitebar-pref-button" type="button" data-theme-toggle aria-pressed="false">`,
    `${indent}    <span data-theme-label>Light</span>`,
    `${indent}  </button>`,
    `${indent}</div>`,
  ];
}

/**
 * The header body, unindented. `render()` applies the page's indentation so a
 * regenerated block keeps the surrounding document layout.
 */
function headerLines(page) {
  const skip = SKIP_LINKS[page.skip] || SKIP_LINKS.content;
  const stamp = stampInfo();
  const tab = tabCurrent(page);

  const lines = [
    HEADER_START,
    `<a class="skip-link" href="${skip.href}">${skip.label}</a>`,
    '<header class="sitebar">',
    '  <div class="sitebar-inner">',
    // No aria-label here: the visible text is the name. The stylesheet hides
    // one of the two spans at a time, and axe compares the name against the
    // visible text, so a fixed label cannot match both "Irish Visa Decision
    // Tracker" and "Irish Visa Tracker" (182 findings on 2026-12-14).
    '    <a class="brand" href="/">',
    '      <img src="/icon.svg" alt="" width="24" height="24">',
    '      <span class="brand-full">Irish Visa Decision Tracker</span>',
    '      <span class="brand-short">Irish Visa Tracker</span>',
    '    </a>',
    `    ${sitebarDateMarkup(stamp)}`,
    '    <nav class="sitebar-nav" aria-label="Site">',
    ...DESKTOP_LINKS.map((link) => navLink(page, link, '      ')),
    '      <details class="sitebar-prefs">',
    '        <summary>Preferences</summary>',
    '        <div class="sitebar-more-panel sitebar-prefs-panel">',
    ...prefRows('          '),
    '        </div>',
    '      </details>',
    '    </nav>',
    '    <details class="sitebar-menu">',
    '      <summary aria-label="Open menu"><span class="sitebar-menu-bars" aria-hidden="true"></span><span class="sitebar-menu-label">Menu</span></summary>',
    '      <div class="sitebar-more-panel sitebar-menu-panel">',
    '        <a href="/">Latest</a>',
    '        <a href="/#offices">Offices</a>',
    '        <a href="/check">Check a case</a>',
    '        <a href="/help">Help</a>',
    '        <p class="sitebar-mobile-title">More</p>',
    ...MENU_MORE.map((link) => navLink(page, link, '        ')),
    '        <p class="sitebar-mobile-title">Preferences</p>',
    ...prefRows('        '),
    '      </div>',
    '    </details>',
    '  </div>',
    '</header>',
    `${stampMarkup(stamp)}`,
    '<nav class="mobile-tabbar" aria-label="Main">',
    `  <a href="/"${tab === '/' ? ' aria-current="page"' : ''}>Latest</a>`,
    `  <a href="/#offices"${tab === '/#offices' ? ' aria-current="page"' : ''}>Offices</a>`,
    `  <a href="/check"${tab === '/check' ? ' aria-current="page"' : ''}>Check case</a>`,
    `  <a href="/help"${tab === '/help' ? ' aria-current="page"' : ''}>Help</a>`,
    '</nav>',
    HEADER_END,
  ];
  return lines;
}

function footerLines() {
  const lines = [
    FOOTER_START,
    '<footer class="sitebar-footer">',
    '  <div class="sitebar-footer-inner">',
    '    <div class="sitebar-footer-brand">',
    '      <a class="brand" href="/">',
    '        <img src="/icon.svg" alt="" width="24" height="24">',
    '        <span>Irish Visa Decision Tracker</span>',
    '      </a>',
    '      <p>Independent and unofficial. Not immigration advice.</p>',
    '    </div>',
    '    <details class="sitebar-allpages">',
    '      <summary>All pages</summary>',
    '      <div class="sitebar-allpages-grid">',
  ];
  for (const group of FOOTER_GROUPS) {
    lines.push('        <div>');
    lines.push(`          <p class="sitebar-footer-title">${group.title}</p>`);
    for (const link of group.links) {
      lines.push(`          <a href="${link.href}">${link.label}</a>`);
    }
    lines.push('        </div>');
  }
  lines.push(
    '      </div>',
    '    </details>',
    '  </div>',
    '  <div class="sitebar-footer-bottom">',
    '    <p>&copy; 2026 Parth Soni &middot; Dublin, Ireland</p>',
    '    <p><strong>Sitemap:</strong> <a href="/sitemap.xml">every report and guide</a> &middot; <a href="/page-index">All pages</a></p>',
    '  </div>',
    '</footer>',
    '<script src="/scripts/state-copy.js" defer></script>',
    '<script src="/scripts/freshness.js" defer></script>',
    '<script src="/scripts/error-reporting.js" defer></script>',
    FOOTER_END,
  );
  return lines;
}

function render(lines, indent, eol) {
  return lines
    .map((line) => (line ? indent + line : ''))
    .join(eol);
}

function eolFor(content) {
  return content.includes('\r\n') ? '\r\n' : '\n';
}

function detectIndent(content) {
  const match = content.match(/(?:^|\n)([ \t]*)<a class="skip-link"/);
  return match ? match[1] : '  ';
}

export function splice(content, page) {
  const eol = eolFor(content);
  const indent = detectIndent(content);
  const header = render(headerLines(page), indent, eol);
  const footer = render(footerLines(), indent, eol);

  let next = content;
  if (next.includes(HEADER_START)) {
    next = next.replace(/[ \t]*<!-- site-chrome:start -->[\s\S]*?<!-- site-chrome:end -->/, header);
  } else {
    const existing = /[ \t]*<a class="skip-link"[\s\S]*?<\/header>/;
    if (!existing.test(next)) throw new Error('no skip link and header found to replace');
    next = next.replace(existing, header);
  }

  if (next.includes(FOOTER_START)) {
    next = next.replace(/[ \t]*<!-- site-footer:start -->[\s\S]*?<!-- site-footer:end -->/, footer);
  } else {
    const existing = /[ \t]*<footer class="sitebar-footer">[\s\S]*?<\/footer>/;
    if (!existing.test(next)) throw new Error('no footer found to replace');
    next = next.replace(existing, footer);
  }
  return next;
}

/**
 * Structural checks that the generated output must satisfy. These are cheap
 * invariants, not a second copy of the tests: at most one current page in each
 * navigation landmark, and a skip-link target that exists.
 */
function validate(content, page) {
  const problems = [];
  for (const [label, selector] of [['Site nav', 'sitebar-nav'], ['Main bar', 'mobile-tabbar']]) {
    const block = content.match(new RegExp(`<nav class="${selector}"[\\s\\S]*?<\\/nav>`));
    if (!block) {
      if (label === 'Main bar') continue;
      problems.push(`no ${label}`);
      continue;
    }
    if ([...block[0].matchAll(/aria-current="page"/g)].length > 1) {
      problems.push(`more than one aria-current="page" in ${label}`);
    }
  }
  const target = (SKIP_LINKS[page.skip] || SKIP_LINKS.content).href.slice(1);
  if (!content.includes(`id="${target}"`)) {
    problems.push(`skip link targets #${target}, which is missing from the page`);
  }
  return problems;
}

/** Splice the canonical header and footer into a page (used by build-time generators). */
function withoutSharedStamp(content) {
  return content
    .replace(/<p class="sitebar-date"[\s\S]*?<\/p>/i, '<p class="sitebar-date"></p>')
    .replace(/<p class="iv-stamp"[^>]*>[\s\S]*?<\/p>/i, '<p class="iv-stamp"></p>');
}

/**
 * True when a page differs from the canonical chrome in something other than
 * the data-driven stamp. The build injects the current stamp, so a source page
 * that still carries the previous one is not stale.
 */
export function chromeIsStale(before, after) {
  const normalize = (content) => content.replace(/\r\n/g, '\n');
  const oldPage = normalize(before);
  const newPage = normalize(after);
  if (oldPage === newPage) return false;
  return withoutSharedStamp(newPage) !== withoutSharedStamp(oldPage);
}

function main() {
  const mode = process.argv.includes('--write') ? 'write' : 'check';
  const failures = [];
  let changed = 0;

  for (const page of PAGES) {
    const file = path.join(ROOT, page.file);
    if (!fs.existsSync(file)) {
      failures.push(`${page.file}: listed page does not exist`);
      continue;
    }
    const before = fs.readFileSync(file, 'utf8');
    let after;
    try {
      after = splice(before, page);
    } catch (error) {
      failures.push(`${page.file}: ${error.message}`);
      continue;
    }

    for (const problem of validate(after, page)) failures.push(`${page.file}: ${problem}`);

    // Chrome is shared text; a generated page's mixed line endings are not a stale header.
    const identical = after.replace(/\r\n/g, '\n') === before.replace(/\r\n/g, '\n');
    if (!identical) {
      changed += 1;
      if (mode === 'write') {
        writeFileIfChanged(file, after);
      } else if (chromeIsStale(before, after)) {
        // The stamp moves only with the report content and is injected by the
        // build, so a source page that still carries the previous stamp is not
        // a stale header. A real nav/footer edit still fails.
        failures.push(`${page.file}: shared header/footer is stale (run npm run chrome:sync)`);
      }
    }
  }

  const pagesOnDisk = fs
    .readdirSync(ROOT)
    .filter((name) => name.endsWith('.html'))
    .sort();
  for (const name of pagesOnDisk) {
    if (!PAGES.some((page) => page.file === name)) failures.push(`${name}: not registered in tools/build/site-chrome.mjs`);
  }

  if (mode === 'write') {
    console.log(`Shared chrome written to ${changed} of ${PAGES.length} page(s).`);
  } else if (!failures.length) {
    console.log(`Shared chrome is in sync across ${PAGES.length} pages.`);
  }

  if (failures.length) {
    console.error(failures.join('\n'));
    process.exitCode = 1;
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
