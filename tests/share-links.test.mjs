import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

import { OFFICES } from '../shared/offices.js';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const DIST = path.resolve(ROOT, process.env.SITE_HTML_BASE || '.pages-dist');

const COUNTRY_FILES = [
  'india-visa-decisions.html',
  'bangladesh-visa-decisions.html',
  'pakistan-visa-decisions.html',
  'nepal-visa-decisions.html',
  'sri-lanka-visa-decisions.html',
  'nigeria-visa-decisions.html',
  'south-africa-visa-decisions.html',
];

function decodeHtml(value) {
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

function read(relative) {
  const file = path.join(DIST, relative);
  assert.ok(existsSync(file), `missing ${relative} under ${DIST}; run npm run build first`);
  return readFileSync(file, 'utf8');
}

function targetFiles() {
  const dailyDir = path.join(DIST, 'decisions');
  const archiveDir = path.join(DIST, 'visa-decisions-archive');
  const daily = ['decisions.html', ...readdirSync(dailyDir).filter((name) => name.endsWith('.html')).sort()
    .map((name) => `decisions/${name}`)];
  const archive = ['visa-decisions-archive.html'];
  for (const child of readdirSync(archiveDir).sort()) {
    const childPath = path.join(archiveDir, child);
    if (child.endsWith('.html')) {
      archive.push(`visa-decisions-archive/${child}`);
    } else {
      for (const name of readdirSync(childPath).filter((entry) => entry.endsWith('.html')).sort()) {
        archive.push(`visa-decisions-archive/${child}/${name}`);
      }
    }
  }
  return [
    'index.html',
    ...OFFICES.map((office) => office.page),
    ...COUNTRY_FILES,
    ...daily,
    ...archive,
  ];
}

test('share links carry the real page URL and title on every target page', () => {
  const files = targetFiles();
  assert.equal(new Set(files).size, files.length, 'target list has duplicates');
  for (const file of files) {
    const html = read(file);
    const canonical = decodeHtml(html.match(/<link rel="canonical" href="([^"]+)">/i)?.[1] || '');
    const title = decodeHtml(html.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || '').replace(/\s+/g, ' ').trim();
    const nav = html.match(/<nav class="share-links" data-share-links[\s\S]*?<\/nav>/i)?.[0];
    assert.ok(canonical && title, `${file}: missing canonical URL or title`);
    assert.ok(nav, `${file}: missing share links`);
    assert.ok(nav.includes(`data-copy-url="${canonical.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`), `${file}: copy link does not carry ${canonical}`);
    assert.match(nav, /data-copy-label="Copy link">Copy link<\/button>/, `${file}: missing plain copy-link button`);
    assert.equal((nav.match(/data-copy-status/g) || []).length, 1, `${file}: copy link needs one live status region`);
    assert.match(nav, /<span class="visually-hidden" data-copy-status role="status" aria-live="polite"><\/span>/, `${file}: copy status must be a polite live region`);

    const anchors = [...nav.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([^<]+)<\/a>/gi)]
      .map((match) => ({ tag: match[0], href: decodeHtml(match[1]), label: match[2] }));
    assert.deepEqual(anchors.map((item) => item.label), ['Telegram', 'X'], `${file}: share link labels`);
    for (const anchor of anchors) {
      assert.match(anchor.href, /^https:\/\//, `${file}: share link is not https`);
      assert.match(anchor.tag, /target="_blank"/, `${file}: ${anchor.label} does not open a new tab`);
      assert.match(anchor.tag, /rel="noopener noreferrer"/, `${file}: ${anchor.label} is missing rel safety`);
    }

    const telegram = new URL(anchors[0].href);
    assert.equal(telegram.origin, 'https://t.me', `${file}: Telegram host`);
    assert.equal(telegram.pathname, '/share/url', `${file}: Telegram share path`);
    assert.equal(telegram.searchParams.get('url'), canonical, `${file}: Telegram URL`);
    assert.equal(telegram.searchParams.get('text'), title, `${file}: Telegram title`);

    const x = new URL(anchors[1].href);
    assert.equal(x.origin, 'https://x.com', `${file}: X host`);
    assert.equal(x.pathname, '/intent/tweet', `${file}: X share path`);
    assert.equal(x.searchParams.get('url'), canonical, `${file}: X URL`);
    assert.equal(x.searchParams.get('text'), title, `${file}: X title`);
  }
});

test('share buttons keep a 44px minimum target width', () => {
  const css = readFileSync(path.join(ROOT, 'site-chrome.css'), 'utf8');
  assert.match(css, /\.share-links \.btn \{[^}]*min-width:\s*44px;/);
});

test('alert block shows the existing email option first and links to the Telegram channel', () => {
  const alertFiles = ['index.html', ...OFFICES.map((office) => office.page)];
  for (const file of alertFiles) {
    const html = read(file);
    const block = html.match(/<aside\b[^>]*\bdata-alert-optins\b[^>]*>[\s\S]*?<\/aside>/i)?.[0];
    assert.ok(block, `${file}: missing alert block`);
    assert.match(block, /<p id="alert-optins-title"><strong>How to get an alert when a new list drops<\/strong><\/p>/, `${file}: alert heading`);
    const emailAt = block.indexOf('<a href="/visa?tab=alerts">Alerts tab</a>');
    const channel = block.match(/<a\b[^>]*href="https:\/\/t\.me\/irishvisadecisions"[^>]*>Get decision updates on Telegram<\/a>/)?.[0] || '';
    assert.ok(emailAt > 0, `${file}: existing email option is missing`);
    assert.ok(channel, `${file}: channel line is missing the Telegram link`);
    assert.ok(block.indexOf(channel) > emailAt, `${file}: channel line must come after the email option`);
    assert.match(channel, /target="_blank"/, `${file}: channel link does not open a new tab`);
    assert.match(channel, /rel="noopener noreferrer"/, `${file}: channel link is missing rel safety`);
    assert.doesNotMatch(block, /whatsapp|wa\.me/i, `${file}: alert block contains a WhatsApp reference`);
    assert.doesNotMatch(block, /alerts? (?:are|is) sent/i, `${file}: alert copy claims alerts are sent`);
    assert.ok(html.includes('/scripts/public-channel.js'), `${file}: alert block needs public-channel.js`);
    assert.ok(html.includes('https://t.me/irishvisadecisions'), `${file}: page is missing the Telegram channel link`);
  }
  for (const file of targetFiles().filter((name) => !alertFiles.includes(name))) {
    assert.ok(!read(file).includes('data-alert-optins'), `${file}: alert block belongs only on home and office pages`);
  }
});

test('no built page carries a WhatsApp link', () => {
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name.endsWith('.html')) files.push(full);
    }
  };
  walk(DIST);
  assert.ok(files.length > 0, `no built HTML files under ${DIST}; run npm run build first`);
  const hits = [];
  for (const file of files) {
    const html = readFileSync(file, 'utf8');
    if (/whatsapp|wa\.me/i.test(html)) hits.push(path.relative(DIST, file));
  }
  assert.deepEqual(hits, [], 'WhatsApp references left in built HTML');
});

