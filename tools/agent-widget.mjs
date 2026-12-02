#!/usr/bin/env node
/**
 * Education agent embed widget generator.
 * Produces a small JS snippet agents can paste on their site.
 *
 *   node tools/agent-widget.mjs --write
 *   node tools/agent-widget.mjs --check
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SITE_ORIGIN } from './site-config.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = SITE_ORIGIN;

const WIDGET_JS = `(function() {
  'use strict';
  var WIDGET_ORIGIN = (function() {
    try { return new URL(document.currentScript.src).origin; }
    catch (error) { return '${SITE}'; }
  })();
  var WIDGET_VERSION = '1.0.0';

  function createWidget(config) {
    var container = document.getElementById(config.containerId || 'ivt-widget');
    if (!container) {
      console.error('IVT Widget: container not found');
      return;
    }
    container.innerHTML = '';
    container.style.display = 'block';

    var iframe = document.createElement('iframe');
    iframe.src = WIDGET_ORIGIN + '/widget/search?' + new URLSearchParams({
      theme: config.theme || 'light',
      office: config.office || '',
      lang: config.lang || 'en',
      brand: config.brand || '',
      utm_source: config.utmSource || 'widget',
      utm_medium: 'embed',
      utm_campaign: config.utmCampaign || 'agent_widget'
    }).toString();
    iframe.title = 'Irish Visa Decision Tracker — check your decision';
    iframe.style.width = '100%';
    iframe.style.minHeight = config.height || '420px';
    iframe.style.border = '0';
    iframe.style.borderRadius = '8px';
    iframe.style.boxShadow = '0 2px 8px rgba(0,0,0,0.08)';
    iframe.setAttribute('loading', 'lazy');
    iframe.setAttribute('allow', 'clipboard-write');
    container.appendChild(iframe);

    // Responsive height adjustment via postMessage
    window.addEventListener('message', function(event) {
      if (event.origin !== WIDGET_ORIGIN) return;
      if (event.data && event.data.type === 'ivt:resize') {
        iframe.style.minHeight = event.data.height + 'px';
      }
    });
  }

  // Auto-init from data attributes
  document.addEventListener('DOMContentLoaded', function() {
    var scripts = document.querySelectorAll('script[data-ivt-widget]');
    scripts.forEach(function(script) {
      var config = {
        containerId: script.getAttribute('data-container') || 'ivt-widget',
        theme: script.getAttribute('data-theme'),
        office: script.getAttribute('data-office'),
        lang: script.getAttribute('data-lang'),
        brand: script.getAttribute('data-brand'),
        utmSource: script.getAttribute('data-utm-source'),
        utmCampaign: script.getAttribute('data-utm-campaign'),
        height: script.getAttribute('data-height')
      };
      createWidget(config);
    });
  });

  // Expose for manual init
  window.IVTWidget = { create: createWidget };
})();`;

function writeWidget() {
  fs.writeFileSync(path.join(ROOT, 'assets', 'widget', 'ivt-widget.js'), WIDGET_JS);
  console.log('assets/widget/ivt-widget.js written');
}

function writeDocs() {
  const docs = `# Education Agent Embed Widget

Agents can embed the Irish Visa Decision Tracker search on their site with a single script tag.

## Quick Start

\`\`\`html
<div id="ivt-widget"></div>
<script src="https://irishvisaupdatetracker.pages.dev/assets/widget/ivt-widget.js" data-ivt-widget></script>
\`\`\`

## Configuration

Add \`data-\` attributes to the script tag:

| Attribute | Description | Default |
|-----------|-------------|---------|
| \`data-container\` | Element ID to inject into | \`ivt-widget\` |
| \`data-theme\` | \`light\` or \`dark\` | \`light\` |
| \`data-office\` | Pre-select office (\`new-delhi\`, \`beijing\`, etc.) | All offices |
| \`data-lang\` | UI language (\`en\`) | \`en\` |
| \`data-brand\` | Your agency name (shown in widget) | — |
| \`data-utm-source\` | UTM source for tracking | \`widget\` |
| \`data-utm-campaign\` | UTM campaign name | \`agent_widget\` |
| \`data-height\` | Minimum iframe height | \`420px\` |

## Example: Pre-filled for New Delhi Study visas

\`\`\`html
<div id="ivt-widget"></div>
<script src="https://irishvisaupdatetracker.pages.dev/assets/widget/ivt-widget.js"
        data-ivt-widget
        data-office="new-delhi"
        data-brand="ABC Education Consultants"
        data-utm-campaign="abc_study_visa"
        data-height="500px"></script>
\`\`\`

## Manual Initialisation

\`\`\`js
IVTWidget.create({
  containerId: 'my-widget',
  theme: 'dark',
  office: 'beijing',
  brand: 'My Agency',
  utmCampaign: 'summer_2026'
});
\`\`\`

## Styling

The widget renders in an iframe. You can control the container size:

\`\`\`css
#ivt-widget { max-width: 480px; margin: 1rem auto; }
@media (max-width: 480px) { #ivt-widget { max-width: 100%; } }
\`\`\`

## Privacy

- No cookies set by the widget
- No personal data collected until the applicant submits a search
- All searches go directly to the tracker (same as visiting the site)
- Agent branding is passed via URL parameter only

## Support

Questions? See <https://irishvisaupdatetracker.pages.dev/contact> or email the tracker maintainer.`;

  fs.writeFileSync(path.join(ROOT, 'docs', 'agent-widget.md'), docs);
  console.log('docs/agent-widget.md written');
}

function writePage() {
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    name: 'Education agent embed widget — Irish Visa Decision Tracker',
    description: 'Embed the Irish Visa Decision Tracker search on your agency website. One script tag, configurable, no cookies.'
  };

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <title>Education agent embed widget — Irish Visa Decision Tracker</title>
  <meta name="description" content="Embed the Irish Visa Decision Tracker search on your agency website. One script tag, configurable, no cookies.">
  <link rel="canonical" href="${SITE}/agent-widget">
  <meta property="og:type" content="website">
  <meta property="og:title" content="Education agent embed widget — Irish Visa Decision Tracker">
  <meta property="og:description" content="Embed the Irish Visa Decision Tracker search on your agency website. One script tag, configurable, no cookies.">
  <meta property="og:url" content="${SITE}/agent-widget">
  <link rel="stylesheet" href="/site-chrome.css">
  <link rel="stylesheet" href="/styles/blueprint.css">
  <link rel="stylesheet" href="/styles/agent-widget.css">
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
      <p class="page-kicker">For partners</p>
      <h1>Education agent embed widget</h1>
      <p class="page-subhead">Add the Irish Visa Decision Tracker search to your agency website. One script tag, fully configurable, no cookies.</p>
    </div>

    <section class="widget-demo">
      <h2>Try the search</h2>
      <p class="small-note">Open the tracker's <a href="/?tracker=visa&amp;tab=search">application search</a> to try the same lookup the widget embeds.</p>
    </section>

    <section class="widget-config">
      <h2>Configuration</h2>
      <p>Add the script to your page and configure with \`data-\` attributes:</p>
      <pre tabindex="0"><code>&lt;div id="ivt-widget"&gt;&lt;/div&gt;
&lt;script src="https://irishvisaupdatetracker.pages.dev/assets/widget/ivt-widget.js"
        data-ivt-widget
        data-office="new-delhi"
        data-brand="Your Agency Name"
        data-utm-campaign="your_campaign"
        data-height="480px"&gt;&lt;/script&gt;</code></pre>

      <h3>All options</h3>
      <div class="table-wrap" role="region" tabindex="0">
        <table class="office-table">
          <thead><tr><th>Attribute</th><th>Description</th><th>Default</th></tr></thead>
          <tbody>
            <tr><td><code>data-container</code></td><td>Element ID to inject into</td><td><code>ivt-widget</code></td></tr>
            <tr><td><code>data-theme</code></td><td><code>light</code> or <code>dark</code></td><td><code>light</code></td></tr>
            <tr><td><code>data-office</code></td><td>Pre-select office (<code>new-delhi</code>, <code>beijing</code>, <code>abu-dhabi</code>, <code>abuja</code>, <code>ankara</code>, <code>dublin</code>)</td><td>All offices</td></tr>
            <tr><td><code>data-lang</code></td><td>UI language (<code>en</code>)</td><td><code>en</code></td></tr>
            <tr><td><code>data-brand</code></td><td>Your agency name (shown in widget)</td><td>—</td></tr>
            <tr><td><code>data-utm-source</code></td><td>UTM source for tracking</td><td><code>widget</code></td></tr>
            <tr><td><code>data-utm-campaign</code></td><td>UTM campaign name</td><td><code>agent_widget</code></td></tr>
            <tr><td><code>data-height</code></td><td>Minimum iframe height</td><td><code>420px</code></td></tr>
          </tbody>
        </table>
      </div>

      <h3>Manual initialisation</h3>
      <pre tabindex="0"><code tabindex="0">IVTWidget.create({
  containerId: 'my-widget',
  theme: 'dark',
  office: 'beijing',
  brand: 'My Agency',
  utmCampaign: 'summer_2026'
});</code></pre>
    </section>

    <section class="widget-styling">
      <h2>Styling the container</h2>
      <p>The widget renders in an iframe. Style the container element:</p>
      <pre tabindex="0"><code tabindex="0">#ivt-widget { max-width: 480px; margin: 1rem auto; }
@media (max-width: 480px) { #ivt-widget { max-width: 100%; } }</code></pre>
    </section>

    <section class="widget-privacy">
      <h2>Privacy & compliance</h2>
      <ul>
        <li><strong>No cookies</strong> set by the widget script or iframe.</li>
        <li><strong>No personal data</strong> collected until the applicant submits a search.</li>
        <li>All searches go directly to the tracker (same as visiting the site directly).</li>
        <li>Agent branding is passed via URL parameter only.</li>
        <li>The widget respects \`prefers-reduced-motion\` and \`prefers-color-scheme\`.</li>
      </ul>
    </section>

    <nav class="page-nav related-pages" aria-label="Related pages">
      <strong>Related pages:</strong>
      <a href="/embed">Embed badge</a> ·
      <a href="/help">Help</a> ·
      <a href="/contact">Contact</a> ·
      <a href="/press">Press kit</a>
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
</body>
</html>`;

  fs.writeFileSync(path.join(ROOT, 'agent-widget.html'), html);
  console.log('agent-widget.html written');
}

function checkAll() {
  let ok = true;
  const files = [
    'assets/widget/ivt-widget.js',
    'docs/agent-widget.md',
    'agent-widget.html'
  ].map((f) => path.join(ROOT, f));
  for (const f of files) {
    if (!fs.existsSync(f)) {
      console.error('Missing:', f);
      ok = false;
    }
  }
  if (ok) console.log('All agent widget assets present');
  process.exit(ok ? 0 : 1);
}

if (process.argv.includes('--write')) {
  writeWidget();
  writeDocs();
  writePage();
}
else if (process.argv.includes('--check')) checkAll();
else console.log('Usage: node tools/agent-widget.mjs --write|--check');