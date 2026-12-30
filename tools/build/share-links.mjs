#!/usr/bin/env node
/**
 * Build-time share links and alert opt-in blocks.
 *
 * Share links use each page's own canonical URL and <title> so WhatsApp,
 * Telegram, X and the copy-link button all point at the real page. The alert
 * block sits near the top of the home page and each office page. Its channel
 * line stays hidden until the existing deployment config value
 * TELEGRAM_CHANNEL_URL is set: /api/config exposes that URL and
 * public-channel.js reveals the [data-public-channel] control. No channel URL
 * is stored in this repository.
 *
 *   node tools/build/share-links.mjs --write   # refresh checked-in pages
 *   node tools/build/share-links.mjs           # update .pages-dist
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { OFFICES } from '../../shared/offices.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export const COUNTRY_FILES = Object.freeze([
  'india-visa-decisions.html',
  'bangladesh-visa-decisions.html',
  'pakistan-visa-decisions.html',
  'nepal-visa-decisions.html',
  'sri-lanka-visa-decisions.html',
  'nigeria-visa-decisions.html',
  'south-africa-visa-decisions.html',
]);

const COUNTRY_ROUTES = new Set(COUNTRY_FILES.map((file) => `/${file.replace(/\.html$/, '')}`));
const OFFICE_ROUTES = new Set(OFFICES.map((office) => office.route));

const ALERT_RE = /[ \t]*<aside\b[^>]*\bdata-alert-optins\b[^>]*>[\s\S]*?<\/aside>\r?\n?/g;
const CHANNELS_RE = /[ \t]*<p\b[^>]*\bclass="[^"]*\bhome-channels\b[^"]*"[^>]*>[\s\S]*?<\/p>\r?\n?/g;
const SHARE_RE = /[ \t]*<nav\b[^>]*\bdata-share-links\b[^>]*>[\s\S]*?<\/nav>\r?\n?/g;

function esc(value) {
  return String(value == null ? '' : value).replace(/[&<>"]/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
  }[char]));
}

function decodeEntities(value) {
  return String(value || '').replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (match, entity) => {
    const lower = entity.toLowerCase();
    if (lower === 'amp') return '&';
    if (lower === 'lt') return '<';
    if (lower === 'gt') return '>';
    if (lower === 'quot') return '"';
    if (lower === 'apos') return "'";
    if (lower === 'nbsp') return ' ';
    const code = lower.startsWith('#x') ? parseInt(lower.slice(2), 16) : parseInt(lower.slice(1), 10);
    return Number.isFinite(code) ? String.fromCodePoint(code) : match;
  });
}

export function pageKind(route) {
  if (route === '/') return 'home';
  if (OFFICE_ROUTES.has(route)) return 'office';
  if (COUNTRY_ROUTES.has(route)) return 'country';
  if (route === '/decisions' || /^\/decisions\/\d{4}-\d{2}-\d{2}$/.test(route)) return 'daily';
  if (route === '/visa-decisions-archive' || /^\/visa-decisions-archive\/(month|week)\//.test(route)) return 'archive';
  return null;
}

export function shareLinksMarkup({ title, url }) {
  const text = String(title || '').trim();
  const pageUrl = String(url || '').trim();
  const whatsapp = `https://wa.me/?text=${encodeURIComponent(`${text} ${pageUrl}`)}`;
  const telegram = `https://t.me/share/url?url=${encodeURIComponent(pageUrl)}&text=${encodeURIComponent(text)}`;
  const x = `https://x.com/intent/tweet?url=${encodeURIComponent(pageUrl)}&text=${encodeURIComponent(text)}`;
  return `<nav class="share-links" data-share-links aria-label="Share this page">
  <span class="share-links-label">Share this page</span>
  <a class="btn" href="${esc(whatsapp)}" target="_blank" rel="noopener noreferrer">WhatsApp</a>
  <a class="btn" href="${esc(telegram)}" target="_blank" rel="noopener noreferrer">Telegram</a>
  <a class="btn" href="${esc(x)}" target="_blank" rel="noopener noreferrer">X</a>
  <button type="button" class="btn" data-copy-url="${esc(pageUrl)}" data-copy-label="Copy link">Copy link</button>
  <span class="visually-hidden" data-copy-status role="status" aria-live="polite"></span>
</nav>`;
}

export function alertBlockMarkup() {
  return `<aside class="office-search alert-optins" data-alert-optins aria-labelledby="alert-optins-title">
  <p id="alert-optins-title"><strong>How to get an alert when a new list drops</strong></p>
  <p><strong>Existing email option:</strong> open the <a href="/visa?tab=alerts">Alerts tab</a> to set up an email alert for your application number.</p>
  <p><button type="button" class="btn secondary" data-public-channel hidden>Follow on WhatsApp or Telegram</button></p>
</aside>`;
}

export function homeChannelsMarkup() {
  return `<p class="share-links home-channels"><span>Follow <strong>Irish Visa Decision Tracker</strong> on <a href="https://t.me/irishvisadecisions" target="_blank" rel="noopener noreferrer">Telegram</a> or <a href="https://whatsapp.com/channel/0029VbA8vDb3AzNN5tf21v2b" target="_blank" rel="noopener noreferrer">WhatsApp</a>.</span></p>`;
}

function targetFiles(targetDir) {
  const files = [];
  const add = (relative) => {
    if (fs.existsSync(path.join(targetDir, relative))) files.push(relative);
  };
  add('index.html');
  for (const office of OFFICES) add(office.page);
  for (const file of COUNTRY_FILES) add(file);
  add('decisions.html');
  const decisionsDir = path.join(targetDir, 'decisions');
  if (fs.existsSync(decisionsDir)) {
    for (const name of fs.readdirSync(decisionsDir).sort()) {
      if (name.endsWith('.html')) add(path.posix.join('decisions', name));
    }
  }
  add('visa-decisions-archive.html');
  const archiveDir = path.join(targetDir, 'visa-decisions-archive');
  if (fs.existsSync(archiveDir)) {
    for (const name of fs.readdirSync(archiveDir).sort()) {
      if (name.endsWith('.html')) add(`visa-decisions-archive/${name}`);
    }
    for (const child of fs.readdirSync(archiveDir).sort()) {
      const childDir = path.join(archiveDir, child);
      if (!fs.statSync(childDir).isDirectory()) continue;
      for (const name of fs.readdirSync(childDir).sort()) {
        if (name.endsWith('.html')) add(`visa-decisions-archive/${child}/${name}`);
      }
    }
  }
  return files;
}

function insertAfter(html, pattern, markup, label) {
  if (!pattern.test(html)) throw new Error(`share-links: no anchor found for ${label}`);
  return html.replace(pattern, (match) => `${match}\n${markup}`);
}

function ensureChannelScript(html) {
  if (html.includes('/scripts/public-channel.js')) return html;
  if (!html.includes('</body>')) throw new Error('share-links: page has no closing body tag');
  return html.replace('</body>', '  <script src="/scripts/public-channel.js" defer></script>\n</body>');
}

/**
 * Update every target page in targetDir. Existing blocks are replaced, so the
 * command is safe to run more than once.
 */
