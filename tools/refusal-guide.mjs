#!/usr/bin/env node
/**
 * Refusal reason guides — one page per office, plus a cross-office index.
 *
 *   node tools/refusal-guide.mjs --write
 *   node tools/refusal-guide.mjs --check
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SITE_ORIGIN } from './site-config.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = SITE_ORIGIN;

const refusalData = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'data', 'refusal-reasons.json'), 'utf8')
);

const OFFICE_ORDER = ['new-delhi', 'beijing', 'abu-dhabi', 'abuja', 'ankara', 'dublin'];
const OFFICE_NAMES = {
  'new-delhi': 'New Delhi',
  'beijing': 'Beijing',
  'abu-dhabi': 'Abu Dhabi',
  'abuja': 'Abuja',
  'ankara': 'Ankara',
  'dublin': 'Dublin',
};

function esc(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&', '<': '<', '>': '>', '"': '"' })[c]);
}

function reasonRow(reason, officeSlug) {
  const freq = reason.frequency;
  const freqClass = freq === 'very high' ? 'freq-very-high' : freq === 'high' ? 'freq-high' : freq === 'medium' ? 'freq-medium' : 'freq-low';
  return `
    <details class="refusal-reason" data-code="${reason.code}" data-frequency="${freq}">
      <summary>
        <span class="refusal-code">${reason.code}</span>
        <span class="refusal-label">${esc(reason.label)}</span>
        <span class="refusal-frequency ${freqClass}">${freq}</span>
      </summary>
      <div class="refusal-body">
        <p class="refusal-description">${esc(reason.description)}</p>
        ${reason.officeSpecific ? `<p class="refusal-office-note"><strong>${OFFICE_NAMES[officeSlug]} note:</strong> ${esc(reason.officeSpecific)}</p>` : ''}
        <h4>What to do next</h4>
        <ol class="refusal-steps">
          ${reason.nextSteps.map((step) => `<li>${esc(step)}</li>`).join('')}
        </ol>
        ${reason.appealRelevant === false ? '<p class="refusal-no-appeal"><strong>Appeal not applicable:</strong> This refusal is based on a procedural or technical ground. A fresh application with corrected documents is usually the appropriate route.</p>' : ''}
      </div>
    </details>
  `;
}

function officePage(officeSlug) {
  const office = refusalData.offices[officeSlug];
  const name = OFFICE_NAMES[officeSlug];
  const reasons = office.topRefusals || [];
  const countryNotes = office.countryNotes || {};
  const appeal = refusalData.appealGuidance.byOffice[officeSlug] || refusalData.appealGuidance.general.join(' ');

  const schema = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: reasons.flatMap((r) => [
      {
        '@type': 'Question',
        name: `${r.code}: ${r.label}`,
        acceptedAnswer: {
          '@type': 'Answer',
          text: `${r.description} Next steps: ${r.nextSteps.join('; ')}`
        }
      }
    ])
  };

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <title>${name} visa refusal reasons — Irish Visa Decision Tracker</title>
  <meta name="description" content="Refusal reasons for ${name} Irish visa decisions with practical next steps for each code (FIN, GEN, ITN, etc.). Based on ISD guidance.">
  <link rel="canonical" href="${SITE}/refusal-reasons/${officeSlug}">
  <meta property="og:type" content="article">
  <meta property="og:title" content="${name} visa refusal reasons — Irish Visa Decision Tracker">
  <meta property="og:description" content="Common refusal reasons for ${name} Irish visa decisions with practical next steps.">
  <meta property="og:url" content="${SITE}/refusal-reasons/${officeSlug}">
  <link rel="stylesheet" href="/site-chrome.css">
  <link rel="stylesheet" href="/styles/blueprint.css">
  <link rel="stylesheet" href="/styles/refusal-guide.css">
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
      <p class="page-kicker">Refusal guide</p>
      <h1>${name} Irish visa refusal reasons</h1>
      <p class="page-subhead">What the most common refusal codes mean for ${name} decisions, and the practical next steps for each.</p>
      <p class="page-meta">Based on ISD published guidance and community patterns. Last updated ${refusalData.lastUpdated}. <a href="/refusal-reasons">All offices</a></p>
    </div>

    <section class="refusal-intro">
      <h2>How to use this guide</h2>
      <p>Your refusal letter states a <strong>refusal code</strong> (e.g., FIN, GEN, ITN). Find that code below to understand what it means for ${name} and the specific documents or evidence to address it.</p>
      <p class="small-note"><strong>This guide does not replace legal advice.</strong> Refusal reasons vary by individual case. The steps below are based on published ISD guidance and patterns observed in community submissions.</p>
    </section>

    <section class="refusal-reasons-list" aria-label="${name} refusal reasons">
      ${reasons.map((r) => reasonRow(r, officeSlug)).join('')}
    </section>

    ${Object.keys(countryNotes).length ? `
    <section class="country-notes" id="country-notes">
      <h2>Country-specific notes</h2>
      ${Object.entries(countryNotes).map(([country, note]) => `
        <details>
          <summary>${esc(country)}</summary>
          <p>${esc(note)}</p>
        </details>
      `).join('')}
    </section>
    ` : ''}

    <section class="appeal-guidance" id="appeal-guidance">
      <h2>Appeal vs fresh application</h2>
      <p>${esc(appeal)}</p>
      <details>
        <summary>General appeal guidance (all offices)</summary>
        <ul>
          ${refusalData.appealGuidance.general.map((g) => `<li>${esc(g)}</li>`).join('')}
        </ul>
      </details>
    </section>

    <nav class="page-nav related-pages" aria-label="Related pages">
      <strong>Related pages:</strong>
      <a href="/${officeSlug}-visa-decisions">${name} visa decisions</a> ·
      <a href="/refusal-reasons">All offices refusal guide</a> ·
      <a href="/how-to-read-irish-visa-decision-list">How to read a decision list</a> ·
      <a href="/corrections">Correction ledger</a> ·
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
          <li><a href="/reports">Report archive</a></li>
          <li><a href="/when-are-visa-decisions-published">Publication schedule</a></li>
          <li><a href="/press">Press & citation</a></li>
          <li><a href="/whats-new">What's new</a></li>
          <li><a href="/embed">Embed badge</a></li>
        </ul>
      </div>
      <div class="sitebar-footer-col">
        <p class="sitebar-footer-title">Trackers</p>
        <ul>
          <li><a href="/stamp-1g-processing-dates">Stamp 1G</a></li>
          <li><a href="/employment-permit-processing-dates">Employment permits</a></li>
          <li><a href="/status">Latest office reports</a></li>
        </ul>
      </div>
      <div class="sitebar-footer-col">
        <p class="sitebar-footer-title">Help & legal</p>
        <ul>
          <li><a href="/help">Help</a></li>
          <li><a href="/how-to-read-irish-visa-decision-list">How to read a decision list</a></li>
          <li><a href="/methodology">Methodology</a></li>
          <li><a href="/find-my-office">Find my office</a></li>
          <li><a href="/bulk-tools">Bulk check</a></li>
          <li><a href="/contact">Contact</a></li
          <li><a href="/privacy">Privacy</a></li>
          <li><a href="/terms">Terms</a></li>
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

function indexPage() {
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: 'Irish visa refusal reasons by office',
    description: 'Refusal reason guides for all six Irish visa offices. Find your refusal code and the practical next steps.'
  };

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <title>Irish visa refusal reasons by office — Irish Visa Decision Tracker</title>
  <meta name="description" content="Understand refusal reasons for Irish visa decisions from all six offices. Find your refusal code (FIN, GEN, ITN, etc.) and the practical next steps.">
  <link rel="canonical" href="${SITE}/refusal-reasons">
  <meta property="og:type" content="website">
  <meta property="og:title" content="Irish visa refusal reasons by office — Irish Visa Decision Tracker">
  <meta property="og:description" content="Refusal reason guides for all six Irish visa offices with practical next steps.">
  <meta property="og:url" content="${SITE}/refusal-reasons">
  <link rel="stylesheet" href="/site-chrome.css">
  <link rel="stylesheet" href="/styles/blueprint.css">
  <link rel="stylesheet" href="/styles/refusal-guide.css">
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
      <p class="page-kicker">Refusal guides</p>
      <h1>Irish visa refusal reasons by office</h1>
      <p class="page-subhead">Your refusal letter states a code (FIN, GEN, ITN, etc.). Choose your office to see what it means and what to do next.</p>
      <p class="page-meta">Based on ISD published guidance and community patterns. Updated ${refusalData.lastUpdated}.</p>
    </div>

    <section class="office-index">
      ${OFFICE_ORDER.map((slug) => {
        const office = refusalData.offices[slug];
        const name = OFFICE_NAMES[slug];
        const topCode = office.topRefusals?.[0]?.code || '—';
        const topLabel = office.topRefusals?.[0]?.label || '—';
        const count = office.topRefusals?.length || 0;
        return `
        <article class="office-refusal-card">
          <h2><a href="/refusal-reasons/${slug}">${name}</a></h2>
          <p class="office-refusal-meta">${count} common refusal codes documented · Top: ${topCode} — ${topLabel}</p>
          <p class="office-refusal-preview">${office.countryNotes ? Object.values(office.countryNotes)[0] : 'Refusal reason guide with next steps for each code.'}</p>
          <a class="refusal-card-cta" href="/refusal-reasons/${slug}">Open ${name} guide →</a>
        </article>
        `;
      }).join('')}
    </section>

    <section class="cross-office-summary">
      <h2>Quick code lookup</h2>
      <p class="small-note">These codes appear across offices with similar meanings, but office-specific guidance varies.</p>
      <table class="office-table">
        <caption>Common refusal codes across Irish visa offices</caption>
        <thead>
          <tr><th>Code</th><th>Meaning</th><th>Typical frequency</th></tr>
        </thead>
        <tbody>
          <tr><td><strong>FIN</strong></td><td>Insufficient financial evidence</td><td>Very high (all offices)</td></tr>
          <tr><td><strong>GEN</strong></td><td>Genuineness of purpose not established</td><td>Very high (all offices)</td></tr>
          <tr><td><strong>ITN</strong></td><td>Intention to leave not established</td><td>High (most offices)</td></tr>
          <tr><td><strong>DOC</strong></td><td>Documentary evidence incomplete or unreliable</td><td>Medium</td></tr>
          <tr><td><strong>MED</strong></td><td>Medical grounds</td><td>Low</td></tr>
          <tr><td><strong>PAK</strong></td><td>Pakistan join-family specific (Dublin only)</td><td>High (Dublin)</td></tr>
          <tr><td><strong>OCR</strong></td><td>OCR extraction uncertainty (Ankara only)</td><td>Medium (Ankara)</td></tr>
        </tbody>
      </table>
    </section>

    <nav class="page-nav related-pages" aria-label="Related pages">
      <strong>Related pages:</strong>
      <a href="/how-to-read-irish-visa-decision-list">How to read a decision list</a> ·
      <a href="/corrections">Correction ledger</a> ·
      <a href="/help">Help</a> ·
      <a href="/contact">Contact</a>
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
          <li><a href="/data-study">Data study</a></li>
          <li><a href="/reports">Report archive</a></li>
          <li><a href="/when-are-visa-decisions-published">Publication schedule</a></li>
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
</body>
</html>`;
}

function writeAll() {
  // Write index
  fs.writeFileSync(path.join(ROOT, 'refusal-reasons.html'), indexPage());
  // Office pages live at the clean URLs the index, canonical tags and sitemap
  // advertise: /refusal-reasons/<office>.
  const dir = path.join(ROOT, 'refusal-reasons');
  fs.mkdirSync(dir, { recursive: true });
  for (const slug of OFFICE_ORDER) {
    fs.writeFileSync(path.join(dir, `${slug}.html`), officePage(slug));
  }
  console.log('Refusal guide pages written:', 1 + OFFICE_ORDER.length);
}

function checkAll() {
  let ok = true;
  const indexPath = path.join(ROOT, 'refusal-reasons.html');
  if (!fs.existsSync(indexPath)) {
    console.error('Missing: refusal-reasons.html');
    ok = false;
  }
  for (const slug of OFFICE_ORDER) {
    const p = path.join(ROOT, 'refusal-reasons', `${slug}.html`);
    if (!fs.existsSync(p)) {
      console.error(`Missing: refusal-reasons/${slug}.html`);
      ok = false;
    }
  }
  if (ok) console.log('All refusal guide pages present');
  process.exit(ok ? 0 : 1);
}

if (process.argv.includes('--write')) writeAll();
else if (process.argv.includes('--check')) checkAll();
else console.log('Usage: node tools/refusal-guide.mjs --write|--check');