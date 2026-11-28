/**
 * Move the shared content-page cover into the built HTML.
 *
 * site-chrome.js used to wrap the heading and lede after paint, which moved
 * every following element and charged the page about 0.13 CLS. The wrapper is
 * presentation only: the same elements remain in the same reading order, and a
 * page without JavaScript still gets it. site-chrome.js already skips a page
 * that has `.bp-page-cover`, so the browser enhancement becomes a no-op.
 */

import fs from 'node:fs';
import path from 'node:path';

const TOPLINE =
  '<div class="bp-cover-topline"><span>Irish Visa Decision Tracker</span>' +
  '<span>Public record</span><span>Independent and unofficial</span></div>';

const MAIN_OPEN = /<main\b[^>]*\bclass="[^"]*\b(?:page|wrap)\b[^"]*"[^>]*>/i;

function findClose(html, tag, from) {
  const close = `</${tag}>`;
  const index = html.indexOf(close, from);
  return index === -1 ? -1 : index + close.length;
}

/**
 * Wrap the first heading through the first `.page-lede` (or `.note` on the
 * monthly report) in the existing cover markup.
 *
 * @param {string} html
 * @returns {{ html: string, wrapped: boolean, reason?: string }}
 */
export function wrapPageCoverHtml(html) {
  if (typeof html !== 'string' || !html) return { html, wrapped: false, reason: 'empty' };

  const main = MAIN_OPEN.exec(html);
  if (!main) return { html, wrapped: false, reason: 'no-main' };

  const mainOpenEnd = main.index + main[0].length;
  const mainClose = html.indexOf('</main>', mainOpenEnd);
  if (mainClose === -1) return { html, wrapped: false, reason: 'no-main-close' };

  const existing = html.slice(mainOpenEnd, mainClose);
  if (existing.includes('bp-page-cover')) {
    return { html, wrapped: false, reason: 'already-wrapped' };
  }

  const h1Start = html.indexOf('<h1', mainOpenEnd);
  if (h1Start === -1 || h1Start > mainClose) {
    return { html, wrapped: false, reason: 'no-heading' };
  }
  const h1End = findClose(html, 'h1', h1Start);
  if (h1End === -1 || h1End > mainClose) {
    return { html, wrapped: false, reason: 'no-heading-close' };
  }

  const mainClass = (main[0].match(/\bclass="([^"]*)"/i) || [])[1] || '';
  const endClass = /\bwrap\b/.test(mainClass) ? 'note' : 'page-lede';
  const endPattern = new RegExp(
    `<p\\b[^>]*\\bclass="[^"]*\\b${endClass}\\b[^"]*"[^>]*>`,
    'i'
  );
  const endMatch = endPattern.exec(html.slice(h1End, mainClose));
  const endStart = endMatch ? h1End + endMatch.index : h1End;
  const endClose = endMatch ? findClose(html, 'p', endStart) : h1End;
  if (endClose === -1 || endClose > mainClose) {
    return { html, wrapped: false, reason: 'no-cover-end' };
  }

  const withOpen =
    html.slice(0, mainOpenEnd) +
    '<div class="bp-page-cover" data-bp-cover>' +
    TOPLINE +
    html.slice(mainOpenEnd, endClose);
  const wrapped = withOpen + '</div>' + html.slice(endClose);
  return { html: wrapped, wrapped: true };
}

function walkHtml(dir, visit) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkHtml(full, visit);
    } else if (entry.isFile() && entry.name.endsWith('.html')) {
      visit(full);
    }
  }
}

/**
 * Wrap every content page in a built tree. Generated pages are written by
 * several builders, so this runs once after all of them have finished.
 *
 * @param {string} dir
 * @returns {{ pages: number, wrapped: number }}
 */
export function wrapPageCoversInDir(dir) {
  let pages = 0;
  let wrapped = 0;
  walkHtml(dir, (file) => {
    pages++;
    const html = fs.readFileSync(file, 'utf8');
    const result = wrapPageCoverHtml(html);
    if (result.wrapped) {
      fs.writeFileSync(file, result.html);
      wrapped++;
    }
  });
  return { pages, wrapped };
}
