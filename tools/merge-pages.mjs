/**
 * Consolidate retired pages into one surviving page at build time.
 *
 * The generators still produce the individual pages (their bodies are the
 * content fragments), but they are no longer registered, linked or listed in
 * the sitemap. This step appends each source body as a section of the target,
 * demotes its headings so the page keeps one h1, strips the redundant page
 * navigation, deletes the retired file from the deployed tree and removes its
 * URL from the sitemap. A source marked `pointer` is not merged: the target
 * gets a short section that links to the source’s own 200 page, for content
 * that already lives on a canonical URL.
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
];

const read = (file) => fs.readFileSync(file, 'utf8');
const write = (file, value) => fs.writeFileSync(file, value);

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
    .replace(/<nav class="breadcrumbs"[\s\S]*?<\/nav>\s*/g, '')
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
    const pattern = new RegExp(`${from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`, 'g');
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

export function mergePages(distDir = path.join(ROOT, '.pages-dist')) {
  let merged = 0;
  let removed = 0;

  for (const { target, sources, ids, pointer } of MERGES) {
    const targetFile = path.join(distDir, target);
    if (!fs.existsSync(targetFile)) continue;
    let html = read(targetFile);
    const sections = [];
    sources.forEach((source, index) => {
      const sourceFile = path.join(distDir, source);
      if (!fs.existsSync(sourceFile)) return;
      if (pointer) {
        sections.push(pointerSection(ids[index], pointer));
        return;
      }
      const fragment = demoteHeadings(stripPageNav(mainInner(read(sourceFile)))).trim();
      if (!fragment) return;
      sections.push(`    <section id="${ids[index]}" class="merged-section">\n${fragment}\n    </section>`);
      fs.rmSync(sourceFile, { force: true });
      removed += 1;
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
