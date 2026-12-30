import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { auditSeo } from '../tools/qa/seo-audit.mjs';
import { checkAssetBudget } from '../tools/qa/asset-budget.mjs';

const snippetPage = (title, description, ogDescription = '') => `<!doctype html><html><head><title>${title}</title>` +
  `<meta name="description" content="${description}">` +
  (ogDescription ? `<meta property="og:description" content="${ogDescription}">` : '') +
  `<link rel="canonical" href="https://example.com/${encodeURIComponent(title)}">` +
  `<meta name="robots" content="index,follow"></head><body>${'copy '.repeat(120)}</body></html>`;

test('the built pages pass the SEO invariants', () => {
  assert.ok(fs.existsSync('.pages-dist'), 'run npm run build first');
  const { failures, warnings } = auditSeo();
  assert.deepEqual(failures, []);
  assert.deepEqual(warnings.filter((warning) => /title is \d+ chars/.test(warning)), []);
  assert.deepEqual(warnings.filter((warning) => /description is \d+ chars/.test(warning)), []);
});

test('every built page description is 45 to 155 characters', () => {
  // A search result shows about 155 characters of a description, and a
  // description under 45 wastes the snippet. The audit warns outside this
  // range; this test fails the build, so a page cannot drift back over it.
  assert.ok(fs.existsSync('.pages-dist'), 'run npm run build first');
  const offenders = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(file);
        continue;
      }
      if (!entry.name.endsWith('.html')) continue;
      const html = fs.readFileSync(file, 'utf8');
      const description = (html.match(/<meta name="description" content="([^"]*)"/i) || [])[1];
      if (description == null) {
        offenders.push(`${file}: missing description`);
      } else if (description.length < 45 || description.length > 155) {
        offenders.push(`${file}: description is ${description.length} characters`);
      }
    }
  };
  walk('.pages-dist');
  assert.deepEqual(offenders, []);
});

