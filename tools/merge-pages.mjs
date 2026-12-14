/**
 * Consolidate retired pages into one surviving page at build time.
 *
 * The retired pages live as non-deployable bodies under content/merged (or are
 * supplied fresh by a generator for this build), but they are no longer
 * registered, linked or listed in the sitemap. This step appends each source
 * body as a section of the target, demotes its headings so the page keeps one
 * h1, strips the redundant page navigation, deletes any stale retired file
 * from the deployed tree and removes its URL from the sitemap. A source marked
 * `pointer` is not merged: the target gets a short section that links to the
 * source’s own 200 page, for content that already lives on a canonical URL.
 *
 *   node tools/merge-pages.mjs --dist .pages-dist
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const MERGES = [
  {
    target: 'approved-or-refused.html',
    sources: ['after-approval.html', 'after-refusal.html'],
    ids: ['after-approval', 'after-refusal'],
  },
  {
    target: 'help.html',
    sources: ['new-delhi-or-dublin.html', 'vfs-reference-vs-application-number.html'],
    ids: ['new-delhi-or-dublin', 'vfs-reference-vs-application-number'],
  },
  {
    target: 'embed.html',
    sources: ['agent-widget.html'],
    ids: ['agent-widget'],
  },
  {
    target: 'refusal-reasons.html',
    sources: ['refusal-reasons/new-delhi.html', 'refusal-reasons/beijing.html',
      'refusal-reasons/abu-dhabi.html', 'refusal-reasons/abuja.html',
      'refusal-reasons/ankara.html', 'refusal-reasons/dublin.html'],
    ids: ['new-delhi', 'beijing', 'abu-dhabi', 'abuja', 'ankara', 'dublin'],
  },
  {
    target: 'seasonal.html',
    sources: ['seasonal/january-intake.html', 'seasonal/summer-work-permits.html',
      'seasonal/autumn-intake.html', 'seasonal/holiday-season.html'],
    ids: ['january-intake', 'summer-work-permits', 'autumn-intake', 'holiday-season'],
  },
  {
    // The study has its own 200 page (citations point at it, and a 200 drops
    // the redirect hop from its field LCP), so /data#study points at it rather
    // than embedding a second copy of the body.
    target: 'data.html',
    sources: ['data-study.html'],
    ids: ['study'],
    pointer: { href: '/data-study', heading: 'Data study', label: 'the data study page' },
  },
  {
    target: 'about.html',
    sources: ['press.html', 'whats-new.html'],
    ids: ['press', 'whats-new'],
  },
  {
    // The five case tools are one page with one box now. Each old URL lands
    // on its own section of /check.
    target: 'check.html',
    sources: ['my-case.html', 'bulk-tools.html', 'visa-tracking.html',
      'find-my-office.html', 'missing-decision.html'],
    ids: ['saved', 'bulk', 'offices', 'office', 'missing'],
  },
];

// Paths that stop existing as standalone URLs. Keep this in sync with
// functions/_router.js and _redirects.
export const RETIRED = new Set([
  '/all-pages',
  '/after-approval',
  '/after-refusal',
  '/new-delhi-or-dublin',
  '/vfs-reference-vs-application-number',
  '/agent-widget',
  '/press',
  '/whats-new',
  '/refusal-reasons/new-delhi',
  '/refusal-reasons/beijing',
  '/refusal-reasons/abu-dhabi',
  '/refusal-reasons/abuja',
  '/refusal-reasons/ankara',
  '/refusal-reasons/dublin',
  '/seasonal/january-intake',
  '/seasonal/summer-work-permits',
  '/seasonal/autumn-intake',
  '/seasonal/holiday-season',
  '/my-case',
  '/missing-decision',
  '/visa-tracking',
  '/find-my-office',
  '/bulk-tools',
]);

const LINK_MAP = [
  ['/after-approval', '/approved-or-refused#after-approval'],
  ['/after-refusal', '/approved-or-refused#after-refusal'],
  ['/new-delhi-or-dublin', '/help#new-delhi-or-dublin'],
  ['/vfs-reference-vs-application-number', '/help#vfs-reference-vs-application-number'],
  ['/agent-widget', '/embed#agent-widget'],
  ['/press', '/about#press'],
  ['/whats-new', '/about#whats-new'],
  ['/refusal-reasons/new-delhi', '/refusal-reasons#new-delhi'],
  ['/refusal-reasons/beijing', '/refusal-reasons#beijing'],
  ['/refusal-reasons/abu-dhabi', '/refusal-reasons#abu-dhabi'],
  ['/refusal-reasons/abuja', '/refusal-reasons#abuja'],
  ['/refusal-reasons/ankara', '/refusal-reasons#ankara'],
  ['/refusal-reasons/dublin', '/refusal-reasons#dublin'],
  ['/seasonal/january-intake', '/seasonal#january-intake'],
  ['/seasonal/summer-work-permits', '/seasonal#summer-work-permits'],
  ['/seasonal/autumn-intake', '/seasonal#autumn-intake'],
  ['/seasonal/holiday-season', '/seasonal#holiday-season'],
  // Keep last: /all-pages is the HTML index, the footer already links the XML one.
  ['/all-pages', '/'],
  ['/my-case', '/check#saved'],
  ['/bulk-tools', '/check#bulk'],
  ['/visa-tracking#by-country', '/check#by-country'],
  ['/visa-tracking', '/check#offices'],
  ['/find-my-office', '/check#office'],
  ['/missing-decision', '/check#missing'],
];

const read = (file) => fs.readFileSync(file, 'utf8');
const write = (file, value) => fs.writeFileSync(file, value);

export function fragmentBody(html) {
  const body = /<main\b/i.test(html) ? mainInner(html) : html;
  // A full page without a <main> is not a fragment. Returning it would merge
  // the header, navigation and footer into the target; fail closed instead.
  if (!/<main\b/i.test(html) && /<!doctype|<html\b|<body\b/i.test(html)) return '';
  return stripPageNav(body);
}

function mainInner(html) {
  const start = html.indexOf('<main');
  if (start < 0) return '';
  const openEnd = html.indexOf('>', start);
  const end = html.indexOf('</main>', openEnd);
  if (openEnd < 0 || end < 0) return '';
  return html.slice(openEnd + 1, end);
}

function stripPageNav(fragment) {
  return fragment
    .replace(/<nav class="(?:breadcrumbs|page-nav)[^"]*"[\s\S]*?<\/nav>\s*/g, '')
    .replace(/<p class="page-nav"[\s\S]*?<\/p>\s*/g, '')
    .replace(/<p class="sitebar-footer-index"[\s\S]*?<\/p>\s*/g, '');
}

