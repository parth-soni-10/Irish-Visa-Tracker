#!/usr/bin/env node
/**
 * Six "when will I hear" pages, one per visa office.
 *
 * Each page answers four questions with the site's own records:
 *   1. what the office publishes as its usual time, and on what date;
 *   2. how that figure has moved in the tracker's history;
 *   3. how many decisions the office actually published in the latest four
 *      weeks, from the dated reports the site stores;
 *   4. what window a chosen application date gives, or a plain "no window"
 *      when the office publishes no average.
 *
 * The browser rule lives in scripts/estimate-rule.js and is shared with the
 * home watch panel. This generator must not do its own week arithmetic.
 *
 *   node tools/build/when-pages.mjs --write
 *   node tools/build/when-pages.mjs --check
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

import { writeFileIfChanged } from './write-json.mjs';
import { SITE_ORIGIN } from './site-config.mjs';
import { longDate } from '../data/freshness.mjs';
import { breadcrumbNav } from './breadcrumbs.mjs';
import { figureHistory, formatNumber, officeThroughput } from './when-data.mjs';
import { PAGES, splice } from './site-chrome.mjs';
import { fitDescription, fitTitle } from './serp-fit.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SITE = SITE_ORIGIN;

function readJsonAt(root, relative) {
  return JSON.parse(fs.readFileSync(path.join(root, relative), 'utf8'));
}

export function loadWhenData(assetsRoot = ROOT) {
  const root = path.resolve(assetsRoot || ROOT);
  return {
    figures: readJsonAt(root, 'data/processing-times.json'),
    reports: readJsonAt(root, 'data/reports/index.json').offices || {},
  };
}

const DEFAULT_DATA = loadWhenData(ROOT);
const DAY = 86400000;

// The visa type names come from the shared browser rule, so the select on each
// page cannot drift from the rule that reads it.
const ruleSandbox = { window: {} };
vm.runInNewContext(
  fs.readFileSync(path.join(ROOT, 'scripts', 'estimate-rule.js'), 'utf8'),
  ruleSandbox,
  { filename: 'scripts/estimate-rule.js' }
);
const VISA_OPTIONS = ruleSandbox.window.EstimateRule.visaTypes();

const COPY = {
  'new-delhi': {
    lede: 'New Delhi publishes usual processing times for each visa category. See the official Visit time, the newest published decisions, and the window for the date you sent your documents. It does not promise a decision date.',
    publishedDate: '2026-09-17',
    publishedNote: 'The New Delhi timeframes table is dated 17 September 2026. The office page was updated on 5 November 2026.',
  },
  beijing: {
    lede: 'Beijing publishes its usual processing time in working days. See the official Visit time, the newest published decisions, and the window for the date you sent your documents.',
  },
  'abu-dhabi': {
    lede: 'Abu Dhabi publishes a usual processing time for a Tourist visa in its weekly reports. See that figure, the decisions published in the last four weeks, and the window for the date you sent your documents.',
  },
  abuja: {
    lede: 'Abuja publishes weekly decisions but no average processing time. This page shows how many decisions the office published in the last four weeks. It does not invent a window.',
  },
  ankara: {
    lede: 'Ankara publishes usual processing times for each category in its weekly reports. See the official Visit time, the decisions published in the last four weeks, and the window for the date you sent your documents.',
  },
  dublin: {
    lede: 'Dublin publishes queue dates and a Tuesday decision list, not an average in weeks. This page shows the newest Tuesday output. It does not make up a window.',
  },
};

const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const esc = (value) => String(value == null ? '' : value).replace(/[&<>"]/g, (char) => HTML_ESCAPES[char]);


function routeFor(slug) {
  return `/when-will-i-hear-${slug}`;
}

function fileFor(slug) {
  return `when-will-i-hear-${slug}.html`;
}

function titleFor(slug, data = DEFAULT_DATA) {
  const line = `${data.figures.offices[slug].name} visa: when will I hear about my application?`;
  return fitTitle([line, 'When will I hear about my visa application?']);
}

function subheadFor(slug, data = DEFAULT_DATA) {
  const office = data.figures.offices[slug];
  if (!office.reference) {
    return 'No official average. The office’s real output, and why no window is shown.';
  }
  return `Official ${office.reference.category} time: ${office.reference.text}. The office’s real output and the window for your date.`;
}

export function descriptionFor(slug, throughput, data = DEFAULT_DATA) {
  const office = data.figures.offices[slug];
  if (!office) return 'See the official processing time and published decisions for this office. Not a guarantee.';
  const name = office.name;
  const hasCount = Boolean(throughput && Number.isFinite(throughput.count) && (throughput.available || slug === 'dublin'));
  const count = hasCount ? formatNumber(throughput.count) : '';
  if (!office.reference) {
    if (slug === 'dublin') {
      if (hasCount) {
        return fitDescription([
          `Dublin publishes no average time in weeks. See the queue, the ${count} decisions in the newest Tuesday file, ${formatNumber(throughput.stored)} stored rows, and why no window is shown.`,
          `Dublin publishes no average time in weeks. See the queue, the ${count} decisions in the newest Tuesday file, and why no window is shown.`,
          `Dublin publishes no average time in weeks. See the newest Tuesday file and why no window is shown.`,
        ]);
      }
      return 'Dublin publishes no average time in weeks. See the queue, the newest Tuesday file and why no window is shown.';
    }
    if (hasCount) {
      return fitDescription([
        `Abuja publishes no average processing time. Its latest dated reports list ${count} decisions in the last four weeks; see why no window is shown.`,
        `Abuja publishes no average processing time. Its latest reports list ${count} decisions in the last four weeks; see why no window is shown.`,
        `Abuja publishes no average processing time. See its latest dated reports and why no window is shown.`,
      ]);
    }
    return 'Abuja publishes no average processing time. See its latest dated reports and why no window is shown.';
  }
  const sourceDate = longDate(office.source_updated || data.figures.checked);
  const reference = `${office.reference.text} for a ${office.reference.category} visa`;
  const candidates = [];
  const fallbacks = [
    `See the official ${name} processing time and published decisions. Not a guarantee.`,
  ];
  if (hasCount) {
    if (slug === 'new-delhi') {
      candidates.push(
        `New Delhi publishes 6-8 weeks for a Visit visa. Its official page was updated ${sourceDate}; the tracker counts ${count} new rows and gives a window from your date.`,
        `New Delhi publishes 6-8 weeks for a Visit visa. Official page updated ${sourceDate}; tracker counts ${count} new rows and gives a window from your date.`,
        `New Delhi publishes ${reference}. Official page updated ${sourceDate}; tracker counts ${count} new rows and gives a window from your date.`,
        `New Delhi publishes ${reference}. Official page updated ${sourceDate}; tracker counts ${count} new rows.`,
        `New Delhi publishes ${reference}. The tracker counts ${count} new rows and gives a window from your date.`,
        `New Delhi publishes ${reference}. See the official time and the window from your date.`,
      );
    } else if (slug === 'beijing') {
      candidates.push(
        `Beijing publishes 20 working days for a Visit visa. Its ${sourceDate} page, ${count} net new rows and a date calculator answer when you may hear.`,
        `Beijing publishes ${reference}. Its ${sourceDate} page lists ${count} net new rows and a date calculator answers when you may hear.`,
        `Beijing publishes ${reference}. The tracker counts ${count} net new rows in its latest files.`,
        `Beijing publishes ${reference}. See the official time and the window from your date.`,
      );
    } else if (slug === 'abu-dhabi') {
      candidates.push(
        `Abu Dhabi publishes 6-8 weeks for a Tourist visa. See ${count} decisions across its last four weekly reports and a window counted from your posting date.`,
        `Abu Dhabi publishes ${reference}. See ${count} decisions across its last four weekly reports and a window from your posting date.`,
        `Abu Dhabi publishes ${reference}. See ${count} decisions in its latest reports and the window from your posting date.`,
        `Abu Dhabi publishes ${reference}. See the official time and the window from your date.`,
      );
    } else if (slug === 'ankara') {
      candidates.push(
        `Ankara publishes 6-8 weeks for a Visit visa. Its last four weekly reports hold ${count} decisions; enter your posting date to see the published window.`,
        `Ankara publishes ${reference}. Its last four weekly reports hold ${count} decisions; enter your posting date to see the published window.`,
        `Ankara publishes ${reference}. Its latest reports hold ${count} decisions; enter your posting date to see the window.`,
        `Ankara publishes ${reference}. See the official time and the window from your date.`,
      );
    } else {
      candidates.push(
        `${name} publishes ${office.reference.text} for a ${office.reference.category.toLowerCase()} visa. See the ${sourceDate} source, ${count} decisions in the latest files, and the window from your date.`,
        `${name} publishes ${reference}. See the ${sourceDate} source, ${count} decisions in the latest files, and the window from your date.`,
        `${name} publishes ${reference}. The tracker counts ${count} decisions in the latest files.`,
        `${name} publishes ${reference}. See the official time and the window from your date.`,
      );
    }
    candidates.push(...fallbacks);
    return fitDescription(candidates);
  }
  if (slug === 'new-delhi' && sourceDate) {
    candidates.push(`New Delhi publishes ${reference}. Its official page was updated ${sourceDate}; see the official time and the published decisions.`);
  } else if (slug === 'beijing' && sourceDate) {
    candidates.push(`Beijing publishes ${reference}. Its official page was updated ${sourceDate}; see the official time and the published decisions.`);
  }
  candidates.push(
    `${name} publishes ${reference}. See the official time and the published decisions.`,
    `See the official ${name} processing time and published decisions. Not a guarantee.`,
  );
  return fitDescription(candidates);
}

function fact(label, value, note, extra = '') {
  return `<div class="when-fact">
          <span class="status-kicker">${esc(label)}</span>
          <strong>${value}</strong>
          <span>${note}</span>${extra}
        </div>`;
}

function throughputSection(slug, office, throughput) {
  const name = office.name;
  const end = throughput.endDate || '';
  const period = throughput.kind === 'weekly'
    ? `28 days to ${longDate(end)}`
    : throughput.kind === 'cumulative'
      ? (throughput.baselineDate
        ? (Math.round((Date.parse(end) - Date.parse(throughput.baselineDate)) / DAY) <= 28
          ? `28 days to ${longDate(end)}`
          : `${longDate(throughput.baselineDate)} to ${longDate(end)}`)
        : `To ${longDate(end)}`)
      : `Newest file, ${longDate(end)}`;
  const sourceLink = throughput.newestSource
    ? ` <a href="${esc(throughput.newestSource)}" target="_blank" rel="noopener noreferrer">Latest official file</a>.`
    : '';

  if (throughput.kind === 'newest') {
    return `<section id="throughput">
      <h2>What ${name} actually published</h2>
      <p class="small-note">From the office’s own dated files. This is published output, not an estimate for one application.</p>
      <div class="when-facts">
        ${fact('Newest Tuesday file', formatNumber(throughput.count), `Decisions in the ${longDate(throughput.newestDate)} file`)}
        ${fact('Stored list', formatNumber(throughput.stored), 'Decisions in the table the tracker holds')}
      </div>
      <p>${esc(throughput.reason.replace(/\d{4}-\d{2}-\d{2}/g, (date) => longDate(date)))}</p>
      <p class="small-note">Dublin does not publish a four-week total in this table. The page does not turn the newest file into one.${sourceLink}</p>
      <p><a href="/dublin-visa-decisions">Read the Dublin decision list</a> · <a href="/reports/dublin">Dublin report archive</a></p>
    </section>`;
  }

  if (!throughput.available) {
    return `<section id="throughput">
      <h2>What ${name} actually published</h2>
      <p><strong>The tracker cannot count four weeks of decisions for this office.</strong> ${esc(throughput.reason.replace(/\d{4}-\d{2}-\d{2}/g, (date) => longDate(date)))}</p>
      <p class="small-note">No number is filled in. A missing count is not zero.${sourceLink}</p>
      <p><a href="/${slug}-visa-decisions">Read the ${name} decision list</a></p>
    </section>`;
  }

  const countLabel = throughput.kind === 'weekly' ? 'Decisions published' : 'New decision rows';
  const countNote = throughput.kind === 'weekly'
    ? `Across ${throughput.reports} dated report${throughput.reports === 1 ? '' : 's'}`
    : 'Net new rows in the office’s cumulative files';
  const method = throughput.kind === 'weekly'
    ? `The tracker added up the decisions in the ${throughput.reports} report${throughput.reports === 1 ? '' : 's'} dated inside the 28 days to ${longDate(end)}. The reports cover separate periods, so the totals do not overlap.`
    : `The office republishes a cumulative list. The ${longDate(end)} file has ${formatNumber(throughput.latestCount)} rows; the ${longDate(throughput.baselineDate)} file had ${formatNumber(throughput.baselineCount)}. The difference is net new published rows, not a count of approvals alone.`;

  return `<section id="throughput">
      <h2>What ${name} actually published</h2>
      <p class="small-note">From the office’s own dated files. This is published output, not an estimate for one application.</p>
      <div class="when-facts">
        ${fact(countLabel, formatNumber(throughput.count), period)}
        ${fact('Newest file', `<time datetime="${esc(end)}">${longDate(end)}</time>`, 'Date of the newest dated file')}
      </div>
      <p>${method}</p>
      <p class="small-note">This count is decisions published, not a promise that a decision will arrive in four weeks.${sourceLink}</p>
      <p><a href="/${slug}-visa-decisions">Read the ${name} decision list</a> · <a href="/reports/${slug}">${name} report archive</a></p>
    </section>`;
}

function officialSection(slug, office, data = DEFAULT_DATA) {
  const name = office.name;
  const sourceDate = COPY[slug].publishedDate || office.source_updated || data.figures.checked;
  const publishedNote = COPY[slug].publishedNote
    ? `<p class="small-note">${esc(COPY[slug].publishedNote)}</p>`
    : '';
  const sourceLink = `<a href="${esc(office.source_url)}" target="_blank" rel="noopener noreferrer">official ${esc(name)} page</a>`;
  if (!office.reference) {
    const queue = office.queue_url
      ? ` For the official queue, <a href="${esc(office.queue_url)}" target="_blank" rel="noopener noreferrer">open the Dublin queue</a>.`
      : '';
    return `<section class="when-answer" aria-labelledby="official-title">
      <h2 id="official-title">No official average</h2>
      <p class="when-figure">No figure published<span> for ${esc(name)}</span></p>
      <p>${esc(office.note || `${name} does not publish an average processing time.`)}${queue}</p>
      <p class="small-note">The tracker checked the ${sourceLink} on <time datetime="${esc(data.figures.checked)}">${longDate(data.figures.checked)}</time>. No window is calculated from a figure that does not exist.</p>
    </section>`;
  }
  const conversion = slug === 'beijing'
    ? '<p class="small-note">The calculator counts 20 working days as 4 weeks, the same conversion the home watch panel uses.</p>'
    : '';
  return `<section class="when-answer" aria-labelledby="official-title">
      <h2 id="official-title">The official published time</h2>
      <p class="when-figure">${esc(office.reference.text)}<span> for a ${esc(office.reference.category)} visa</span></p>
      <p>Published on the office’s own page on <time datetime="${esc(sourceDate)}">${longDate(sourceDate)}</time>. Source: ${sourceLink}.</p>
      <p class="small-note">This is the usual processing time, not a guarantee. Pick another visa type to see its own published time. Other categories are listed further down.</p>
      ${publishedNote}
      ${conversion}
    </section>`;
}

function communitySection(slug, office) {
  const category = office.reference ? office.reference.category : '';
  return `<section id="community" class="when-community" data-community-wait data-office="${esc(slug)}" data-category="${esc(category)}">
      <div class="when-community-head">
        <h2>What people shared</h2>
        <button type="button" class="when-community-retry" data-community-retry disabled>Checking…</button>
      </div>
      <p class="small-note">Anonymous shares from applicants. They are not the official time.</p>
      <div class="when-community-body" data-community-body aria-live="polite" aria-busy="true">
        <p class="visually-hidden" role="status">Checking what people shared…</p>
        <div class="skel-wrap" aria-hidden="true"><div class="skel skel-row skel-w70"></div><div class="skel skel-row skel-w55"></div><div class="skel skel-row skel-w65"></div></div>
      </div>
      <noscript><p class="small-note">Shared figures need JavaScript. The official time above does not.</p></noscript>
    </section>`;
}

function windowSection(slug, office, data = DEFAULT_DATA) {
  const name = office.name;
  const inputId = `when-date-${slug}`;
  const visaId = `when-visa-${slug}`;
  const visaOptions = VISA_OPTIONS
    .map((type) => `<option value="${esc(type.key)}">${esc(type.label)}</option>`)
    .join('\n            ');
  const initial = office.reference
    ? `<p><strong>Pick your visa type, then a date.</strong></p><p class="when-result-note">${esc(name)} publishes ${esc(office.reference.text)} for ${esc(office.reference.category)} applications. Other visa types use their own published figure.</p>`
    : `<p><strong>Pick a date.</strong></p><p class="when-result-note">${esc(name)} publishes no official average, so no window can be shown for any visa type. The page will show the office’s real output instead.</p>`;
  return `    <section id="window">
      <h2>If you sent your documents on a date</h2>
      <form class="office-search when-form" data-when-form novalidate>
        <label for="${visaId}">Visa type</label>
        <div class="office-search-row">
          <select id="${visaId}" name="visaType" data-when-visa required>
            <option value="">Select visa type</option>
            ${visaOptions}
          </select>
        </div>
        <label for="${inputId}">Date you sent your documents</label>
        <div class="office-search-row">
          <input id="${inputId}" name="applied" type="date" min="2020-01-01" max="${esc(data.figures.checked)}" required>
          <button class="btn primary" type="submit">Show my window</button>
        </div>
        <p class="small-note">Use the date on your receipt or acknowledgement, not the date you attended a VFS centre.</p>
      </form>
      <div class="when-result" data-when-result role="status" aria-live="polite">${initial}</div>
      <noscript><p class="small-note">JavaScript is needed for the date window. The official figure and the four-week count above do not need it.</p></noscript>
      <p class="small-note">Where the number comes from: ${office.reference
        ? `the official ${esc(name)} page, which publishes ${esc(office.reference.text)} for a ${esc(office.reference.category.toLowerCase())} visa. The page counts whole weeks from your date.`
        : `the tracker’s own dated files, because ${esc(name)} publishes no average. The page does not make up a window.`}</p>
    </section>`;
}

function historySection(office, history, data = DEFAULT_DATA) {
  if (!office.reference) {
    return `<section id="history">
      <h2>How the figure has changed</h2>
      <p><strong>No figure to list.</strong> ${esc(office.name)} publishes no average processing time, so there is no official figure to chart. The four-week output above is the real record.</p>
    </section>`;
  }
  const rows = history.map((row) => `<tr>
            <td><time datetime="${esc(String(row.recorded_at || '').slice(0, 10))}">${longDate(String(row.recorded_at || '').slice(0, 10))}</time></td>
            <td>${esc(row.text)}</td>
            <td>${esc(row.category || office.reference.category)}</td>
            <td>${row.source_updated ? `<time datetime="${esc(String(row.source_updated).slice(0, 10))}">${longDate(String(row.source_updated).slice(0, 10))}</time>` : 'Not stated'}</td>
          </tr>`).join('\n');
  const first = history.length === 1;
  return `<section id="history">
      <h2>How the figure has changed</h2>
      <p>${first
        ? `The tracker began keeping this figure on ${longDate(String(history[0].recorded_at || data.figures.checked))}. This is its first record, so no change has been recorded yet.`
        : 'Each row is a date the tracker recorded a new published figure.'} The official page date is the date shown on the office’s own page; it is not the date the tracker checked it.</p>
      <div class="table-wrap" role="region" aria-label="${esc(office.name)} published figure history" tabindex="0">
        <table class="office-table">
          <caption>${esc(office.reference.category)} time recorded by the tracker, newest first</caption>
          <thead><tr><th scope="col">Recorded</th><th scope="col">Published figure</th><th scope="col">Category</th><th scope="col">Official page updated</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <p class="small-note">A new row is added only when the published figure changes. The old rows stay, with their dates. This page does not backfill a figure the tracker never recorded.</p>
    </section>`;
}

function categoriesSection(office, sourceDate, data = DEFAULT_DATA) {
  if (!Array.isArray(office.categories) || !office.categories.length) return '';
  const rows = office.categories.map((row) => `<tr><th scope="row">${esc(row.name)}</th><td>${esc(row.text)}</td></tr>`).join('\n');
  return `<section id="categories">
      <h2>Official times by visa category</h2>
      <div class="table-wrap" role="region" aria-label="${esc(office.name)} official times by category" tabindex="0">
        <table class="office-table">
          <caption>Official usual first-instance times from the table dated ${longDate(sourceDate)}</caption>
          <thead><tr><th scope="col">Visa category</th><th scope="col">Usual processing time</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <p class="small-note">These are usual processing times, not guarantees. They exclude VFS appointment waits, document transit and return delivery. Read your decision letter for the route that applies to you.</p>
    </section>`;
}

function limitsSection(slug, office) {
  const name = office.name;
  return `<section>
      <h2>What this page cannot tell you</h2>
      <ul>
        <li><strong>It cannot see your application.</strong> The tracker reads published files; it has no access to your passport, your file or the office’s internal queue.</li>
        <li><strong>A missing number is not a refusal.</strong> A decision may not be published yet, or your file may be with another office.</li>
        <li><strong>A window is not a promise.</strong> ${office.reference
          ? `The official ${esc(office.reference.text)} figure is an average. Your case can take longer.`
          : `${esc(name)} publishes no average, so this page does not show a window.`}</li>
      </ul>
      <p class="small-note">Search the <a href="/${slug}-visa-decisions">${esc(name)} decision list</a> · <a href="/visa?tab=search&amp;office=${slug}">check an application number</a> · <a href="/help">help</a> · <a href="/about#method">method and sources</a>.</p>
    </section>`;
}

function nav(slug, name) {
  return `<nav class="page-nav" aria-label="Related pages"><strong>Next:</strong> <a href="/${slug}-visa-decisions">${esc(name)} visa decisions</a> · <a href="/visa-processing-times">all processing times</a> · <a href="/when-are-visa-decisions-published">when decisions are published</a> · <a href="/find-my-office">find my office</a></nav>`;
}

function schemaFor(slug, office, title, description, data = DEFAULT_DATA) {
  const route = routeFor(slug);
  return JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebPage',
        '@id': `${SITE}${route}#webpage`,
        url: `${SITE}${route}`,
        name: title,
        description,
        inLanguage: 'en',
        isPartOf: { '@id': `${SITE}/#website` },
        about: { '@type': 'GovernmentOffice', name: `Embassy of Ireland, ${office.name}` },
        dateModified: data.figures.checked,
        breadcrumb: { '@id': `${SITE}${route}#breadcrumb` },
      },
      {
        '@type': 'BreadcrumbList',
        '@id': `${SITE}${route}#breadcrumb`,
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Tracker', item: `${SITE}/` },
          { '@type': 'ListItem', position: 2, name: 'Visa offices', item: `${SITE}/` },
          { '@type': 'ListItem', position: 3, name: `${office.name} visa decisions`, item: `${SITE}/${slug}-visa-decisions` },
          { '@type': 'ListItem', position: 4, name: 'When will I hear', item: `${SITE}${route}` },
        ],
      },
    ],
  }, null, 2);
}

function render(slug, options = {}) {
  const data = options.data || DEFAULT_DATA;
  const office = data.figures.offices[slug];
  if (!office) throw new Error(`when-pages: no processing-time record for ${slug}`);
  const copy = COPY[slug];
  if (!copy) throw new Error(`when-pages: no copy for ${slug}`);
  const history = figureHistory(office);
  const throughput = officeThroughput(slug, data.reports[slug]);
  const title = titleFor(slug, data);
  const description = descriptionFor(slug, throughput, data);
  const route = routeFor(slug);
  const sourceDate = COPY[slug].publishedDate || office.source_updated || data.figures.checked;
  const payload = {
    slug,
    name: office.name,
    reference: office.reference,
    categories: office.categories || [],
    sourceUrl: office.source_url,
    throughputCount: throughput.count != null ? throughput.count : null,
    throughputStored: throughput.kind === 'newest' ? throughput.stored : null,
    throughputPeriod: throughput.kind === 'weekly'
      ? `28 days to ${longDate(throughput.end)}`
      : throughput.baselineDate
        ? `${longDate(throughput.baselineDate)} to ${longDate(throughput.end)}`
        : `the file dated ${longDate(throughput.end)}`,
    throughputKind: throughput.kind,
  };

  const raw = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(description)}">
  <link rel="canonical" href="${SITE}${route}">
  <link rel="manifest" href="/manifest.json">
  <link rel="describedby" href="/llms.txt" type="text/plain">
  <meta name="theme-color" content="#ffffff">
  <meta property="og:type" content="article">
  <meta property="og:title" content="${esc(title)}">
  <meta property="og:description" content="${esc(description)}">
  <meta property="og:url" content="${SITE}${route}">
  <meta property="og:image" content="${SITE}/assets/social/office-${slug}.png">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="${esc(office.name)} published Irish visa processing time">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${esc(title)}">
  <meta name="twitter:description" content="${esc(description)}">
  <meta name="twitter:image" content="${SITE}/assets/social/office-${slug}.png">
  <meta name="twitter:image:alt" content="${esc(office.name)} published Irish visa processing time">
  <link rel="icon" href="/icon.svg" type="image/svg+xml">
  <link rel="apple-touch-icon" href="/apple-touch-icon.png">
  <link rel="stylesheet" href="/pages.css">
  <link rel="stylesheet" href="/site-chrome.css">
  <link rel="stylesheet" href="/styles/blueprint.css">
  <script type="application/ld+json">
${schemaFor(slug, office, title, description, data)}
  </script>
</head>
<body>
  <!-- site-chrome:start -->
  <!-- site-chrome:end -->
  <main id="main-content" tabindex="-1" class="page when-page">
    ${breadcrumbNav([
      { name: 'Home', href: '/' },
      { name: 'Visa offices', href: '/' },
      { name: `${office.name} visa decisions`, href: `/${slug}-visa-decisions` },
      { name: 'When will I hear' },
    ])}
    <h1>When will I hear about my ${esc(office.name)} visa application?</h1>
    <p class="page-subhead">${esc(subheadFor(slug, data))}</p>
    <p class="page-meta">Independent and unofficial &bull; Not immigration advice &bull; By <a href="/about">Parth Soni</a> &bull; Last reviewed: <time datetime="${esc(data.figures.checked)}">${longDate(data.figures.checked)}</time></p>
    <p class="page-lede">${copy.lede}</p>

    ${officialSection(slug, office, data)}
    ${communitySection(slug, office)}
    ${windowSection(slug, office, data)}
    ${throughputSection(slug, office, throughput)}
    ${historySection(office, history, data)}
    ${categoriesSection(office, sourceDate, data)}
    ${limitsSection(slug, office)}
    ${nav(slug, office.name)}
  </main>
  <!-- site-footer:start -->
  <!-- site-footer:end -->
  <script type="application/json" id="when-office">${JSON.stringify(payload).replace(/</g, '\\u003c')}</script>
  <script src="/scripts/estimate-rule.js" defer></script>
  <script src="/scripts/when-will-i-hear.js" defer></script>
  <script src="/site-chrome.js" defer></script>
  <script src="/scripts/time-mode.js" defer></script>
</body>
</html>
`.replace(/[ \t]+$/gm, '');

  const page = PAGES.find((entry) => entry.file === fileFor(slug));
  if (!page) throw new Error(`when-pages: ${fileFor(slug)} is not registered in site-chrome.mjs`);
  return splice(raw, page);
}

const WHEN_NAMES = {
  'new-delhi': 'New Delhi',
  beijing: 'Beijing',
  'abu-dhabi': 'Abu Dhabi',
  abuja: 'Abuja',
  ankara: 'Ankara',
  dublin: 'Dublin',
};

function replaceWhenSeo(html, slug) {
  const name = WHEN_NAMES[slug] || 'Visa office';
  const title = fitTitle([`${name} visa: when will I hear about my application?`, 'When will I hear about my visa application?']);
  const description = 'See the official processing time and published decisions for this office. Not a guarantee.';
  return html
    .replace(/<title>[\s\S]*?<\/title>/i, `<title>${esc(title)}</title>`)
    .replace(/(<meta name="description" content=")[^"]*(")/i, `$1${esc(description)}$2`)
    .replace(/(<meta property="og:title" content=")[^"]*(")/i, `$1${esc(title)}$2`)
    .replace(/(<meta property="og:description" content=")[^"]*(")/i, `$1${esc(description)}$2`)
    .replace(/(<meta name="twitter:title" content=")[^"]*(")/i, `$1${esc(title)}$2`)
    .replace(/(<meta name="twitter:description" content=")[^"]*(")/i, `$1${esc(description)}$2`);
}

/** Generate the six when-will pages from the data root into a dist or source tree. */
export function buildWhenPages(options = {}) {
  const assetsRoot = path.resolve(options.assetsRootDir || ROOT);
  const outDir = path.resolve(options.outDir || options.distDir || ROOT);
  const writeSource = Boolean(options.writeSource);
  let data = null;
  try {
    data = loadWhenData(assetsRoot);
  } catch (error) {
    console.warn(`When pages: data missing (${error.message}); keeping neutral titles and descriptions.`);
  }
  let pages = 0;
  const missing = [];
  for (const slug of Object.keys(COPY)) {
    const file = path.join(outDir, fileFor(slug));
    let next;
    try {
      if (!data) throw new Error('no when-page data');
      next = render(slug, { data });
    } catch (error) {
      if (!fs.existsSync(file)) {
        missing.push(slug);
        continue;
      }
      console.warn(`When pages: ${slug} fallback (${error.message}).`);
      next = replaceWhenSeo(fs.readFileSync(file, 'utf8'), slug);
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (writeSource) writeFileIfChanged(file, next);
    else fs.writeFileSync(file, next);
    pages += 1;
  }
  return { pages, missing };
}

function main() {
  const write = process.argv.includes('--write');
  const data = loadWhenData(ROOT);
  let changed = 0;
  let checked = 0;
  for (const slug of Object.keys(COPY)) {
    const file = path.join(ROOT, fileFor(slug));
    const next = render(slug, { data });
    const existing = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    checked += 1;
    if (next !== existing) {
      changed += 1;
      if (write) writeFileIfChanged(file, next);
    }
  }
  if (write) console.log(`When pages written: ${changed} of ${checked}.`);
  else if (changed) {
    console.error(`When pages are stale: ${changed} of ${checked}. Run node tools/build/when-pages.mjs --write.`);
    process.exitCode = 1;
  } else console.log(`When pages are in sync: ${checked}.`);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
