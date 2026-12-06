import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { auditSeo } from '../tools/seo-audit.mjs';
import { checkAssetBudget } from '../tools/asset-budget.mjs';

test('the built pages pass the SEO invariants', () => {
  assert.ok(fs.existsSync('.pages-dist'), 'run npm run build first');
  const { failures, warnings } = auditSeo();
  assert.deepEqual(failures, []);
  assert.deepEqual(warnings.filter((warning) => /title is \d+ chars/.test(warning)), []);
  assert.deepEqual(warnings.filter((warning) => /description is \d+ chars/.test(warning)), []);
});

test('the audit catches frozen dates, copied descriptions and copied archives', () => {
  // The built-tree test above only proves the current pages pass. These two
    // fixtures prove the guards would fail the regressions they exist for: a
  // "today" title whose description freezes a file date, two archive pages
  // that share one description apart from the office name, and two titles that
  // open with the same five words.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seo-audit-'));
  const page = (title, description) => `<!doctype html><html><head><title>${title}</title>` +
    `<meta name="description" content="${description}">` +
    `<link rel="canonical" href="https://example.com/${encodeURIComponent(title)}">` +
    `<meta name="robots" content="index,follow"></head><body>${'copy '.repeat(120)}</body></html>`;
  try {
    fs.writeFileSync(path.join(dir, 'today.html'), page(
      'Ireland visa decisions today',
      'Checked 6 December 2026, with the newest counts.',
    ));
    fs.writeFileSync(path.join(dir, 'a.html'), page(
      'Abu Dhabi report archive',
      'Dated Abu Dhabi Ireland visa decision reports with report dates, counts, approval rates, checksums and official source links.',
    ));
    fs.writeFileSync(path.join(dir, 'b.html'), page(
      'Abuja report archive',
      'Dated Abuja Ireland visa decision reports with report dates, counts, approval rates, checksums and official source links.',
    ));
    fs.writeFileSync(path.join(dir, 'c.html'), page(
      'New Delhi Ireland Visa Decisions — Counts',
      'Daily approved and refused counts for New Delhi.',
    ));
    fs.writeFileSync(path.join(dir, 'd.html'), page(
      'New Delhi Ireland Visa Decisions — Office',
      'The New Delhi office page with the newest file.',
    ));
    const archiveLinks = Array.from({ length: 12 }, (_, index) =>
      `<a href="/reports/new-delhi/2026-11-${String(index + 1).padStart(2, '0')}">report</a>`).join('');
    fs.writeFileSync(path.join(dir, 'g.html'), page(
      'New Delhi date archive A',
      'First list of the New Delhi files.',
    ).replace('</body>', `${archiveLinks}</body>`));
    fs.writeFileSync(path.join(dir, 'h.html'), page(
      'New Delhi date archive B',
      'Second list of the New Delhi files.',
    ).replace('</body>', `${archiveLinks}</body>`));
    const { failures } = auditSeo(dir);
    assert.ok(
      failures.some((failure) => /today\.html: title promises "today" but description carries the fixed date "6 December 2026"/.test(failure)),
      failures.join('\n'),
    );
    assert.ok(
      failures.some((failure) => /(?:a|b)\.html: description shares \d+ words with (?:a|b)\.html/.test(failure)),
      failures.join('\n'),
    );
    assert.ok(
      failures.some((failure) => /(?:c|d)\.html: title shares a five-word prefix with (?:c|d)\.html: "new delhi ireland visa decisions"/.test(failure)),
      failures.join('\n'),
    );
    assert.ok(
      failures.some((failure) => /(?:g|h)\.html: links 12 of 12 archived pages also linked by (?:g|h)\.html/.test(failure)),
      failures.join('\n'),
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the homepage snippet leads with what the head queries ask for', () => {
  // These six queries are the page's whole search business; the title and the
  // opening of the description must name the approved/refused lists and the
  // number search rather than a roll-call of offices, and stay inside the
  // length a result snippet can show.
  const html = fs.readFileSync('.pages-dist/index.html', 'utf8');
  const title = (html.match(/<title>([\s\S]*?)<\/title>/i) || [])[1];
  const description = (html.match(/<meta name="description" content="([^"]*)"/i) || [])[1];
  assert.equal(title, 'Ireland Visa Decisions Today — Approved and Refused Lists');
  assert.match(description, /^Ireland visa decisions for all six offices — approved and refused/);
  assert.match(description, /search by application number/);
  assert.ok(title.length <= 60, `title is ${title.length} chars`);
  assert.ok(description.length <= 160, `description is ${description.length} chars`);
});

test('the homepage freshness proof does not rot', () => {
  // The title promises "Today". A calendar date in the description is fixed at
  // build time, so it disagrees with that promise within days and the snippet
  // reads stale on the very query it targets. The proof has to be a cadence
  // claim, which stays true however long the result sits in an index, and the
  // decision count stays as the substance behind it.
  const html = fs.readFileSync('.pages-dist/index.html', 'utf8');
  const description = (html.match(/<meta name="description" content="([^"]*)"/i) || [])[1];
  assert.match(description, /New Delhi: [\d,]+ decisions, checked every weekday\./);
  assert.doesNotMatch(
    description,
    /\b\d{1,2} (January|February|March|April|May|June|July|August|September|October|November|December) \d{4}\b/,
  );
  assert.doesNotMatch(description, /\b\d{4}-\d{2}-\d{2}\b/);
});

test('the today page does not repeat the homepage snippet', () => {
  // Both pages answer "ireland visa decisions today". Two titles opening with
  // the same phrase split the click and let a crawler pick either, and two
  // descriptions repeating the same New Delhi count under different dates read
  // as a contradiction in one result list. The homepage keeps the lists and the
  // search; the dated page keeps what changed.
  const read = (html, pattern) => (html.match(pattern) || [])[1];
  const home = fs.readFileSync('.pages-dist/index.html', 'utf8');
  const today = fs.readFileSync('.pages-dist/irish-visa-decisions-today.html', 'utf8');
  const homeTitle = read(home, /<title>([\s\S]*?)<\/title>/i);
  const todayTitle = read(today, /<title>([\s\S]*?)<\/title>/i);
  const homeDescription = read(home, /<meta name="description" content="([^"]*)"/i);
  const todayDescription = read(today, /<meta name="description" content="([^"]*)"/i);
  assert.ok(todayTitle && homeTitle, 'both pages need a title');
  assert.doesNotMatch(todayTitle, /Ireland Visa Decisions Today/);
  assert.doesNotMatch(todayTitle, /\b\d{4}\b/, 'the title carries no build-time year');
  assert.notEqual(todayDescription, homeDescription);
  assert.doesNotMatch(todayDescription, /New Delhi: [\d,]+ decisions/);

  // The checked-in copy is refreshed by `npm run rebuild:pages`, so a generator
  // change leaves it serving the previous snippet until the next data run. Keep
  // the two in step, and keep the dated title out of the copy in the repo.
  const checkedIn = fs.readFileSync('irish-visa-decisions-today.html', 'utf8');
  const checkedInTitle = read(checkedIn, /<title>([\s\S]*?)<\/title>/i);
  assert.equal(checkedInTitle, todayTitle);
  assert.doesNotMatch(checkedInTitle, /\b\d{4}\b/);
  assert.equal(read(checkedIn, /<meta name="description" content="([^"]*)"/i), todayDescription);
});