test('the audit catches frozen dates, copied descriptions and copied archives', () => {
  // The built-tree test above only proves the current pages pass. These
  // fixtures prove the guards would fail the regressions they exist for: a
  // "today" title whose description freezes a file date, two archive pages
  // that share one description apart from the office name, and two titles that
  // open with the same five words.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seo-audit-'));
  try {
    fs.writeFileSync(path.join(dir, 'today.html'), snippetPage(
      'Ireland visa decisions today',
      'Checked 6 December 2026, with the newest counts.',
    ));
    fs.writeFileSync(path.join(dir, 'a.html'), snippetPage(
      'Abu Dhabi report archive',
      'Dated Abu Dhabi Ireland visa decision reports with report dates, counts, approval rates, checksums and official source links.',
    ));
    fs.writeFileSync(path.join(dir, 'b.html'), snippetPage(
      'Abuja report archive',
      'Dated Abuja Ireland visa decision reports with report dates, counts, approval rates, checksums and official source links.',
    ));
    fs.writeFileSync(path.join(dir, 'c.html'), snippetPage(
      'New Delhi Ireland Visa Decisions — Counts',
      'Daily approved and refused counts for New Delhi.',
    ));
    fs.writeFileSync(path.join(dir, 'd.html'), snippetPage(
      'New Delhi Ireland Visa Decisions — Office',
      'The New Delhi office page with the newest file.',
    ));
    const archiveLinks = Array.from({ length: 12 }, (_, index) =>
      `<a href="/reports/new-delhi/2026-11-${String(index + 1).padStart(2, '0')}">report</a>`).join('');
    fs.writeFileSync(path.join(dir, 'g.html'), snippetPage(
      'New Delhi date archive A',
      'First list of the New Delhi files.',
    ).replace('</body>', `${archiveLinks}</body>`));
    fs.writeFileSync(path.join(dir, 'h.html'), snippetPage(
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

test('the recency guard reads the date formats the site emits', () => {
  // Office titles use the compact "3 Dec 2026" and the monthly report uses
  // "December 2026"; both are fixed build-time dates and must fail under a
  // recency promise. "Decisions 2026" is copy the tracker writes, not a date,
  // and must stay clean: a prefix match would read its "Dec" as December.
  // Titles and descriptions are deliberately distinct so no other guard fires
  // and each page's failure set can be asserted exactly.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seo-audit-dates-'));
  const cases = [
    {
      file: 'compact-description.html',
      title: 'Ireland visa decisions today — compact description',
      description: 'Latest official file: 3 Dec 2026, with the newest approved and refused counts.',
      expected: { claimField: 'title', word: 'today', field: 'description', date: '3 Dec 2026' },
    },
    {
      file: 'month-description.html',
      title: 'Monthly Irish visa decisions today',
      description: 'December 2026 decisions across all six offices, with approved and refused counts.',
      expected: { claimField: 'title', word: 'today', field: 'description', date: 'December 2026' },
    },
    {
      // Office pages put the compact date in the title itself, so a guard that
      // only scans descriptions must fail here too.
      file: 'compact-title.html',
      title: 'Irish visa decisions today — file dated 3 Dec 2026',
      description: 'Latest approved and refused counts for all six offices with a number search.',
      expected: { claimField: 'title', word: 'today', field: 'title', date: '3 Dec 2026' },
    },
    {
      // The guard covers all six snippet fields; OG copy is an emitted snippet
      // too, so a date hiding there must fail under the same promise.
      file: 'compact-og.html',
      title: 'Visa decisions today — compact OG edition',
      description: 'Approved and refused totals for every office, plus a number lookup.',
      ogDescription: 'Newest official file dated 3 Dec 2026, with approved and refused totals.',
      expected: { claimField: 'title', word: 'today', field: 'og:description', date: '3 Dec 2026' },
    },
    {
      file: 'decisions-2026.html',
      title: 'Ireland visa decisions today — decisions phrase',
      description: 'Decisions 2026 for all six offices with approved and refused counts and a number search.',
      expected: null,
    },
  ];
  try {
    for (const fixture of cases) {
      fs.writeFileSync(path.join(dir, fixture.file), snippetPage(
        fixture.title, fixture.description, fixture.ogDescription,
      ));
    }
    const { failures } = auditSeo(dir);
    for (const fixture of cases) {
      if (!fixture.expected) continue;
      const { claimField, word, field, date } = fixture.expected;
      assert.deepEqual(
        failures.filter((failure) => failure.startsWith(`${fixture.file}:`)),
        [`${fixture.file}: ${claimField} promises "${word}" but ${field} carries the fixed date "${date}"`],
        failures.join('\n'),
      );
    }
    assert.deepEqual(
      failures.filter((failure) => failure.startsWith('decisions-2026.html:')),
      [],
      failures.join('\n'),
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the homepage title and description answer the decision queries', () => {
  // The three decision queries need plain words for weekly Irish visa
  // decisions, per office, from official published data. The title and
  // description keep the real New Delhi counts and fixed dates, stay inside
  // the length a result snippet can show, and keep the not-an-approval-rate
  // note. Read the data from the same manifest the build reads, so a new
  // official file does not look like a regression.
  const manifest = JSON.parse(fs.readFileSync('data/data_manifest.json', 'utf8'));
  const newDelhi = manifest.offices.find((office) => office.slug === 'new-delhi');
  assert.ok(newDelhi, 'data_manifest.json must contain New Delhi');
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const compact = (iso) => {
    const [year, month, day] = String(iso).slice(0, 10).split('-');
    return `${Number(day)} ${months[Number(month) - 1]} ${year}`;
  };
  const longDate = new Intl.DateTimeFormat('en-IE', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  }).format(new Date(`${newDelhi.report_date}T00:00:00Z`));
  const count = Number(newDelhi.decisions).toLocaleString('en-IE');
  const approved = Number(newDelhi.approved).toLocaleString('en-IE');
  const refused = Number(newDelhi.refused).toLocaleString('en-IE');
  const freshness = JSON.parse(fs.readFileSync('data/freshness.json', 'utf8'));
  const currentDate = String(freshness.as_of || freshness.generated_at).slice(0, 10);
  const html = fs.readFileSync('.pages-dist/index.html', 'utf8');
  const title = (html.match(/<title>([\s\S]*?)<\/title>/i) || [])[1];
  const description = (html.match(/<meta name="description" content="([^"]*)"/i) || [])[1];
  assert.ok(title, 'homepage needs a title');
  assert.ok(description, 'homepage needs a description');
  assert.equal(title, `Ireland visa decisions: ${count} New Delhi, ${compact(newDelhi.report_date)}`);
  assert.equal(description, `Ireland visa decisions by office: ${count} New Delhi on ${longDate}, ${approved} approved, ${refused} refused. Checked ${compact(currentDate)}. Not an approval rate.`);
  assert.match(title, /^Ireland visa decisions:/);
  assert.match(title, /New Delhi, \d{1,2} [A-Z][a-z]{2} \d{4}$/);
  assert.match(description, /^Ireland visa decisions by office:/);
  assert.match(description, /Not an approval rate\./);
  assert.match(html, /<h1 data-home-headline>See if your Irish visa decision is published<\/h1>/);
  assert.match(html, /<p class="static-lede" data-home-lede>[\s\S]*Ireland visa decisions today, \d{1,2} [A-Z][a-z]+ \d{4}\.[\s\S]*Ireland visa decisions from/);
  assert.ok(title.length <= 60, `title is ${title.length} chars`);
  assert.ok(description.length <= 155, `description is ${description.length} chars`);
});

test('the homepage snippet keeps real counts, office names and fixed dates', () => {
  // The snippet carries fixed publication and checked dates, so it must not
  // also promise "today" or "this week"; that would read stale as soon as the
  // index serves the page a day later. The real counts, office names and
  // dates stay as the substance behind the query wording.
  const html = fs.readFileSync('.pages-dist/index.html', 'utf8');
  const title = (html.match(/<title>([\s\S]*?)<\/title>/i) || [])[1];
  const description = (html.match(/<meta name="description" content="([^"]*)"/i) || [])[1];
  assert.match(title, /^Ireland visa decisions: [\d,]+ New Delhi, \d{1,2} [A-Z][a-z]{2} \d{4}$/);
  assert.match(description, /^Ireland visa decisions by office: [\d,]+ New Delhi on \d{1,2} [A-Z][a-z]+ \d{4}, [\d,]+ approved, [\d,]+ refused\. Checked \d{1,2} [A-Z][a-z]{2} \d{4}\. Not an approval rate\.$/);
  assert.match(description, /Not an approval rate\./);
  assert.doesNotMatch(title, /\b(today|this week)\b/i);
  assert.doesNotMatch(description, /\b(today|this week)\b/i);
  assert.doesNotMatch(description, /checked every weekday/);
  assert.doesNotMatch(description, /\b\d{4}-\d{2}-\d{2}\b/);
  // The body line under the "Today" title must not date the build either: it
  // names the newest official publication, which stays true until a newer file
  // lands, instead of an "As of <build day>" sentence that rots overnight.
  const newestLine = (html.match(/<p[^>]*data-newest-publication-line[^>]*>([\s\S]*?)<\/p>/) || [])[1] || '';
  assert.match(newestLine, /Newest official publications?: /);
  assert.match(newestLine, /The tracker checks every weekday\./);
  assert.doesNotMatch(newestLine, /As of \d/);
  assert.doesNotMatch(newestLine, /\b\d{4}-\d{2}-\d{2}\b/);
  assert.equal(
    (newestLine.match(/\b\d{1,2} [A-Z][a-z]+ \d{4}\b/g) || []).length,
    1,
    `the line names one publication date: ${newestLine}`,
  );
  // The adjacent freshness line must not forecast a fixed date under "Today".
  assert.match(html, /New Delhi publishes each Tuesday and Thursday, around 11:00 IST\./);
  assert.doesNotMatch(html, /Next expected New Delhi update: \d{1,2} [A-Z][a-z]+ \d{4}/);
});

test('the date archive carries the current date, both phrases and the checked time', () => {
  const freshness = JSON.parse(fs.readFileSync('data/freshness.json', 'utf8'));
  const asOf = String(freshness.as_of || freshness.generated_at).slice(0, 10);
  const shortAsOf = new Intl.DateTimeFormat('en-IE', {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
  }).format(new Date(`${asOf}T00:00:00Z`));
  const longAsOf = new Intl.DateTimeFormat('en-IE', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  }).format(new Date(`${asOf}T00:00:00Z`));
  const html = fs.readFileSync('.pages-dist/decisions.html', 'utf8');
  const title = (html.match(/<title>([\s\S]*?)<\/title>/i) || [])[1];
  assert.ok(title.includes(`Ireland visa decisions by date — ${shortAsOf}`), title);
  assert.match(html, new RegExp(`Ireland visa decisions today, ${longAsOf.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:`));
  assert.match(html, /<h1>Ireland visa decisions today and by date — \d{1,2} [A-Z][a-z]+ \d{4}<\/h1>/);
  assert.match(html, /Ireland visa decisions today, \d{1,2} [A-Z][a-z]+ \d{4}:/);
  assert.match(html, /data-page-updated><strong>Last updated:<\/strong> <time datetime="\d{4}-\d{2}-\d{2}">/);
  assert.match(html, /<strong>Last checked:<\/strong> <time datetime="[^"]+"/);
  for (const href of ['/india-visa-decisions', '/nigeria-visa-decisions', '/beijing-visa-decisions', '/dublin-visa-decisions']) {
    assert.ok(html.includes(`href="${href}"`), `decisions page is missing ${href}`);
  }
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