function demoteHeadings(fragment) {
  return fragment
    .replace(/<h3(\s[^>]*)?>/g, '<h4$1>').replace(/<\/h3>/g, '</h4>')
    .replace(/<h2(\s[^>]*)?>/g, '<h3$1>').replace(/<\/h2>/g, '</h3>')
    .replace(/<h1(\s[^>]*)?>/g, '<h2$1>').replace(/<\/h1>/g, '</h2>');
}

/** A section that carries the anchor but only links to the real page. */
function pointerSection(id, { href, heading, label }) {
  return [
    `    <section id="${id}" class="merged-section">`,
    `      <h2>${heading}</h2>`,
    `      <p>The full analysis, with its method and limits, is on <a href="${href}">${label}</a>.</p>`,
    '    </section>',
  ].join('\n');
}

function rewriteLinks(value) {
  let out = value;
  for (const [from, to] of LINK_MAP) {
    // A dot must not continue the match: /my-case is also the stem of
    // /scripts/my-case.js, and rewriting a script src breaks the page.
    const pattern = new RegExp(`${from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w.-])`, 'g');
    out = out.replace(pattern, to);
  }
  return out;
}

function walkHtml(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) walkHtml(file, out);
    else if (entry.name.endsWith('.html')) out.push(file);
  }
  return out;
}

function pruneSitemap(distDir) {
  const file = path.join(distDir, 'sitemap.xml');
  if (!fs.existsSync(file)) return 0;
  const xml = read(file);
  const blocks = xml.match(/<url>[\s\S]*?<\/url>/g) || [];
  if (!blocks.length) return 0;
  const pathOf = (block) => {
    const match = /<loc>([^<]+)<\/loc>/.exec(block);
    try { return new URL(match[1]).pathname.replace(/\/$/, '') || '/'; } catch { return ''; }
  };
  const keep = blocks.filter((block) => !RETIRED.has(pathOf(block)));
  if (keep.length === blocks.length) return 0;
  const head = xml.slice(0, xml.indexOf(blocks[0]));
  const tail = xml.slice(xml.lastIndexOf('</url>') + '</url>'.length);
  write(file, `${head}${keep.join('\n')}${tail}`);
  return blocks.length - keep.length;
}

export function mergePages(distDir = path.join(ROOT, '.pages-dist'), options = {}) {
  const fragmentDir = path.resolve(options.fragmentDir || path.join(ROOT, 'content', 'merged'));
  const fragments = options.fragments || {};
  let merged = 0;
  let removed = 0;

  for (const { target, sources, ids, pointer } of MERGES) {
    const targetFile = path.join(distDir, target);
    if (!fs.existsSync(targetFile)) {
      throw new Error(`merge-pages: missing target ${target}`);
    }
    let html = read(targetFile);
    const sections = [];
    sources.forEach((source, index) => {
      if (pointer) {
        sections.push(pointerSection(ids[index], pointer));
        return;
      }
      const sourceFile = path.join(fragmentDir, source);
      const sourceHtml = Object.prototype.hasOwnProperty.call(fragments, source)
        ? fragments[source]
        : (fs.existsSync(sourceFile) ? read(sourceFile) : '');
      if (!sourceHtml) {
        throw new Error(`merge-pages: missing fragment ${source} for ${target}`);
      }
      const body = fragmentBody(sourceHtml);
      const fragment = demoteHeadings(stripPageNav(body)).trim();
      if (!fragment) {
        throw new Error(`merge-pages: fragment ${source} has no body for ${target}`);
      }
      sections.push(`    <section id="${ids[index]}" class="merged-section">\n${fragment}\n    </section>`);
      // The retired HTML no longer exists in the source or copy list, but a
      // stale build directory may still hold it. Never leave it deployable.
      const deployedSource = path.join(distDir, source);
      if (fs.existsSync(deployedSource)) {
        fs.rmSync(deployedSource, { force: true });
        removed += 1;
      }
    });
    if (sections.length) {
      html = html.replace(/<\/main>/, `${sections.join('\n')}\n  </main>`);
      write(targetFile, html);
      merged += sections.length;
    }
  }

  const allPages = path.join(distDir, 'all-pages.html');
  if (fs.existsSync(allPages)) {
    fs.rmSync(allPages, { force: true });
    removed += 1;
  }

  // Rewrite links in every remaining page and in the agent-facing text.
  for (const file of walkHtml(distDir)) {
    const before = read(file);
    const after = rewriteLinks(before);
    if (after !== before) write(file, after);
  }
  for (const name of ['llms.txt', 'robots.txt']) {
    const file = path.join(distDir, name);
    if (!fs.existsSync(file)) continue;
    const before = read(file);
    const after = rewriteLinks(before);
    if (after !== before) write(file, after);
  }

  const sitemapRemoved = pruneSitemap(distDir);
  return { merged, removed, sitemapRemoved };
}