export function applyShareLinks(options = {}) {
  const assetsRoot = path.resolve(options.assetsRootDir || ROOT);
  const writeSource = Boolean(options.writeSource);
  const targetDir = writeSource ? assetsRoot : path.resolve(options.distDir || path.join(ROOT, '.pages-dist'));
  const files = targetFiles(targetDir);
  let pages = 0;
  let alerts = 0;
  for (const relative of files) {
    const file = path.join(targetDir, relative);
    let html = fs.readFileSync(file, 'utf8');
    const route = '/' + relative.replace(/(^|\/)index\.html$/, '').replace(/\.html$/, '');
    const canonical = html.match(/<link rel="canonical" href="([^"]+)">/i)?.[1] || '';
    const rawTitle = html.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || '';
    if (!canonical || !rawTitle) continue;
    const url = new URL(canonical).href;
    const routePath = new URL(url).pathname.replace(/\/$/, '') || '/';
    const kind = pageKind(routePath);
    if (!kind) continue;
    const title = decodeEntities(rawTitle).replace(/\s+/g, ' ').trim();

    html = html.replace(ALERT_RE, '').replace(SHARE_RE, '').replace(CHANNELS_RE, '');
    const share = shareLinksMarkup({ title, url });
    if (kind === 'home') {
      const fallbackAt = html.indexOf('<article class="static-fallback"');
      if (fallbackAt < 0) throw new Error('share-links: home page has no static fallback anchor');
      const closeAt = html.lastIndexOf('</div>', fallbackAt);
      if (closeAt < 0) throw new Error('share-links: home page has no hero closing div');
      const alert = alertBlockMarkup();
      const channels = homeChannelsMarkup();
      const block = `${alert}\n${share}\n${channels}`.split('\n').map((line) => `      ${line}`).join('\n');
      html = `${html.slice(0, closeAt)}${block}\n${html.slice(closeAt)}`;
      html = ensureChannelScript(html);
      alerts += 1;
    } else if (kind === 'office') {
      const alert = alertBlockMarkup();
      const block = `${alert}\n${share}`.split('\n').map((line) => `    ${line}`).join('\n');
      html = insertAfter(html, /(<p class="office-top-freshness"[^>]*>[\s\S]*?<\/p>)/, block, relative);
      html = ensureChannelScript(html);
      alerts += 1;
    } else {
      const anchored = /(<p class="page-lede"[^>]*>[\s\S]*?<\/p>)/.test(html)
        ? /(<p class="page-lede"[^>]*>[\s\S]*?<\/p>)/
        : /(<p class="page-meta"[^>]*>[\s\S]*?<\/p>)/.test(html)
          ? /(<p class="page-meta"[^>]*>[\s\S]*?<\/p>)/
          : /(<h1\b[^>]*>[\s\S]*?<\/h1>)/;
      const block = share.split('\n').map((line) => `    ${line}`).join('\n');
      html = insertAfter(html, anchored, block, relative);
    }
    fs.writeFileSync(file, html);
    pages += 1;
  }
  return { targetDir, pages, alerts };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const writeSource = process.argv.includes('--write');
  const result = applyShareLinks({ writeSource });
  console.log(`Share links ${writeSource ? 'written' : 'built'}: ${result.pages} page(s), ${result.alerts} alert block(s).`);
}
