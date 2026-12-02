#!/usr/bin/env node
/**
 * Community wait-times page generator.
 *
 *   node tools/wait-times-page.mjs --write
 *   node tools/wait-times-page.mjs --check
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SITE_ORIGIN } from './site-config.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = SITE_ORIGIN;

const OFFICES = [
  { slug: 'new-delhi', name: 'New Delhi', countries: 'India, Bangladesh, Nepal, Sri Lanka' },
  { slug: 'beijing', name: 'Beijing', countries: 'China, Hong Kong, Macau, Mongolia' },
  { slug: 'abu-dhabi', name: 'Abu Dhabi', countries: 'UAE, Gulf, North Africa' },
  { slug: 'abuja', name: 'Abuja', countries: 'Nigeria, Ghana, Côte d\'Ivoire, Senegal' },
  { slug: 'ankara', name: 'Ankara', countries: 'Türkiye, Azerbaijan, Saudi residents' },
  { slug: 'dublin', name: 'Dublin', countries: 'Pakistan, transferred applications' },
];

const VISA_TYPES = [
  { value: 'study', label: 'Study' },
  { value: 'visit', label: 'Visit / Tourist' },
  { value: 'business', label: 'Business / Conference' },
  { value: 'employment', label: 'Employment / Work' },
  { value: 'join-family', label: 'Join Family' },
  { value: 'other', label: 'Other' },
];

function esc(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&', '<': '<', '>': '>', '"': '"' })[c]);
}

function pageHTML() {
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    name: 'Community visa wait times — Irish Visa Decision Tracker',
    description: 'Anonymous wait-time reports from applicants. See median, 75th and 90th percentile wait times by office and visa type. Submit your own experience.'
  };

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <title>Community visa wait times — Irish Visa Decision Tracker</title>
  <meta name="description" content="Anonymous wait-time reports from applicants. See median, 75th and 90th percentile wait times by office and visa type. Submit your own experience.">
  <link rel="canonical" href="${SITE}/wait-times">
  <meta property="og:type" content="website">
  <meta property="og:title" content="Community visa wait times — Irish Visa Decision Tracker">
  <meta property="og:description" content="Anonymous wait-time reports from applicants. See median, 75th and 90th percentile wait times by office and visa type.">
  <meta property="og:url" content="${SITE}/wait-times">
  <link rel="stylesheet" href="/site-chrome.css">
  <link rel="stylesheet" href="/styles/blueprint.css">
  <link rel="stylesheet" href="/styles/wait-times.css">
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
      <p class="page-kicker">Community data</p>
      <h1>Community visa wait times</h1>
      <p class="page-subhead">Anonymous wait-time reports from applicants. Median, 75th and 90th percentile days by office and visa type.</p>
      <p class="page-meta"><a href="/wait-times.json">JSON feed</a> · <a href="#submit">Submit your wait time</a></p>
    </div>

    <section id="wait-times-stats" aria-label="Wait time statistics">
      <h2>Current community statistics</h2>
      <p class="small-note" id="stats-meta">Loading…</p>
      <div class="table-wrap" role="region" aria-label="Wait time statistics by office and visa type" tabindex="0">
        <table class="office-table" id="stats-table">
          <caption>Community-reported wait times (days from application to decision)</caption>
          <thead>
            <tr>
              <th scope="col">Office</th>
              <th scope="col">Visa type</th>
              <th scope="col">Reports</th>
              <th scope="col">Median</th>
              <th scope="col">75th pctile</th>
              <th scope="col">90th pctile</th>
              <th scope="col">Approved %</th>
              <th scope="col">Last updated</th>
            </tr>
          </thead>
          <tbody id="stats-body">
            <tr><td colspan="8" class="wait-times-loading">Loading statistics…</td></tr>
          </tbody>
        </table>
      </div>
    </section>

    <section id="submit" class="wait-time-form-section">
      <h2>Submit your wait time</h2>
      <p class="small-note">Anonymous. No personal data collected. Your IP is rate-limited (3/hour) to prevent spam.</p>
      <form id="wait-time-form" class="wait-time-form" novalidate>
        <div class="form-row">
          <div class="form-field">
            <label for="wt-office">Visa office *</label>
            <select id="wt-office" name="office" required>
              <option value="">Select office</option>
              ${OFFICES.map((o) => `<option value="${o.slug}">${o.name} (${o.countries})</option>`).join('')}
            </select>
          </div>
          <div class="form-field">
            <label for="wt-visa">Visa type *</label>
            <select id="wt-visa" name="visaType" required>
              <option value="">Select visa type</option>
              ${VISA_TYPES.map((v) => `<option value="${v.value}">${v.label}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="form-row">
          <div class="form-field">
            <label for="wt-applied">Date applied *</label>
            <input type="date" id="wt-applied" name="appliedDate" required max="${new Date().toISOString().slice(0, 10)}">
          </div>
          <div class="form-field">
            <label for="wt-decided">Date decided *</label>
            <input type="date" id="wt-decided" name="decidedDate" required max="${new Date().toISOString().slice(0, 10)}">
          </div>
        </div>
        <div class="form-row">
          <div class="form-field">
            <label for="wt-outcome">Outcome *</label>
            <select id="wt-outcome" name="outcome" required>
              <option value="">Select outcome</option>
              <option value="approved">Approved</option>
              <option value="refused">Refused</option>
              <option value="withdrawn">Withdrawn</option>
            </select>
          </div>
          <div class="form-field">
            <label for="wt-days">Days waited (auto-calculated)</label>
            <input type="number" id="wt-days" name="daysWaited" min="0" max="1000" readonly>
          </div>
        </div>
        <div class="form-actions">
          <button type="submit" class="btn">Submit anonymously</button>
          <button type="button" class="export-btn" id="wt-clear">Clear</button>
        </div>
        <p id="wt-status" class="wait-time-status" aria-live="polite"></p>
      </form>
    </section>

    <section class="wait-time-notes">
      <h2>How this works</h2>
      <ul>
        <li><strong>Anonymous:</strong> No name, email, application number or passport details are collected.</li>
        <li><strong>Aggregated:</strong> Individual submissions are never published; only percentiles and counts are shown.</li>
        <li><strong>Community-sourced:</strong> These are not official processing times. They reflect what applicants have experienced.</li>
        <li><strong>Rate limited:</strong> 3 submissions per hour per IP to prevent abuse.</li>
        <li><strong>Official times:</strong> For official published processing times, see <a href="/visa-processing-times">processing times</a>.</li>
      </ul>
    </section>

    <nav class="page-nav related-pages" aria-label="Related pages">
      <strong>Related pages:</strong>
      <a href="/visa-processing-times">Official processing times</a> ·
      <a href="/stamp-1g-processing-dates">Stamp 1G processing dates</a> ·
      <a href="/employment-permit-processing-dates">Employment permit processing dates</a> ·
      <a href="/data-study">Data study</a> ·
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
          <li><a href="/contact">Contact</a></li>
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
  <script src="/scripts/wait-times.js" defer></script>
</body>
</html>`;
}

function writePage() {
  fs.writeFileSync(path.join(ROOT, 'wait-times.html'), pageHTML());
  console.log('wait-times.html written');
}

function checkPage() {
  const p = path.join(ROOT, 'wait-times.html');
  if (fs.existsSync(p)) {
    console.log('wait-times.html present');
    process.exit(0);
  } else {
    console.error('Missing: wait-times.html');
    process.exit(1);
  }
}

if (process.argv.includes('--write')) writePage();
else if (process.argv.includes('--check')) checkPage();
else console.log('Usage: node tools/wait-times-page.mjs --write|--check');