test('every link to the change edition says what it shows', () => {
  // The page was linked as "Irish visa decisions today" from every office page,
  // the homepage and the reports. Its snippet now promises the newest file from
  // each office and the change against the previous one, so the labels a
  // crawler follows have to say the same thing - a "today" label also competes
  // with the homepage for the query that page owns.
  assert.ok(fs.existsSync('.pages-dist'), 'run npm run build first');
  const offenders = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(file);
      } else if (entry.name.endsWith('.html')) {
        const html = fs.readFileSync(file, 'utf8');
        for (const match of html.matchAll(/<a [^>]*href="\/irish-visa-decisions-today[^"]*"[^>]*>([^<]*)</g)) {
          if (/\btoday\b/i.test(match[1])) offenders.push(`${file}: ${match[1]}`);
        }
      }
    }
  };
  walk('.pages-dist');
  assert.deepEqual(offenders, []);
});

test('the daily page is linked as New Delhi counts, not as the date archive', () => {
  // /daily-summaries is New Delhi day-by-day counts. Labelling it "Ireland visa
  // decisions by date" told a crawler it was the all-office archive at
  // /decisions, so two pages were described with the same phrase.
  assert.ok(fs.existsSync('.pages-dist'), 'run npm run build first');
  const offenders = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(file);
      } else if (entry.name.endsWith('.html')) {
        const html = fs.readFileSync(file, 'utf8');
        for (const match of html.matchAll(/<a [^>]*href="\/daily-summaries[^"]*"[^>]*>([^<]*)</g)) {
          if (/Ireland visa decisions by date/i.test(match[1])) offenders.push(`${file}: ${match[1]}`);
        }
      }
    }
  };
  walk('.pages-dist');
  assert.deepEqual(offenders, []);
});

test('every hreflang annotation points at the page that carries it', () => {
  // An annotation that names another URL tells a crawler this page is a
  // duplicate of that URL, and Bing drops annotated URLs with no return link,
  // so an invalid cluster can cost a page its place in the index.
  assert.ok(fs.existsSync('.pages-dist'), 'run npm run build first');
  let checked = 0;
  for (const file of fs.readdirSync('.pages-dist').filter((name) => name.endsWith('.html'))) {
    const html = fs.readFileSync(path.join('.pages-dist', file), 'utf8');
    const annotations = [...html.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)"/gi)];
    if (!annotations.length) continue;
    const canonical = (html.match(/<link rel="canonical" href="([^"]+)"/i) || [])[1];
    assert.ok(canonical, `${file}: hreflang without a canonical`);
    for (const [tag, lang, href] of annotations) {
      checked += 1;
      assert.equal(href, canonical, `${file}: hreflang ${lang} names ${href}, not ${canonical}`);
    }
  }
  assert.ok(checked > 0, 'no hreflang annotation was found in the built pages');
});

test('the shared asset directories stay inside their byte budgets', () => {
  assert.ok(fs.existsSync('.pages-dist'), 'run npm run build first');
  for (const row of checkAssetBudget()) {
    assert.ok(row.ok, `${row.dir} is ${(row.bytes / 1024).toFixed(0)} KiB, budget ${row.maxKiB} KiB`);
  }
});
