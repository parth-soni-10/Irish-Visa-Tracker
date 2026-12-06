import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

// The consolidations are applied by tools/merge-pages.mjs during the build, so
// these assertions read the deployed tree rather than the source fragments.
const ROOT = path.dirname(fileURLToPath(new URL('../package.json', import.meta.url)));
const DIST = path.isAbsolute(process.env.SITE_HTML_BASE || '')
  ? process.env.SITE_HTML_BASE
  : path.resolve(ROOT, process.env.SITE_HTML_BASE || '.pages-dist');

const page = (file) => readFileSync(path.join(DIST, file), 'utf8');
const retired = [
  'all-pages.html', 'after-approval.html', 'after-refusal.html',
  'new-delhi-or-dublin.html', 'vfs-reference-vs-application-number.html',
  'agent-widget.html', 'press.html', 'whats-new.html',
  'refusal-reasons/new-delhi.html', 'refusal-reasons/beijing.html',
  'refusal-reasons/abu-dhabi.html', 'refusal-reasons/abuja.html',
  'refusal-reasons/ankara.html', 'refusal-reasons/dublin.html',
  'seasonal/january-intake.html', 'seasonal/summer-work-permits.html',
  'seasonal/autumn-intake.html', 'seasonal/holiday-season.html',
];

test('the retired pages are not deployed', () => {
  for (const file of retired) {
    assert.equal(existsSync(path.join(DIST, file)), false, `${file} is still deployed`);
  }
});

test('each surviving page carries the merged sections', () => {
  const sections = {
    'approved-or-refused.html': ['after-approval', 'after-refusal'],
    'help.html': ['new-delhi-or-dublin', 'vfs-reference-vs-application-number'],
    'embed.html': ['agent-widget'],
    'refusal-reasons.html': ['new-delhi', 'beijing', 'abu-dhabi', 'abuja', 'ankara', 'dublin'],
    'seasonal.html': ['january-intake', 'summer-work-permits', 'autumn-intake', 'holiday-season'],
    'data.html': ['study'],
    'about.html': ['press', 'whats-new'],
  };
  for (const [file, ids] of Object.entries(sections)) {
    const html = page(file);
    for (const id of ids) {
      assert.ok(html.includes(`id="${id}"`), `${file} is missing #${id}`);
    }
    assert.equal((html.match(/<h1[\s>]/g) || []).length, 1, `${file} should keep exactly one h1`);
  }
});

test('the data study serves on its own URL and keeps the /data#study anchor', () => {
  const html = page('data-study.html');
  assert.match(html, /<link rel="canonical" href="https:\/\/irishvisaupdatetracker\.pages\.dev\/data-study">/);
  assert.match(html, /<h1[^>]*>Irish visa approval rates by office<\/h1>/);
  // A 301 here put the redirect hop inside the page's field LCP.
  const router = readFileSync(path.resolve(ROOT, 'functions/_router.js'), 'utf8');
  assert.ok(!router.includes('"/data-study"'), '/data-study still has a router redirect');
  assert.ok(!router.includes('"/data-study.html"'), '/data-study.html still has a router redirect');
  const redirects = readFileSync(path.resolve(ROOT, '_redirects'), 'utf8');
  assert.doesNotMatch(redirects, /^\/data-study(?:\.html)? \/data#study/m);
  const sitemaps = readdirSync(DIST)
    .filter((name) => /^sitemap.*\.xml$/.test(name))
    .map((name) => page(name))
    .join('\n');
  assert.ok(sitemaps.includes('/data-study</loc>'), 'the sitemaps lost /data-study');
  const dataHtml = page('data.html');
  const studyStart = dataHtml.indexOf('<section id="study"');
  const studyEnd = dataHtml.indexOf('</section>', studyStart);
  assert.ok(studyStart !== -1 && studyEnd !== -1, 'data.html lost the #study section');
  const study = dataHtml.slice(studyStart, studyEnd);
  assert.ok(study.includes('href="/data-study"'), 'the #study section does not point at /data-study');
  assert.ok(study.length < 400, 'the #study section embeds the study body instead of pointing at it');
});

test('the sitemap and router no longer advertise the retired URLs', () => {
  const sitemap = page('sitemap.xml');
  for (const route of ['/all-pages', '/after-approval', '/data-study', '/press',
    '/whats-new', '/agent-widget', '/refusal-reasons/new-delhi', '/seasonal/january-intake']) {
    assert.ok(!sitemap.includes(`>${route}<`) && !new RegExp(`<loc>[^<]*${route}</loc>`).test(sitemap),
      `${route} is still in the sitemap`);
  }
  const router = readFileSync(path.resolve(ROOT, 'functions/_router.js'), 'utf8');
  for (const route of ['/all-pages', '/after-approval', '/press', '/agent-widget']) {
    assert.ok(router.includes(`["${route}", `), `${route} has no router redirect`);
  }
  const redirects = readFileSync(path.resolve(ROOT, '_redirects'), 'utf8');
  assert.match(redirects, /^\/all-pages \/ 301$/m);
});

test('office pages no longer repeat the related-pages block', () => {
  for (const slug of ['new-delhi', 'beijing', 'abu-dhabi', 'abuja', 'ankara', 'dublin']) {
    const html = page(`${slug}-visa-decisions.html`);
    assert.ok(!html.includes('aria-label="Related pages"'), `${slug} still has a related-pages block`);
    assert.ok(html.includes(`/reports/${slug}`), `${slug} lost its report archive link`);
    assert.ok(html.includes('href="/irish-visa-decisions-today"'), `${slug} lost its today link`);
  }
});
