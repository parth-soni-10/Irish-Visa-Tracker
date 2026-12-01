#!/usr/bin/env node
/**
 * Seasonal content pages — pre-written for known demand peaks.
 *
 *   node tools/seasonal-pages.mjs --write
 *   node tools/seasonal-pages.mjs --check
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SITE_ORIGIN } from './site-config.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = SITE_ORIGIN;

const SEASONAL_PAGES = [
  {
    slug: 'january-intake',
    title: 'January intake Ireland visa timeline — Irish Visa Decision Tracker',
    description: 'January intake visa decisions for Ireland: when to apply, current processing times, and what January applicants need to know.',
    h1: 'January intake: Ireland visa decisions timeline',
    subhead: 'What January applicants need to know about current processing times, decision patterns, and when to expect a decision.',
    season: 'January intake',
    months: ['January', 'February', 'March'],
    content: `
      <section>
        <h2>January intake overview</h2>
        <p>January is a major intake for Irish higher education. Study visa applications surge from October through December, with decisions peaking January–March. This page tracks the current state of play for January 2026 intake applicants.</p>
        <p class="small-note"><strong>Key dates:</strong> Most January-start courses require visa decisions by mid-January. Applications should be submitted by early November at the latest for standard processing.</p>
      </section>

      <section>
        <h2>Current processing snapshot (January 2026 intake)</h2>
        <div class="table-wrap" role="region" tabindex="0" aria-label="Study visa processing — January intake snapshot">
          <table class="office-table">
            <caption>Study visa processing — January intake snapshot</caption>
            <thead><tr><th>Office</th><th>Current median wait</th><th>75th percentile</th><th>Applications in pipeline</th><th>Notes</th></tr></thead>
            <tbody>
              <tr><td>New Delhi</td><td data-wt="new-delhi,study,median">—</td><td data-wt="new-delhi,study,p75">—</td><td data-wt="new-delhi,study,count">—</td><td>Study is the highest volume category</td></tr>
              <tr><td>Beijing</td><td data-wt="beijing,study,median">—</td><td data-wt="beijing,study,p75">—</td><td data-wt="beijing,study,count">—</td><td>Snapshot-based; check official page for newer file</td></tr>
              <tr><td>Abu Dhabi</td><td data-wt="abu-dhabi,study,median">—</td><td data-wt="abu-dhabi,study,p75">—</td><td data-wt="abu-dhabi,study,count">—</td><td>Weekly reports; search archive</td></tr>
              <tr><td>Abuja</td><td data-wt="abuja,study,median">—</td><td data-wt="abuja,study,p75">—</td><td data-wt="abuja,study,count">—</td><td>Weekly reports; check archive</td></tr>
              <tr><td>Ankara</td><td data-wt="ankara,study,median">—</td><td data-wt="ankara,study,p75">—</td><td data-wt="ankara,study,count">—</td><td>OCR extracted; verify against PDF</td></tr>
              <tr><td>Dublin</td><td data-wt="dublin,study,median">—</td><td data-wt="dublin,study,p75">—</td><td data-wt="dublin,study,count">—</td><td>Tuesday publications; join-family from Pakistan</td></tr>
            </tbody>
          </table>
        </div>
        <p class="small-note">Data from <a href="/wait-times">community wait times</a>. Medians and percentiles update as applicants submit their experiences.</p>
      </section>

      <section>
        <h2>January intake checklist</h2>
        <ul>
          <li><strong>Apply by early November</strong> for standard processing to reach a decision before January course start.</li>
          <li><strong>Priority/Express:</strong> Not available for Irish study visas. All applications join the same queue.</li>
          <li><strong>Financial evidence:</strong> Show 6 months of bank statements with sufficient closing balance for tuition + €7,000 living costs.</li>
          <li><strong>Medical insurance:</strong> Required at application (minimum €30,000 coverage for entire stay).</li>
          <li><strong>Accommodation:</strong> Provide proof of accommodation or university confirmation of on-campus housing.</li>
        </ul>
      </section>

      <section>
        <h2>If your decision is delayed</h2>
        <ul>
          <li>Check <a href="/wait-times">community wait times</a> to see if your wait is within the normal range.</li>
          <li>Set a free <a href="/?tracker=visa&tab=alerts">Telegram alert</a> for your application number.</li>
          <li>If beyond the 90th percentile for your office, consider a polite follow-up via the embassy contact channel (do not submit a new application).</li>
          <li>For courses starting imminently: contact your university's international office — they may have escalation channels.</li>
        </ul>
      </section>

      <section>
        <h2>Refusal patterns for January intake</h2>
        <p>January intake refusals most commonly cite:</p>
        <ul>
          <li><strong>FIN — Insufficient financial evidence:</strong> Funds not held for 28 days, or large unexplained deposits.</li>
          <li><strong>GEN — Genuineness of purpose:</strong> Course does not align with previous study/work, or career progression unclear.</li>
          <li><strong>ITN — Intention to leave:</strong> Weak ties to home country (no job, property, or family dependants).</li>
        </ul>
        <p>See the <a href="/refusal-reasons">refusal reason guides</a> for office-specific next steps.</p>
      </section>
    `,
  },
  {
    slug: 'summer-work-permits',
    title: 'Summer 2026 work permits Ireland — processing dates & decisions',
    description: 'Summer 2026 employment permits and work visas for Ireland: current processing dates, Stamp 1G queue, and community wait times.',
    h1: 'Summer 2026: Ireland work permits & employment visas',
    subhead: 'Processing dates for Stamp 1G, General Employment Permits, and Critical Skills. Community wait times and official queue positions.',
    season: 'Summer work permits',
    months: ['May', 'June', 'July', 'August'],
    content: `
      <section>
        <h2>Summer work permit season</h2>
        <p>Summer sees a spike in employment permit applications — new graduates on Stamp 1G, seasonal workers, and intra-company transfers. This page tracks the current processing state for summer 2026.</p>
      </section>

      <section>
        <h2>Stamp 1G processing queue (current)</h2>
        <div class="table-wrap" role="region" tabindex="0" aria-label="Stamp 1G — community reported processing dates">
          <table class="office-table">
            <caption>Stamp 1G — community reported processing dates</caption>
            <thead><tr><th>Metric</th><th>Value</th></tr></thead>
            <tbody>
              <tr><th>Current median processing date</th><td data-stamp="median">—</td></tr>
              <tr><th>75th percentile</th><td data-stamp="p75">—</td></tr>
              <tr><th>90th percentile</th><td data-stamp="p90">—</td></tr>
              <tr><th>Oldest pending application</th><td data-stamp="oldest">—</td></tr>
              <tr><th>Reports in last 30 days</th><td data-stamp="count">—</td></tr>
            </tbody>
          </table>
        </div>
        <p class="small-note">Data from <a href="/stamp-1g-processing-dates">Stamp 1G processing dates</a> and <a href="/wait-times">community wait times</a>.</p>
      </section>

      <section>
        <h2>Employment permit categories — summer 2026</h2>
        <ul>
          <li><strong>Critical Skills Employment Permit:</strong> For roles on the Critical Skills Occupations List. Current processing: <a href="/employment-permit-processing-dates">see official queue</a>.</li>
          <li><strong>General Employment Permit:</strong> For roles not on the Critical Skills list, labour market test required. Longer queue typical in summer.</li>
          <li><strong>Intra-Company Transfer:</strong> For multinational transfers. Separate queue, typically faster.</li>
          <li><strong>Reactivation Employment Permit:</strong> For former permit holders returning to Ireland.</li>
        </ul>
      </section>

      <section>
        <h2>Summer application tips</h2>
        <ul>
          <li><strong>Apply early:</strong> Summer volume adds 2–4 weeks to standard processing. Submit by April for June starts.</li>
          <li><strong>Labour market test:</strong> General permits require 28-day advertising. Factor this in before permit application.</li>
          <li><strong>Stamp 1G graduates:</strong> You have 24 months from graduation to secure a Critical Skills role. Track the queue at <a href="/stamp-1g-processing-dates">Stamp 1G processing dates</a>.</li>
          <li><strong>Employer obligations:</strong> Employer must be registered with DETE and tax-compliant. Check <a href="https://enterprise.gov.ie">enterprise.gov.ie</a>.</li>
        </ul>
      </section>
    `,
  },
  {
    slug: 'autumn-intake',
    title: 'Autumn 2026 intake Ireland visa decisions — September/October start',
    description: 'Autumn 2026 intake visa timeline for Ireland: September/October course starts, current processing times, and decision tracking.',
    h1: 'Autumn 2026 intake: Ireland visa decisions timeline',
    subhead: 'September and October course starts — when to apply, current processing times, and decision tracking for autumn intake.',
    season: 'Autumn intake',
    months: ['September', 'October', 'November'],
    content: `
      <section>
        <h2>Autumn intake overview</h2>
        <p>Autumn (September/October) is the largest intake for Irish universities. Study visa applications peak April–July, with decisions rolling out June–September. This page tracks the current state for autumn 2026.</p>
      </section>

      <section>
        <h2>Autumn 2026 timeline</h2>
        <div class="table-wrap" role="region" tabindex="0" aria-label="Key dates for autumn 2026 intake">
          <table class="office-table">
            <caption>Key dates for autumn 2026 intake</caption>
            <thead><tr><th>Milestone</th><th>Recommended date</th><th>Notes</th></tr></thead>
            <tbody>
              <tr><th>CAO offers / unconditional offers</th><td>Late August</td><td>Visa application needs unconditional offer</td></tr>
              <tr><th>Ideal visa submission</th><td>Early July</td><td>Allows 8–10 weeks for standard processing</td></tr>
              <tr><th>Latest safe submission</th><td>Early August</td><td>Risky for standard; consider if course starts October</td></tr>
              <tr><th>Decision expected</th><td>Late August – mid September</td><td>Aligns with course registration deadlines</td></tr>
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <h2>Current autumn wait times</h2>
        <div class="table-wrap" role="region" tabindex="0" aria-label="Study visa wait times — autumn intake snapshot">
          <table class="office-table">
            <caption>Study visa wait times — autumn intake snapshot</caption>
            <thead><tr><th>Office</th><th>Median wait</th><th>75th pctile</th><th>90th pctile</th><th>Reports</th></tr></thead>
            <tbody>
              <tr><td>New Delhi</td><td data-wt="new-delhi,study,median">—</td><td data-wt="new-delhi,study,p75">—</td><td data-wt="new-delhi,study,p90">—</td><td data-wt="new-delhi,study,count">—</td></tr>
              <tr><td>Beijing</td><td data-wt="beijing,study,median">—</td><td data-wt="beijing,study,p75">—</td><td data-wt="beijing,study,p90">—</td><td data-wt="beijing,study,count">—</td></tr>
              <tr><td>Abu Dhabi</td><td data-wt="abu-dhabi,study,median">—</td><td data-wt="abu-dhabi,study,p75">—</td><td data-wt="abu-dhabi,study,p90">—</td><td data-wt="abu-dhabi,study,count">—</td></tr>
              <tr><td>Abuja</td><td data-wt="abuja,study,median">—</td><td data-wt="abuja,study,p75">—</td><td data-wt="abuja,study,p90">—</td><td data-wt="abuja,study,count">—</td></tr>
              <tr><td>Ankara</td><td data-wt="ankara,study,median">—</td><td data-wt="ankara,study,p75">—</td><td data-wt="ankara,study,p90">—</td><td data-wt="ankara,study,count">—</td></tr>
              <tr><td>Dublin</td><td data-wt="dublin,study,median">—</td><td data-wt="dublin,study,p75">—</td><td data-wt="dublin,study,p90">—</td><td data-wt="dublin,study,count">—</td></tr>
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <h2>If you miss the deadline</h2>
        <ul>
          <li>Some universities accept late enrolment (check with international office).</li>
          <li>Defer to January intake — visa application can be reused if within validity.</li>
          <li>Consider online start with campus arrival in January.</li>
        </ul>
      </section>
    `,
  },
  {
    slug: 'holiday-season',
    title: 'Holiday season 2026/27 — Ireland visa office closures & delays',
    description: 'Christmas/New Year 2026–27 office closures for Irish visa offices. When decisions pause, when they resume, and how to plan around the holiday gap.',
    h1: 'Holiday season 2026/27: Ireland visa office closures',
    subhead: 'Christmas and New Year office closures for all six Irish visa offices. Decision publication pauses, expected resumption dates, and planning advice.',
    season: 'Holiday season',
    months: ['December', 'January'],
    content: `
      <section>
        <h2>Holiday season closures 2026/27</h2>
        <p>All six Irish visa offices reduce or pause operations over Christmas and New Year. Decision publications slow or stop entirely. This page tracks the expected closure and resumption dates for 2026/27.</p>
      </section>

      <section>
        <h2>Expected closure periods</h2>
        <div class="table-wrap" role="region" tabindex="0" aria-label="Office closure estimates (based on prior years)">
          <table class="office-table">
            <caption>Office closure estimates (based on prior years)</caption>
            <thead><tr><th>Office</th><th>Likely last publication</th><th>Expected resumption</th><th>Notes</th></tr></thead>
            <tbody>
              <tr><td>New Delhi</td><td>~23 Dec 2026</td><td>~3 Jan 2027</td><td>Daily cumulative file pauses</td></tr>
              <tr><td>Beijing</td><td>~24 Dec 2026</td><td>~4 Jan 2027</td><td>Snapshot-based; may not publish</td></tr>
              <tr><td>Abu Dhabi</td><td>~20 Dec 2026</td><td>~7 Jan 2027</td><td>Weekly reports; one or two skipped</td></tr>
              <tr><td>Abuja</td><td>~18 Dec 2026</td><td>~10 Jan 2027</td><td>Weekly reports; longer gap common</td></tr>
              <tr><td>Ankara</td><td>~22 Dec 2026</td><td>~8 Jan 2027</td><td>Scanned PDFs; OCR may delay</td></tr>
              <tr><td>Dublin</td><td>~22 Dec 2026</td><td>~5 Jan 2027</td><td>Tuesday publications; 1–2 skipped</td></tr>
            </tbody>
          </table>
        </div>
        <p class="small-note">Dates are estimates based on prior years. Official announcements override this table. Check <a href="/status">Data status</a> for real-time freshness.</p>
      </section>

      <section>
        <h2>Planning advice</h2>
        <ul>
          <li><strong>Apply before early December</strong> for a decision before the holiday pause.</li>
          <li><strong>Decisions made during the pause</strong> will not appear until the office resumes publishing.</li>
          <li><strong>Set alerts:</strong> Free <a href="/?tracker=visa&tab=alerts">Telegram alerts</a> notify you the day your number is published, even during holidays.</li>
          <li><strong>Don't re-apply:</strong> A missing number during the pause is normal. Wait for the office to resume.</li>
        </ul>
      </section>

      <section>
        <h2>What to do if your decision is delayed by the holidays</h2>
        <ol>
          <li>Check <a href="/status">Data status</a> — it shows when each office last published.</li>
          <li>Check <a href="/wait-times">community wait times</a> — see if others from your office are also waiting.</li>
          <li>Contact your university/employer — they may accept a delayed decision with proof of application.</li>
          <li>Only escalate via embassy contact channels if beyond the expected resumption + normal processing time.</li>
        </ol>
      </section>
    `,
  },
];

function esc(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&', '<': '<', '>': '>', '"': '"' })[c]);
}

function pageHTML(page) {
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: page.title,
    description: page.description,
    datePublished: '2026-12-01',
    dateModified: '2026-12-01',
    author: { '@type': 'Person', name: 'Parth Soni', url: `${SITE}/about` },
    publisher: { '@type': 'Organization', name: 'Irish Visa Decision Tracker', logo: { '@type': 'ImageObject', url: `${SITE}/icon-512.png` } },
    mainEntityOfPage: { '@type': 'WebPage', '@id': `${SITE}/seasonal/${page.slug}` },
  };

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <title>${esc(page.title)}</title>
  <meta name="description" content="${esc(page.description)}">
  <link rel="canonical" href="${SITE}/seasonal/${page.slug}">
  <meta property="og:type" content="article">
  <meta property="og:title" content="${esc(page.title)}">
  <meta property="og:description" content="${esc(page.description)}">
  <meta property="og:url" content="${SITE}/seasonal/${page.slug}">
  <link rel="stylesheet" href="/site-chrome.css">
  <link rel="stylesheet" href="/styles/blueprint.css">
  <link rel="stylesheet" href="/styles/seasonal.css">
  <script type="application/ld+json">${JSON.stringify(schema, null, 2)}</script>
</head>
<body>
  <!-- site-chrome:start -->
  <a class="skip-link" href="#main-content">Skip to content</a>
  <header class="sitebar">
    <div class="sitebar-inner">
      <a class="brand" href="/" aria-label="Irish Visa Decision Tracker home">
        <img src="/icon.svg" alt="" width="24" height="24">
        <span>Irish Visa Decision Tracker</span>
      </a>
      <nav class="sitebar-nav" aria-label="Site">
        <a href="/">Search</a>
        <a href="/?tab=alerts">Alerts</a>
        <a href="/daily-summaries">Daily summaries</a>
        <a href="/visa-processing-times">Processing times</a>
        <a href="/decisions">Decisions by date</a>
        <a href="/about">About</a>
        <details class="sitebar-more sitebar-offices">
          <summary>Offices</summary>
          <div class="sitebar-more-panel">
            <a href="/new-delhi-visa-decisions">New Delhi visa decisions</a>
            <a href="/beijing-visa-decisions">Beijing visa decisions</a>
            <a href="/abu-dhabi-visa-decisions">Abu Dhabi visa decisions</a>
            <a href="/abuja-visa-decisions">Abuja visa decisions</a>
            <a href="/ankara-visa-decisions">Ankara visa decisions</a>
            <a href="/dublin-visa-decisions">Dublin visa decisions</a>
          </div>
        </details>
        <details class="sitebar-more">
          <summary>More</summary>
          <div class="sitebar-more-panel">
            <a href="/status">Data status</a>
            <a href="/monthly-report">Monthly report</a>
            <a href="/data-study">Data study</a>
            <a href="/reports">Report archive</a>
            <a href="/when-are-visa-decisions-published">Publication schedule</a>
            <a href="/stamp-1g-processing-dates">Stamp 1G</a>
            <a href="/employment-permit-processing-dates">Employment permits</a>
            <a href="/vfs-tracking">VFS tracking</a>
            <a href="/help">Help</a>
            <a href="/feedback">Feedback</a>
            <a href="/contact">Contact</a>
            <a href="/privacy">Privacy</a>
            <a href="/terms">Terms</a>
          </div>
        </details>
        <details class="sitebar-prefs">
          <summary>Preferences</summary>
          <div class="sitebar-more-panel sitebar-prefs-panel">
            <div class="sitebar-pref-row">
              <span class="sitebar-pref-label">Time zone</span>
              <button class="sitebar-pref-button" type="button" data-time-mode-toggle data-mode="local" aria-pressed="true">
                <span data-time-mode-label>Local</span>
              </button>
            </div>
            <div class="sitebar-pref-row">
              <span class="sitebar-pref-label">Theme</span>
              <button class="sitebar-pref-button" type="button" data-theme-toggle aria-pressed="false">
                <span data-theme-label>Light</span>
              </button>
            </div>
          </div>
        </details>
      </nav>
      <details class="sitebar-mobile">
        <summary><span class="sitebar-mobile-bars" aria-hidden="true"></span>Menu</summary>
        <div class="sitebar-more-panel sitebar-mobile-panel">
          <p class="sitebar-mobile-title">Tracker</p>
          <a href="/">Search</a>
          <a href="/?tab=alerts">Alerts</a>
          <a href="/daily-summaries">Daily summaries</a>
          <a href="/visa-processing-times">Processing times</a>
          <a href="/decisions">Decisions by date</a>
          <a href="/about">About</a>
          <p class="sitebar-mobile-title">Offices</p>
          <a href="/new-delhi-visa-decisions">New Delhi visa decisions</a>
          <a href="/beijing-visa-decisions">Beijing visa decisions</a>
          <a href="/abu-dhabi-visa-decisions">Abu Dhabi visa decisions</a>
          <a href="/abuja-visa-decisions">Abuja visa decisions</a>
          <a href="/ankara-visa-decisions">Ankara visa decisions</a>
          <a href="/dublin-visa-decisions">Dublin visa decisions</a>
          <p class="sitebar-mobile-title">More</p>
          <a href="/status">Data status</a>
          <a href="/monthly-report">Monthly report</a>
          <a href="/data-study">Data study</a>
          <a href="/reports">Report archive</a>
          <a href="/when-are-visa-decisions-published">Publication schedule</a>
          <a href="/stamp-1g-processing-dates">Stamp 1G</a>
          <a href="/employment-permit-processing-dates">Employment permits</a>
          <a href="/vfs-tracking">VFS tracking</a>
          <a href="/help">Help</a>
          <a href="/feedback">Feedback</a>
          <a href="/contact">Contact</a>
          <p class="sitebar-mobile-title">Preferences</p>
          <div class="sitebar-pref-row">
            <span class="sitebar-pref-label">Time zone</span>
            <button class="sitebar-pref-button" type="button" data-time-mode-toggle data-mode="local" aria-pressed="true">
              <span data-time-mode-label>Local</span>
            </button>
          </div>
          <div class="sitebar-pref-row">
            <span class="sitebar-pref-label">Theme</span>
            <button class="sitebar-pref-button" type="button" data-theme-toggle aria-pressed="false">
              <span data-theme-label>Light</span>
            </button>
          </div>
        </div>
      </details>
    </div>
  </header>
  <!-- site-chrome:end -->

  <main id="main-content" tabindex="-1" class="page">
    <div class="bp-page-cover">
      <p class="page-kicker">${esc(page.season)}</p>
      <h1>${esc(page.h1)}</h1>
      <p class="page-subhead">${esc(page.subhead)}</p>
      <p class="page-meta">Updated for the 2026 season. <a href="/seasonal">All seasonal guides</a></p>
    </div>

    ${page.content}

    <nav class="page-nav related-pages" aria-label="Related pages">
      <strong>Related pages:</strong>
      <a href="/visa-processing-times">Official processing times</a> ·
      <a href="/wait-times">Community wait times</a> ·
      <a href="/refusal-reasons">Refusal reason guides</a> ·
      <a href="/seasonal">All seasonal guides</a> ·
      <a href="/help">Help</a>
    </nav>
  </main>

  <!-- site-footer:start -->
  <footer class="sitebar-footer">
    <div class="sitebar-footer-inner">
      <div class="sitebar-footer-brand">
        <a class="brand" href="/" aria-label="Irish Visa Decision Tracker home">
          <img src="/icon.svg" alt="" width="24" height="24">
          <span>Irish Visa Decision Tracker</span>
        </a>
        <p>Independent and unofficial. Not immigration advice.</p>
      </div>
      <div class="sitebar-footer-col">
        <p class="sitebar-footer-title">Data</p>
        <ul>
          <li><a href="/status">Data status</a></li>
          <li><a href="/data">Open data</a></li>
          <li><a href="/about#method">Method & sources</a></li>
          <li><a href="/monthly-report">Monthly report</a></li>
          <li><a href="/data-study">Data study</a></li>
          <li><a href="/reports">Report archive</a></li
          <li><a href="/when-are-visa-decisions-published">Publication schedule</a></li
          <li><a href="/press">Press & citation</a></li
          <li><a href="/whats-new">What's new</a></li
          <li><a href="/embed">Embed badge</a></li>
        </ul>
      </div>
      <div class="sitebar-footer-col">
        <p class="sitebar-footer-title">Trackers</p>
        <ul>
          <li><a href="/stamp-1g-processing-dates">Stamp 1G</a></li
          <li><a href="/employment-permit-processing-dates">Employment permits</a></li
          <li><a href="/status">Latest office reports</a></li>
        </ul>
      </div>
      <div class="sitebar-footer-col">
        <p class="sitebar-footer-title">Help & legal</p>
        <ul>
          <li><a href="/help">Help</a></li
          <li><a href="/how-to-read-irish-visa-decision-list">How to read a decision list</a></li
          <li><a href="/methodology">Methodology</a></li
          <li><a href="/find-my-office">Find my office</a></li
          <li><a href="/bulk-tools">Bulk check</a></li
          <li><a href="/contact">Contact</a></li
          <li><a href="/privacy">Privacy</a></li
          <li><a href="/terms">Terms</a></li
          <li><a href="https://github.com/parth-soni-10/Irish-Visa-Tracker" rel="noopener">GitHub</a></li>
        </ul>
      </div>
    </div>
    <div class="sitebar-footer-bottom">
      <p class="sitebar-footer-index"><strong>All pages index:</strong> <a href="/all-pages">every office, report and guide</a> &middot; <a href="/sitemap.xml">XML sitemap</a></p>
      <p>&copy; 2026 Parth Soni &middot; Dublin, Ireland</p>
    </div>
  </footer>
  <!-- site-footer:end -->
  <script src="/scripts/freshness.js" defer></script>
  <script src="/scripts/error-reporting.js" defer></script>
  <script src="/site-chrome.js" defer></script>
  <script src="/scripts/seasonal.js" defer></script>
</body>
</html>`;
}

function indexHTML() {
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: 'Seasonal visa guides — Irish Visa Decision Tracker',
    description: 'Seasonal guides for Irish visa applicants: January intake, summer work permits, autumn intake, and holiday season closures.'
  };

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <title>Seasonal visa guides — Irish Visa Decision Tracker</title>
  <meta name="description" content="Seasonal guides for Irish visa applicants: January intake, summer work permits, autumn intake, and holiday season closures.">
  <link rel="canonical" href="${SITE}/seasonal">
  <meta property="og:type" content="website">
  <meta property="og:title" content="Seasonal visa guides — Irish Visa Decision Tracker">
  <meta property="og:description" content="Seasonal guides for Irish visa applicants: January intake, summer work permits, autumn intake, and holiday season closures.">
  <meta property="og:url" content="${SITE}/seasonal">
  <link rel="stylesheet" href="/site-chrome.css">
  <link rel="stylesheet" href="/styles/blueprint.css">
  <link rel="stylesheet" href="/styles/seasonal.css">
  <script type="application/ld+json">${JSON.stringify(schema, null, 2)}</script>
</head>
<body>
  <!-- site-chrome:start -->
  <a class="skip-link" href="#main-content">Skip to content</a>
  <header class="sitebar">
    <div class="sitebar-inner">
      <a class="brand" href="/" aria-label="Irish Visa Decision Tracker home">
        <img src="/icon.svg" alt="" width="24" height="24">
        <span>Irish Visa Decision Tracker</span>
      </a>
      <nav class="sitebar-nav" aria-label="Site">
        <a href="/">Search</a>
        <a href="/?tab=alerts">Alerts</a>
        <a href="/daily-summaries">Daily summaries</a>
        <a href="/visa-processing-times">Processing times</a>
        <a href="/decisions">Decisions by date</a>
        <a href="/about">About</a>
        <details class="sitebar-more sitebar-offices">
          <summary>Offices</summary>
          <div class="sitebar-more-panel">
            <a href="/new-delhi-visa-decisions">New Delhi visa decisions</a>
            <a href="/beijing-visa-decisions">Beijing visa decisions</a>
            <a href="/abu-dhabi-visa-decisions">Abu Dhabi visa decisions</a>
            <a href="/abuja-visa-decisions">Abuja visa decisions</a>
            <a href="/ankara-visa-decisions">Ankara visa decisions</a>
            <a href="/dublin-visa-decisions">Dublin visa decisions</a>
          </div>
        </details>
        <details class="sitebar-more">
          <summary>More</summary>
          <div class="sitebar-more-panel">
            <a href="/status">Data status</a>
            <a href="/monthly-report">Monthly report</a>
            <a href="/data-study">Data study</a>
            <a href="/reports">Report archive</a>
            <a href="/when-are-visa-decisions-published">Publication schedule</a>
            <a href="/stamp-1g-processing-dates">Stamp 1G</a>
            <a href="/employment-permit-processing-dates">Employment permits</a>
            <a href="/vfs-tracking">VFS tracking</a>
            <a href="/help">Help</a>
            <a href="/feedback">Feedback</a>
            <a href="/contact">Contact</a>
            <a href="/privacy">Privacy</a>
            <a href="/terms">Terms</a>
          </div>
        </details>
        <details class="sitebar-prefs">
          <summary>Preferences</summary>
          <div class="sitebar-more-panel sitebar-prefs-panel">
            <div class="sitebar-pref-row">
              <span class="sitebar-pref-label">Time zone</span>
              <button class="sitebar-pref-button" type="button" data-time-mode-toggle data-mode="local" aria-pressed="true">
                <span data-time-mode-label>Local</span>
              </button>
            </div>
            <div class="sitebar-pref-row">
              <span class="sitebar-pref-label">Theme</span>
              <button class="sitebar-pref-button" type="button" data-theme-toggle aria-pressed="false">
                <span data-theme-label>Light</span>
              </button>
            </div>
          </div>
        </details>
      </nav>
      <details class="sitebar-mobile">
        <summary><span class="sitebar-mobile-bars" aria-hidden="true"></span>Menu</summary>
        <div class="sitebar-more-panel sitebar-mobile-panel">
          <p class="sitebar-mobile-title">Tracker</p>
          <a href="/">Search</a>
          <a href="/?tab=alerts">Alerts</a>
          <a href="/daily-summaries">Daily summaries</a>
          <a href="/visa-processing-times">Processing times</a>
          <a href="/decisions">Decisions by date</a>
          <a href="/about">About</a>
          <p class="sitebar-mobile-title">Offices</p>
          <a href="/new-delhi-visa-decisions">New Delhi visa decisions</a>
          <a href="/beijing-visa-decisions">Beijing visa decisions</a>
          <a href="/abu-dhabi-visa-decisions">Abu Dhabi visa decisions</a>
          <a href="/abuja-visa-decisions">Abuja visa decisions</a>
          <a href="/ankara-visa-decisions">Ankara visa decisions</a>
          <a href="/dublin-visa-decisions">Dublin visa decisions</a>
          <p class="sitebar-mobile-title">More</p>
          <a href="/status">Data status</a>
          <a href="/monthly-report">Monthly report</a>
          <a href="/data-study">Data study</a>
          <a href="/reports">Report archive</a>
          <a href="/when-are-visa-decisions-published">Publication schedule</a>
          <a href="/stamp-1g-processing-dates">Stamp 1G</a>
          <a href="/employment-permit-processing-dates">Employment permits</a>
          <a href="/vfs-tracking">VFS tracking</a>
          <a href="/help">Help</a>
          <a href="/feedback">Feedback</a>
          <a href="/contact">Contact</a>
          <p class="sitebar-mobile-title">Preferences</p>
          <div class="sitebar-pref-row">
            <span class="sitebar-pref-label">Time zone</span>
            <button class="sitebar-pref-button" type="button" data-time-mode-toggle data-mode="local" aria-pressed="true">
              <span data-time-mode-label>Local</span>
            </button>
          </div>
          <div class="sitebar-pref-row">
            <span class="sitebar-pref-label">Theme</span>
            <button class="sitebar-pref-button" type="button" data-theme-toggle aria-pressed="false">
              <span data-theme-label>Light</span>
            </button>
          </div>
        </div>
      </details>
    </div>
  </header>
  <!-- site-chrome:end -->

  <main id="main-content" tabindex="-1" class="page">
    <div class="bp-page-cover">
      <p class="page-kicker">Seasonal guides</p>
      <h1>Seasonal visa guides</h1>
      <p class="page-subhead">Key moments in the visa calendar — what to expect, when to apply, and current processing snapshots.</p>
    </div>

    <section class="seasonal-index">
      ${SEASONAL_PAGES.map((p) => `
        <article class="seasonal-card">
          <h2><a href="/seasonal/${p.slug}">${esc(p.h1)}</a></h2>
          <p class="seasonal-meta">${esc(p.months.join(', '))} · ${esc(p.season)}</p>
          <p>${esc(p.subhead)}</p>
          <a class="seasonal-cta" href="/seasonal/${p.slug}">Read guide →</a>
        </article>
      `).join('')}
    </section>

    <nav class="page-nav related-pages" aria-label="Related pages">
      <strong>Related pages:</strong>
      <a href="/visa-processing-times">Official processing times</a> ·
      <a href="/wait-times">Community wait times</a> ·
      <a href="/refusal-reasons">Refusal reason guides</a> ·
      <a href="/help">Help</a>
    </nav>
  </main>

  <!-- site-footer:start -->
  <footer class="sitebar-footer">
    <div class="sitebar-footer-inner">
      <div class="sitebar-footer-brand">
        <a class="brand" href="/" aria-label="Irish Visa Decision Tracker home">
          <img src="/icon.svg" alt="" width="24" height="24">
          <span>Irish Visa Decision Tracker</span>
        </a>
        <p>Independent and unofficial. Not immigration advice.</p>
      </div>
      <div class="sitebar-footer-col">
        <p class="sitebar-footer-title">Data</p>
        <ul>
          <li><a href="/status">Data status</a></li>
          <li><a href="/data">Open data</a></li>
          <li><a href="/about#method">Method & sources</a></li>
          <li><a href="/monthly-report">Monthly report</a></li
          <li><a href="/data-study">Data study</a></li
          <li><a href="/reports">Report archive</a></li
          <li><a href="/when-are-visa-decisions-published">Publication schedule</a></li
          <li><a href="/press">Press & citation</a></li
          <li><a href="/whats-new">What's new</a></li
          <li><a href="/embed">Embed badge</a></li>
        </ul>
      </div>
      <div class="sitebar-footer-col">
        <p class="sitebar-footer-title">Trackers</p>
        <ul>
          <li><a href="/stamp-1g-processing-dates">Stamp 1G</a></li
          <li><a href="/employment-permit-processing-dates">Employment permits</a></li
          <li><a href="/status">Latest office reports</a></li
        </ul>
      </div>
      <div class="sitebar-footer-col">
        <p class="sitebar-footer-title">Help & legal</p>
        <ul>
          <li><a href="/help">Help</a></li
          <li><a href="/how-to-read-irish-visa-decision-list">How to read a decision list</a></li
          <li><a href="/methodology">Methodology</a></li
          <li><a href="/find-my-office">Find my office</a></li
          <li><a href="/bulk-tools">Bulk check</a></li
          <li><a href="/contact">Contact</a></li
          <li><a href="/privacy">Privacy</a></li
          <li><a href="/terms">Terms</a></li
          <li><a href="https://github.com/parth-soni-10/Irish-Visa-Tracker" rel="noopener">GitHub</a></li>
        </ul>
      </div>
    </div>
    <div class="sitebar-footer-bottom">
      <p class="sitebar-footer-index"><strong>All pages index:</strong> <a href="/all-pages">every office, report and guide</a> &middot; <a href="/sitemap.xml">XML sitemap</a></p>
      <p>&copy; 2026 Parth Soni &middot; Dublin, Ireland</p>
    </div>
  </footer>
  <!-- site-footer:end -->
  <script src="/scripts/freshness.js" defer></script>
  <script src="/scripts/error-reporting.js" defer></script>
  <script src="/site-chrome.js" defer></script>
</body>
</html>`;
}

function writeAll() {
  fs.mkdirSync(path.join(ROOT, 'seasonal'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'seasonal.html'), indexHTML());
  for (const page of SEASONAL_PAGES) {
    fs.writeFileSync(path.join(ROOT, 'seasonal', `${page.slug}.html`), pageHTML(page));
  }
  console.log('Seasonal pages written:', 1 + SEASONAL_PAGES.length);
}

function checkAll() {
  let ok = true;
  if (!fs.existsSync(path.join(ROOT, 'seasonal.html'))) {
    console.error('Missing: seasonal.html'); ok = false;
  }
  for (const page of SEASONAL_PAGES) {
    if (!fs.existsSync(path.join(ROOT, 'seasonal', `${page.slug}.html`))) {
      console.error(`Missing: seasonal/${page.slug}.html`); ok = false;
    }
  }
  if (ok) console.log('All seasonal pages present');
  process.exit(ok ? 0 : 1);
}

if (process.argv.includes('--write')) writeAll();
else if (process.argv.includes('--check')) checkAll();
else console.log('Usage: node tools/seasonal-pages.mjs --write|--check');