test('a configured channel URL makes the hidden channel line show from /api/config', async () => {
  const source = readFileSync(path.join(ROOT, 'scripts', 'public-channel.js'), 'utf8');
  async function run(config) {
    const opened = [];
    let clickHandler = null;
    const control = {
      hidden: true,
      getAttribute(name) { return name === 'data-public-channel' ? '' : null; },
      addEventListener(type, handler) { if (type === 'click') clickHandler = handler; },
    };
    const document = {
      querySelectorAll(selector) {
        return selector === '[data-public-channel]' ? [control] : [];
      },
    };
    const window = {
      open(...args) { opened.push(args); },
    };
    const context = {
      document,
      window,
      fetch: async () => ({ ok: true, json: async () => config }),
      Promise,
    };
    vm.runInNewContext(source, context);
    await new Promise((resolve) => setTimeout(resolve, 10));
    return { control, opened, click: () => clickHandler && clickHandler() };
  }

  const empty = await run({ telegram_channel_url: '' });
  assert.equal(empty.control.hidden, true, 'channel line must stay hidden when no URL is configured');
  empty.click();
  assert.deepEqual(empty.opened, [], 'hidden channel line must not open a URL');

  const configured = await run({ telegram_channel_url: 'https://t.me/configured_channel' });
  assert.equal(configured.control.hidden, false, 'configured channel URL must reveal the line');
  configured.click();
  assert.deepEqual(configured.opened, [['https://t.me/configured_channel', '_blank', 'noopener,noreferrer']]);

  const invalid = await run({ telegram_channel_url: 'not-a-real-url' });
  assert.equal(invalid.control.hidden, true, 'invalid channel URL must keep the line hidden');
});
