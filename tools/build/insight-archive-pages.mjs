import { SNAPSHOT_OFFICES, timeHTML } from '../data/freshness.mjs';
import { longDate } from '../../shared/dates.js';
import { reportSource } from './report-sources.mjs';
import { breadcrumbNav } from './breadcrumbs.mjs';
import { distinctReports } from './report-entries.mjs';
import { DATE_PAGE_ROBOTS } from './date-page-policy.mjs';
import { SITE, OFFICE_ORDER, CONTENT_PAGES, canonicalFreshnessHTML, officeEntries, reportHistory, latestStats, reportArchiveStats, pct, num, shortDate, esc, csv, shell } from './insight-data.mjs';
import { fitDescription, fitTitle } from './serp-fit.mjs';
import { reportsPageDatasetNode } from './dataset-schema.mjs';

export function badgeAlt(office) {
  return `${office.name}: ${num(office.decisions)} decisions in the latest official file, ${longDate(office.report_date)}`;
}

export function embedSnippet(office) {
  return `<a href="${SITE}${office.route}" rel="noopener">
  <img src="${SITE}/badges/${office.slug}.svg"
       alt="${badgeAlt(office)}"
       width="340" height="100" loading="lazy">
</a>`;
}

export function embedAllSnippet(stats) {
  return `<a href="${SITE}/irish-visa-decisions-today" rel="noopener">
  <img src="${SITE}/badges/all.svg"
       alt="All six Irish visa offices: ${num(stats.decisions)} decisions in the latest official files, ${longDate(stats.latestDate)}"
       width="340" height="100" loading="lazy">
</a>`;
}

export function embedPage(data) {
  const stats = latestStats(data);
  const asOf = stats.latestDate;
  const allCard = `<div class="badge-card">
        <img src="/badges/all.svg" alt="All six Irish visa offices: ${num(stats.decisions)} decisions in the latest official files, ${longDate(stats.latestDate)}" width="340" height="100" loading="lazy">
        <p class="badge-card-title">All six offices</p>
        <p class="small-note">One badge for a resource list, with the latest publication date and combined count.</p>
        <details class="embed-details">
          <summary>Copy the all-six snippet</summary>
          <pre class="embed-code" tabindex="0"><code>${esc(embedAllSnippet(stats))}</code></pre>
        </details>
      </div>`;
  const cards = data.offices.filter((office) => Number(office.decisions) > 0).map((office) => `<div class="badge-card">
        <img src="/badges/${office.slug}.svg" alt="${esc(badgeAlt(office))}" width="340" height="100" loading="lazy">
        <p class="badge-card-title">${esc(office.name)}</p>
        <p class="small-note">Updates when the site is rebuilt from the latest official file.</p>
        <details class="embed-details">
          <summary>Copy the ${esc(office.name)} snippet</summary>
          <pre class="embed-code" tabindex="0"><code>${esc(embedSnippet(office))}</code></pre>
        </details>
      </div>`).join('\n      ');

  const body = `    <h1>Embed the latest official file</h1>
    <p class="page-meta">Static SVG &bull; No tracking &bull; No application data &bull; One office or all six</p>
    <p class="page-freshness small-note"><strong>Data freshness:</strong> ${canonicalFreshnessHTML(data)}. <a href="/status">All six offices</a>.</p>

    <p class="page-lede">A small badge for a forum post, student page or resource list. It shows the latest report date, decision count and approval share for one office or all six, with a current/check-status label, and links back to the relevant tracker page. The image is a static SVG: no script, no cookie and no applicant-level data.</p>

    <p class="callout"><strong>Keep the alt text.</strong> The snippet below includes a descriptive <code>alt</code> attribute, which is what screen readers and search engines see. Change the office name in the snippet, not the data.</p>

    <section>
      <h2>Choose a badge</h2>
      <div class="badge-grid">
      ${allCard}
      ${cards}
      </div>
    </section>

    <section>
      <h2>Markdown version</h2>
      <p>For a README or Markdown post, replace <code>new-delhi</code> with the office slug you need.</p>
      <pre class="embed-code" tabindex="0"><code>${esc(`[![New Delhi latest official file](${SITE}/badges/new-delhi.svg)](${SITE}/new-delhi-visa-decisions)`)}</code></pre>
      <p class="small-note">For all six offices:</p>
      <pre class="embed-code" tabindex="0"><code>${esc(`[![All six Irish visa offices](${SITE}/badges/all.svg)](${SITE}/irish-visa-decisions-today)`)}</code></pre>
      <p class="small-note">Badges are rebuilt from the public manifest at deploy time. They are static snapshots, not a live feed; the current/check-status label is the quickest way to see whether the underlying office data is fresh.</p>
    </section>

    <section id="partner-directory">
      <h2>Partner directory</h2>
      <p>Universities, advisers and community sites that embed the badge can opt in to this list. A listing is not an endorsement, and the tracker does not track the embed.</p>
      <div id="partner-directory-list" class="partner-directory">Loading partner directory&hellip;</div>
      <p class="small-note">To be listed, send the page where the badge appears through the <a href="/contact">contact form</a>. The list records the page, not a person or an email address.</p>
    </section>

    <section>
      <h2>What the badge says</h2>
      <ul class="study-list">
        <li><strong>Office and report date</strong> — the latest official file the tracker holds.</li>
        <li><strong>Decisions and approval share</strong> — published rows in that file, not an applicant's odds.</li>
        <li><strong>Current or check status</strong> — “Current” means the newest official file passed its check; “Check status” means the office is stale, overdue or the last check failed. The label is not a promise that a newer unpublished file does not exist.</li>
        <li><strong>No personal data</strong> — application numbers never appear in the image or its URL.</li>
      </ul>
      <p class="page-nav"><a href="/data-study">Data study</a> &middot; <a href="/about#press">Press &amp; citation</a> &middot; <a href="/reports">Report archive</a></p>
    </section>
    <script src="/scripts/partner-directory.js" defer></script>`;

  return shell({
    route: '/embed',
    title: CONTENT_PAGES.find((page) => page.route === '/embed').title,
    description: CONTENT_PAGES.find((page) => page.route === '/embed').description,
    body,
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      url: `${SITE}/embed`,
      name: 'Embed the latest official file badge',
      description: 'Static SVG badges for the latest Irish visa decision files.',
      inLanguage: 'en',
      dateModified: asOf,
      isPartOf: { '@id': `${SITE}/#website` },
    },
  });
}

export function httpUrl(value) {
  const raw = String(value || '').trim();
  if (!/^https?:\/\//i.test(raw)) return '';
  try {
    return new URL(raw).href;
  } catch {
    return '';
  }
}

export function signed(value) {
  const number = Number(value) || 0;
  return number > 0 ? `+${num(number)}` : num(number);
}

export function reportTitle(office, entry) {
  // The dated permalinks rank on page one with no clicks, so the snippet names
  // the list, its date and its own count inside the 60-character limit.
  const decisions = Number(entry.decisions) || 0;
  const count = decisions ? ` — ${decisions.toLocaleString('en-IE')}` : '';
  return fitTitle([
    `${office.name} Irish visa decision list — ${shortDate(entry.report_date)}${count}`,
    `${office.name} Irish visa decision — ${shortDate(entry.report_date)}${count}`,
    `${office.name} Irish visa decision list — ${shortDate(entry.report_date).replace(/ \d{4}$/, '')}${count}`,
    `${office.name} Irish visa decision list`,
  ]);
}

export function reportsIndexPage(data) {
  const archive = reportArchiveStats(data);
  const asOf = archive.latest || latestStats(data).latestDate;
  const rows = archive.rows.slice().sort((a, b) =>
    String(b.entry.report_date).localeCompare(String(a.entry.report_date))
    || a.slug.localeCompare(b.slug));

  const tableRows = rows.map(({ slug, entry }) => {
    const office = data.bySlug.get(slug);
    const snapshot = SNAPSHOT_OFFICES.has(slug);
    const decisions = Number(entry.decisions) || 0;
    const approved = Number(entry.approved) || 0;
    const refused = Number(entry.refused) || 0;
    const date = String(entry.report_date).slice(0, 10);
    const source = reportSource(entry, office);
    const sourceHref = httpUrl(source.href);
    return `<tr>
          <th scope="row"><a href="/reports/${slug}/${date}">${esc(longDate(date))}</a></th>
          <td data-label="Office"><a href="/reports/${slug}">${esc(office ? office.name : slug)}</a>${snapshot ? ' <span class="small-note">(snapshot)</span>' : ''}</td>
          <td data-label="Decisions">${num(decisions)}</td>
          <td data-label="Approved">${num(approved)}</td>
          <td data-label="Refused">${num(refused)}</td>
          <td data-label="Approval rate">${pct(approved, decisions)}</td>
          <td data-label="Official source">${sourceHref ? `<a href="${esc(sourceHref)}" target="_blank" rel="noopener noreferrer">${esc(source.retired ? 'Official page' : 'Official source')}</a>` : '—'}</td>
          <td data-label="Tracker observed">${entry.fetched_at ? timeHTML(entry.fetched_at) : '—'}</td>
        </tr>`;
  }).join('\n        ');

  const officeLinks = data.offices.map((office) => {
    const history = reportHistory(officeEntries(data, office.slug));
    const isSnapshot = SNAPSHOT_OFFICES.has(office.slug);
    return `<li><a href="/${office.slug}-visa-decisions">${esc(office.name)} visa decisions</a> <span class="small-note">${num(history.length)} ${isSnapshot ? 'snapshot' : 'dated report'}${history.length === 1 ? '' : 's'}</span> · <a class="small-note" href="/reports/${office.slug}">report archive</a></li>`;
  }).join('\n        ');

  const body = `    ${breadcrumbNav([
    { name: 'Home', href: '/' },
    { name: 'Official report archive' },
  ])}
    <h1>Every official report in the archive</h1>
    <p class="page-meta">${num(archive.count)} reports &bull; ${num(archive.datedCount)} dated + ${num(archive.snapshotCount)} snapshot re-checks &bull; ${esc(shortDate(archive.earliest))} to ${esc(shortDate(archive.latest))}</p>

    <p class="page-lede">Each entry is one official report or snapshot check with its decision count, approval share, checksum and the file the office published.</p>

    <div class="study-grid">
      <div class="study-stat"><span class="status-kicker">Dated reports</span><strong>${num(archive.datedCount)}</strong><span>Across four dated-report offices</span></div>
      <div class="study-stat"><span class="status-kicker">Earliest report</span><strong>${esc(shortDate(archive.earliest))}</strong><span>Archive start</span></div>
      <div class="study-stat"><span class="status-kicker">Latest dated report</span><strong>${esc(shortDate(archive.datedLatest))}</strong><span>Snapshot re-checks excluded</span></div>
      <div class="study-stat"><span class="status-kicker">Latest snapshot</span><strong>${esc(shortDate(archive.snapshotLatest))}</strong><span>Beijing / Dublin check</span></div>
    </div>

    <section>
      <h2>Browse by office</h2>
      <ul class="report-office-list">
        ${officeLinks}
      </ul>
    </section>

    <section>
      <h2>All archived reports</h2>
      <div class="table-wrap table-row-link" role="region" aria-label="All archived official reports" tabindex="0">
        <table class="office-table stack-table">
          <caption>Newest first; each date opens the report page</caption>
          <thead><tr><th scope="col">Report date</th><th scope="col">Office</th><th scope="col">Decisions</th><th scope="col">Approved</th><th scope="col">Refused</th><th scope="col">Approval rate</th><th scope="col">Official source</th><th scope="col">Tracker observed</th></tr></thead>
          <tbody>
        ${tableRows || '<tr><td colspan="8">No dated reports are archived yet.</td></tr>'}
          </tbody>
        </table>
      </div>
      <p class="small-note"><strong>Official sources:</strong> every row links the office’s source file or live source page where one is recorded. The archive records what each office published; a missing date is a publication gap, never a reconstructed report. Beijing and Dublin publish live snapshots: their dates are the day the tracker checked an unchanged list, not a new dated decision report.</p>
      <nav class="page-nav related-pages" aria-label="Related pages"><strong>Related pages:</strong> <a href="/irish-visa-decisions-today">Newest files by office</a> &middot; <a href="/irish-visa-decisions-today#changes">What changed since the previous report</a> &middot; <a href="/data-study">Data study</a> &middot; <a href="/when-are-visa-decisions-published">Publication schedule</a> &middot; <a href="/about#press">Press &amp; citation</a> &middot; <a href="/status">Data status</a></nav>
    </section>`;

  return shell({
    route: '/reports',
    title: CONTENT_PAGES.find((page) => page.route === '/reports').title,
    description: CONTENT_PAGES.find((page) => page.route === '/reports').description,
    body,
    jsonLd: {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'CollectionPage',
          url: `${SITE}/reports`,
          name: 'Official report archive',
          description: 'Dated official Irish visa decision reports with counts, approval rates and source links.',
          inLanguage: 'en',
          dateModified: asOf,
          isPartOf: { '@id': `${SITE}/#website` },
          breadcrumb: {
            '@type': 'BreadcrumbList',
            itemListElement: [
              { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE}/` },
              { '@type': 'ListItem', position: 2, name: 'Official report archive', item: `${SITE}/reports` },
            ],
          },
        },
        reportsPageDatasetNode(data.manifest),
      ],
    },
  });
}

export function officeReportsPage(data, office) {
  const history = reportHistory(officeEntries(data, office.slug));
  const asOf = history.length ? String(history[0].entry.report_date).slice(0, 10) : String(office.report_date || '').slice(0, 10);
  const rows = history.map(({ entry, prior }) => {
    const decisions = Number(entry.decisions) || 0;
    const approved = Number(entry.approved) || 0;
    const refused = Number(entry.refused) || 0;
    const date = String(entry.report_date).slice(0, 10);
    const source = reportSource(entry, office);
    const sourceHref = httpUrl(source.href);
    const delta = prior ? decisions - (Number(prior.decisions) || 0) : null;
    return `<tr>
          <th scope="row"><a href="/reports/${office.slug}/${date}">${esc(longDate(date))}</a></th>
          <td data-label="Decisions">${num(decisions)}</td>
          <td data-label="Approved">${num(approved)}</td>
          <td data-label="Refused">${num(refused)}</td>
          <td data-label="Approval rate">${pct(approved, decisions)}</td>
          <td data-label="Change">${delta == null ? '—' : signed(delta)}</td>
          <td data-label="Official source">${sourceHref ? `<a href="${esc(sourceHref)}" target="_blank" rel="noopener noreferrer">${esc(source.retired ? 'Official page' : 'Official source')}</a>` : '—'}</td>
          <td data-label="Tracker observed">${entry.fetched_at ? timeHTML(entry.fetched_at) : '—'}</td>
        </tr>`;
  }).join('\n        ');

  const body = `    ${breadcrumbNav([
    { name: 'Home', href: '/' },
    { name: 'Reports', href: '/reports' },
    { name: `${office.name} reports` },
  ])}
    <h1>${esc(office.name)} official reports</h1>
    <p class="page-meta">${num(history.length)} ${SNAPSHOT_OFFICES.has(office.slug) ? 'snapshot check' : 'dated report'}${history.length === 1 ? '' : 's'} &bull; ${esc(office.basis)} &bull; Archive through ${esc(longDate(asOf))}</p>

    <p class="page-lede">The ${SNAPSHOT_OFFICES.has(office.slug) ? 'snapshot checks' : 'dated reports'} the tracker holds for ${esc(office.name)}. Each row opens the report page with its decision counts, approval share, checksum and official source. </p>

    <p class="study-downloads">
      <a class="btn primary" href="${office.route}">${esc(office.name)} office page</a>
      <a class="btn" href="/reports">All reports</a>
    </p>

    <section>
      <h2>${SNAPSHOT_OFFICES.has(office.slug) ? 'Snapshot checks' : 'Dated reports'}</h2>
      <div class="table-wrap table-row-link" role="region" aria-label="${esc(office.name)} dated reports" tabindex="0">
        <table class="office-table stack-table">
          <caption>Newest first; change compares the prior distinct report</caption>
          <thead><tr><th scope="col">Report date</th><th scope="col">Decisions</th><th scope="col">Approved</th><th scope="col">Refused</th><th scope="col">Approval rate</th><th scope="col">Change</th><th scope="col">Official source</th><th scope="col">Tracker observed</th></tr></thead>
          <tbody>
        ${rows || `<tr><td colspan="8">No ${SNAPSHOT_OFFICES.has(office.slug) ? 'snapshot checks' : 'dated reports'} are archived for this office yet.</td></tr>`}
          </tbody>
        </table>
      </div>
      <p class="small-note">${esc(office.basis)}. The report date is the file's own date or period end, not the date the tracker saw it. Every row links the official source where one is recorded.</p>
      <nav class="page-nav related-pages" aria-label="Related pages"><strong>Related pages:</strong> <a href="${office.route}">${esc(office.name)} decisions</a> &middot; <a href="/reports">All reports</a> &middot; <a href="/data-study">Data study</a> &middot; <a href="/">All pages</a></nav>
    </section>`;

  // The six archives used to share one sentence apart from the office name, so
  // each snippet repeated the same fifteen words and read as a duplicate in a
  // result list. Each description now follows that office's own publication
  // habit, with the archive's count and date span, so the wording and the
  // facts both differ between offices.
  const count = history.length;
  const through = longDate(asOf);
  const n = (noun) => `${num(count)} ${noun}${count === 1 ? '' : 's'}`;
  const reportDescriptions = {
    'new-delhi': () => `Irish visa reports from New Delhi: ${n('dated cumulative file')} through ${through}, with each file's count, approval rate, checksum and source.`,
    beijing: () => `Ireland visa decision reports from Beijing: ${n('snapshot check')} through ${through}, with each check's result, approval share, checksum and source.`,
    'abu-dhabi': () => `Ireland visa decision reports from Abu Dhabi: ${n('weekly file')} through ${through}, with each period's decisions, approval share, checksum and source.`,
    abuja: () => `Ireland visa decision reports from Abuja: ${n('weekly file')} through ${through}, with decision counts, approval rates, checksums and sources.`,
    ankara: () => `Ireland visa decision reports from Ankara: ${n('weekly OCR-extracted file')} through ${through}, each with its count, approval rate, checksum and source.`,
    dublin: () => `Ireland visa decision reports from Dublin: ${n('decision snapshot')} through ${through}, with each check's decisions, approval share, checksum and source.`,
  };
  const reportFallback = {
    'new-delhi': () => `New Delhi Ireland visa reports: ${n('dated cumulative file')} through ${through}, with counts, approval rates and sources.`,
    beijing: () => `Beijing Ireland visa reports: ${n('snapshot check')} through ${through}, with counts, approval share and sources.`,
    'abu-dhabi': () => `Abu Dhabi Ireland visa reports: ${n('weekly file')} through ${through}, with decisions, approval share and sources.`,
    abuja: () => `Abuja Ireland visa reports: ${n('weekly file')} through ${through}, with decision counts, approval rates and sources.`,
    ankara: () => `Ankara Ireland visa reports: ${n('weekly OCR-extracted file')} through ${through}, with counts, approval rates and sources.`,
    dublin: () => `Dublin Ireland visa reports: ${n('decision snapshot')} through ${through}, with decisions, approval share and sources.`,
  };
  const description = count
    ? fitDescription([reportDescriptions[office.slug](), reportFallback[office.slug](), `${office.name} Irish visa reports through ${longDate(asOf)}: ${n('report')} archived.`])
    : `${office.name} Ireland visa reports: none archived yet. ${office.cadence}.`;

  return shell({
    route: `/reports/${office.slug}`,
    title: `${office.name} Ireland Visa Decision Reports | Tracker`,
    description,
    body,
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      url: `${SITE}/reports/${office.slug}`,
      name: `${office.name} official reports`,
      inLanguage: 'en',
      dateModified: asOf || undefined,
      isPartOf: { '@id': `${SITE}/#website` },
      breadcrumb: {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE}/` },
          { '@type': 'ListItem', position: 2, name: 'Reports', item: `${SITE}/reports` },
          { '@type': 'ListItem', position: 3, name: `${office.name} reports`, item: `${SITE}/reports/${office.slug}` },
        ],
      },
    },
  });
}

export function reportDetailPage(data, office, entry, prior, next) {
  const date = String(entry.report_date).slice(0, 10);
  const decisions = Number(entry.decisions) || 0;
  const approved = Number(entry.approved) || 0;
  const refused = Number(entry.refused) || 0;
  const delta = prior ? decisions - (Number(prior.decisions) || 0) : null;
  const changed = Array.isArray(entry.changed) ? entry.changed.length : 0;
  const source = reportSource(entry, office);
  const sourceFile = httpUrl(source.href);
  const officialPage = httpUrl(office.source_url);
  const route = `/reports/${office.slug}/${date}`;
  const correctionHref = `/contact?office=${office.slug}&report_date=${date}&source_url=${encodeURIComponent(sourceFile || office.source_url)}#report-error`;
  const fresh = data.freshness && data.freshness.bySlug ? data.freshness.bySlug[office.slug] : null;
  const currentWarning = fresh && fresh.status === 'error'
    ? 'Source unavailable'
    : fresh && fresh.overdue ? 'Report overdue' : '';
  const currentWarningHtml = currentWarning
    ? `\n    <p class="callout callout-warning"><strong>Latest office check: ${esc(currentWarning)}.</strong> This page preserves the last successful report${fresh.last_success_label ? ` (${esc(fresh.last_success_label)})` : ''}. <a href="/status">See office status</a>.</p>`
    : '';

  const body = `    ${breadcrumbNav([
    { name: 'Home', href: '/' },
    { name: 'Reports', href: '/reports' },
    { name: office.name, href: `/reports/${office.slug}` },
    { name: longDate(date) },
  ])}
    ${currentWarningHtml}
    <h1>${esc(office.name)} visa decisions — ${esc(longDate(date))}</h1>
    <p class="page-meta">${esc(office.basis)} &bull; ${num(decisions)} decisions &bull; Independent and unofficial</p>

    <nav class="page-nav report-nav" aria-label="Report navigation">
      ${next ? `<a href="/reports/${office.slug}/${String(next.report_date).slice(0, 10)}">Newer report: ${esc(longDate(next.report_date))}</a>` : 'Newer report: none'} &middot;
      <a href="/reports/${office.slug}">All ${esc(office.name)} reports</a> &middot;
      ${prior ? `<a href="/reports/${office.slug}/${String(prior.report_date).slice(0, 10)}">Older report: ${esc(longDate(prior.report_date))}</a>` : 'Older report: none'}
    </nav>

    <p class="page-lede">The ${esc(office.name)} official file dated ${esc(longDate(date))} records ${num(decisions)} decisions: ${num(approved)} approved and ${num(refused)} refused. This page preserves the dated report and its source link; it is not an individual decision notice.</p>

    <div class="status-grid">
      <div class="status-card"><span class="status-kicker">Decisions</span><strong>${num(decisions)}</strong><span>In this report</span></div>
      <div class="status-card"><span class="status-kicker">Approved</span><strong>${num(approved)}</strong><span>${pct(approved, decisions)} of decisions</span></div>
      <div class="status-card"><span class="status-kicker">Refused</span><strong>${num(refused)}</strong><span>${pct(refused, decisions)} of decisions</span></div>
      <div class="status-card"><span class="status-kicker">Change</span><strong>${delta == null ? '—' : signed(delta)}</strong><span>${prior ? `vs ${esc(shortDate(prior.report_date))}` : 'Earliest archived report'}</span></div>
    </div>

    <section>
      <h2>Report details</h2>
      <div class="table-wrap" role="region" aria-label="${esc(office.name)} report details" tabindex="0">
        <table class="office-table meta-table">
          <caption>Report identity and provenance</caption>
          <tbody>
            <tr><th>Office</th><td><a href="${office.route}">${esc(office.name)}</a></td></tr>
            <tr><th>Report date</th><td><time datetime="${date}">${esc(longDate(date))}</time></td></tr>
            <tr><th>Observed by tracker</th><td>${entry.fetched_at ? timeHTML(entry.fetched_at) : 'Not recorded'}<br><span class="small-note">When the tracker fetched the file, not the publication time.</span></td></tr>
            <tr><th>Report basis</th><td>${esc(office.basis)}</td></tr>
            <tr><th>Checksum</th><td><code>${esc(entry.checksum || '—')}</code></td></tr>
            <tr><th>Source file</th><td>${sourceFile ? `<a href="${esc(sourceFile)}" target="_blank" rel="noopener noreferrer">${source.retired ? 'Open the official source page' : 'Open the official file'}</a>` : 'No file URL recorded'}</td></tr>
            <tr><th>Official page</th><td>${officialPage ? `<a href="${esc(officialPage)}" target="_blank" rel="noopener noreferrer">${esc(office.name)} official page</a>` : '—'}</td></tr>
          </tbody>
        </table>
      </div>
      <p class="small-note correction-cta">See a wrong or missing row? <a href="${esc(correctionHref)}">Report a correction for this report</a> with the office and report date already filled in. Keep application numbers private; the public ledger only shows file differences.</p>
    </section>

    <section>
      <h2>Change from the prior report</h2>
      ${prior ? `<p>This report follows the ${esc(shortDate(prior.report_date))} report. The decision count ${delta >= 0 ? 'rose' : 'fell'} by ${num(Math.abs(delta))}.${office.basis.startsWith('Cumulative') ? ' For a cumulative file, net growth is the meaningful change; the added/removed counters describe the tracker\'s row diff and can be zero on an initial or cumulative import.' : ''}</p>
      <div class="table-wrap" role="region" aria-label="Change from the prior report" tabindex="0">
        <table class="office-table meta-table">
          <caption>Difference recorded by the tracker</caption>
          <tbody>
            <tr><th>Prior report</th><td><a href="/reports/${office.slug}/${String(prior.report_date).slice(0, 10)}">${esc(longDate(prior.report_date))}</a></td></tr>
            <tr><th>Prior decisions</th><td>${num(prior.decisions)}</td></tr>
            <tr><th>Net change in decisions</th><td>${signed(delta)}</td></tr>
            <tr><th>Added rows (tracker row diff)</th><td>${entry.added == null ? 'Not recorded' : num(entry.added)}</td></tr>
            <tr><th>Removed rows</th><td>${entry.removed == null ? 'Not recorded' : num(entry.removed)}</td></tr>
            <tr><th>Changed outcomes</th><td>${changed ? num(changed) : 'None recorded'}</td></tr>
          </tbody>
        </table>
      </div>` : '<p>This is the earliest archived report for this office, so there is no prior report to compare.</p>'}
    </section>

    <section>
      <h2>How to use this page</h2>
      <p>Use the report counts to verify a published figure, or follow the source file to the office's own document. To check one application number, use <a href="/visa?tab=search&amp;office=${office.slug}">office search</a> with the number from your receipt.</p>
      <p>A missing number is not a refusal. The report records decisions, not passport collection, and the official document remains the authority.</p>
      <nav class="page-nav related-pages" aria-label="Related pages"><strong>Related pages:</strong> <a href="/reports/${office.slug}">${esc(office.name)} report archive</a> &middot; <a href="${office.route}">${esc(office.name)} office page</a> &middot; <a href="/reports">All reports</a> &middot; <a href="/irish-visa-decisions-today#changes">What changed since the previous report</a> &middot; <a href="/data-study">Data study</a> &middot; <a href="/">All pages</a></nav>
    </section>`;

  // A result snippet shows about 155 characters. The office name and the three
  // counts set the length, so a long name pushes the sentence over. Drop the
  // word "Ireland" only for an office that would not fit with it: the title and
  // body still name the country, and the shorter snippets stay as written.
  const facts = `${num(decisions)} decisions: ${num(approved)} approved and ${num(refused)} refused, with the official source file.`;
  const fullDescription = `The ${office.name} Ireland visa decision report dated ${longDate(date)} records ${facts}`;
  const description = fitDescription([
    fullDescription,
    `The ${office.name} visa decision report dated ${longDate(date)} records ${facts}`,
    `${office.name} Ireland visa decision report dated ${longDate(date)}: ${num(decisions)} decisions, ${num(approved)} approved and ${num(refused)} refused.`,
    `${office.name} visa decision report dated ${longDate(date)}: ${num(decisions)} decisions, ${num(approved)} approved, ${num(refused)} refused.`,
    `${office.name} Ireland visa decision report dated ${longDate(date)}: ${num(decisions)} decisions.`,
    `${office.name} Irish visa decision report dated ${longDate(date)}.`,
  ]);

  return shell({
    route,
    title: reportTitle(office, entry),
    description,
    body,
    robots: DATE_PAGE_ROBOTS,
    jsonLd: {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'WebPage',
          '@id': `${SITE}${route}#webpage`,
          url: `${SITE}${route}`,
          name: `${office.name} Ireland visa decisions — ${longDate(date)}`,
          description: `${num(decisions)} decisions in the ${office.name} official report dated ${longDate(date)}.`,
          inLanguage: 'en',
          isPartOf: { '@id': `${SITE}/#website` },
          dateModified: date,
        },
        {
          '@type': 'BreadcrumbList',
          '@id': `${SITE}${route}#breadcrumb`,
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'Tracker', item: `${SITE}/` },
            { '@type': 'ListItem', position: 2, name: 'Reports', item: `${SITE}/reports` },
            { '@type': 'ListItem', position: 3, name: office.name, item: `${SITE}/reports/${office.slug}` },
            { '@type': 'ListItem', position: 4, name: longDate(date), item: `${SITE}${route}` },
          ],
        },
      ],
    },
  });
}

export function badgeStatus(fresh) {
  if (!fresh) return { label: 'Snapshot', fill: '#e5e7eb', ink: '#374151' };
  if (fresh.status === 'error' || fresh.attention || fresh.stale) {
    return { label: 'Check status', fill: '#fef3c7', ink: '#92400e' };
  }
  return { label: 'Current', fill: '#d1fae5', ink: '#065f46' };
}

export function badgeSvg(office, fresh) {
  const decisions = Number(office.decisions) || 0;
  const approved = Number(office.approved) || 0;
  const title = badgeAlt(office);
  const checked = fresh && fresh.last_success_label
    ? ` Last office file check ${fresh.last_success_label}.`
    : '';
  const basis = fresh && fresh.status === 'error'
    ? ' The latest check failed, so this is not a live reading.'
    : ' Static snapshot, not a live feed.';
  const status = badgeStatus(fresh);
  const desc = `${title}. ${status.label}.${checked}${basis}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="340" height="100" viewBox="0 0 340 100" role="img" aria-labelledby="badge-title badge-desc">
  <title id="badge-title">${esc(office.name)} latest official visa decision file</title>
  <desc id="badge-desc">${esc(desc)}</desc>
  <rect width="340" height="100" rx="10" fill="#ffffff" stroke="#e2e8f0"/>
  <rect x="0" y="0" width="6" height="100" rx="3" fill="#059669"/>
  <text x="22" y="26" font-family="Inter, Segoe UI, Helvetica, Arial, sans-serif" font-size="9.5" font-weight="700" letter-spacing="1.1" fill="#6b7280">IRISH VISA DECISION TRACKER</text>
  <rect x="262" y="14" width="66" height="18" rx="9" fill="${status.fill}"/>
  <text x="295" y="27" text-anchor="middle" font-family="Inter, Segoe UI, Helvetica, Arial, sans-serif" font-size="9" font-weight="700" fill="${status.ink}">${status.label}</text>
  <text x="22" y="50" font-family="Inter, Segoe UI, Helvetica, Arial, sans-serif" font-size="18" font-weight="700" fill="#111827">${esc(office.name)}</text>
  <text x="22" y="71" font-family="Inter, Segoe UI, Helvetica, Arial, sans-serif" font-size="11.5" fill="#4b5563">${esc(shortDate(office.report_date))} &#183; ${num(decisions)} decisions &#183; ${pct(approved, decisions)} approved</text>
  <text x="318" y="88" text-anchor="end" font-family="Inter, Segoe UI, Helvetica, Arial, sans-serif" font-size="9.5" fill="#6b7280">Latest official file</text>
</svg>
`;
}

export function allBadgeSvg(data) {
  const stats = latestStats(data);
  const statuses = data.offices.map((office) => badgeStatus(data.freshness.bySlug[office.slug]));
  const status = statuses.some((item) => item.label !== 'Current')
    ? { label: 'Check status', fill: '#fef3c7', ink: '#92400e' }
    : { label: 'Current', fill: '#d1fae5', ink: '#065f46' };
  const desc = `All six Irish visa offices: ${num(stats.decisions)} decisions in the latest official files, ${longDate(stats.latestDate)}. ${status.label}. Static snapshot, not a live feed.`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="340" height="100" viewBox="0 0 340 100" role="img" aria-labelledby="badge-title badge-desc">
  <title id="badge-title">All six Irish visa offices — latest official files</title>
  <desc id="badge-desc">${esc(desc)}</desc>
  <rect width="340" height="100" rx="10" fill="#ffffff" stroke="#e2e8f0"/>
  <rect x="0" y="0" width="6" height="100" rx="3" fill="#059669"/>
  <text x="22" y="26" font-family="Inter, Segoe UI, Helvetica, Arial, sans-serif" font-size="9.5" font-weight="700" letter-spacing="1.1" fill="#6b7280">IRISH VISA DECISION TRACKER</text>
  <rect x="262" y="14" width="66" height="18" rx="9" fill="${status.fill}"/>
  <text x="295" y="27" text-anchor="middle" font-family="Inter, Segoe UI, Helvetica, Arial, sans-serif" font-size="9" font-weight="700" fill="${status.ink}">${status.label}</text>
  <text x="22" y="50" font-family="Inter, Segoe UI, Helvetica, Arial, sans-serif" font-size="18" font-weight="700" fill="#111827">All six offices</text>
  <text x="22" y="71" font-family="Inter, Segoe UI, Helvetica, Arial, sans-serif" font-size="11.5" fill="#4b5563">${esc(shortDate(stats.latestDate))} &#183; ${num(stats.decisions)} decisions &#183; ${pct(stats.approved, stats.decisions)} approved</text>
  <text x="318" y="88" text-anchor="end" font-family="Inter, Segoe UI, Helvetica, Arial, sans-serif" font-size="9.5" fill="#6b7280">Latest official files</text>
</svg>
`;
}

export function officeSummaryCsv(data) {
  const rows = [[
    'office', 'slug', 'latest_report_date', 'decisions', 'approved', 'refused',
    'approval_rate', 'archive_decisions', 'archived_report_dates',
    'earliest_report_date', 'latest_archive_date', 'source_url',
  ]];
  for (const office of data.offices) {
    const history = distinctReports(officeEntries(data, office.slug));
    const dates = history.map((entry) => String(entry.report_date).slice(0, 10)).sort();
    const decisions = Number(office.decisions) || 0;
    const approved = Number(office.approved) || 0;
    rows.push([
      office.name,
      office.slug,
      String(office.report_date || '').slice(0, 10),
      decisions,
      approved,
      Number(office.refused) || 0,
      pct(approved, decisions),
      Number(office.archive_decisions) || decisions,
      history.length,
      dates[0] || '',
      dates[dates.length - 1] || '',
      office.source_url || '',
    ]);
  }
  return csv(rows);
}

export function monthlyVolumeCsv(monthly) {
  const rows = [['month', 'label', 'abu_dhabi', 'abuja', 'ankara', 'new_delhi_file_growth', 'total']];
  for (const bucket of monthly) {
    rows.push([
      bucket.month,
      bucket.label,
      bucket.byOffice['abu-dhabi'] || 0,
      bucket.byOffice.abuja || 0,
      bucket.byOffice.ankara || 0,
      bucket.byOffice['new-delhi'] || 0,
      bucket.total,
    ]);
  }
  return csv(rows);
}

export function newDelhiGrowthCsv(growth) {
  const rows = [['report_date', 'cumulative_decisions', 'added_since_prior_file', 'approved', 'refused', 'approval_rate', 'source_file', 'checksum']];
  for (const row of growth) {
    rows.push([
      row.report_date,
      row.decisions,
      row.added == null ? '' : row.added,
      row.approved,
      row.refused,
      pct(row.approved, row.decisions),
      row.source_file,
      row.checksum,
    ]);
  }
  return csv(rows);
}

export function snapshotMetadata(data, asOf) {
  const stats = latestStats(data);
  return {
    title: 'Irish Visa Decision Tracker: published visa decisions by office',
    version: asOf,
    data_date: asOf,
    generated_from: [
      '/data/data_manifest.json',
      '/data/reports/index.json',
      ...OFFICE_ORDER.map((slug) => `/data/embassy-${slug}.json`),
    ],
    totals: {
      offices: stats.offices.length,
      decisions: stats.decisions,
      approved: stats.approved,
      refused: stats.refused,
      approval_rate: `${stats.rate.toFixed(1)}%`,
    },
    offices: stats.offices.map((office) => ({
      slug: office.slug,
      name: office.name,
      report_date: String(office.report_date || '').slice(0, 10),
      decisions: Number(office.decisions) || 0,
      approved: Number(office.approved) || 0,
      refused: Number(office.refused) || 0,
      approval_rate: pct(office.approved, office.decisions),
      source_url: office.source_url || '',
    })),
    licence: 'Charts and compiled tables may be reused with attribution. Underlying decisions remain the publications of the Irish embassies and the Immigration Service Delivery. Source code is MIT licensed.',
    citation_file: '/data/snapshots/' + asOf + '/CITATION.cff',
    zenodo_metadata: '/data/snapshots/' + asOf + '/zenodo.json',
    doi: null,
    doi_note: 'A DOI requires deposit with Zenodo using the maintainer\'s account. This snapshot, CITATION.cff and zenodo.json are the deposit-ready record.',
  };
}

export function citationCff(data, asOf) {
  const stats = latestStats(data);
  return `cff-version: 1.2.0
message: If you use this dataset, please cite it using the metadata below.
title: "Irish Visa Decision Tracker: published visa decisions by office"
type: dataset
authors:
  - family-names: Soni
    given-names: Parth
version: "${asOf}"
date-released: "${asOf}"
url: "${SITE}/data-study"
repository-code: "https://github.com/parth-soni-10/Irish-Visa-Tracker"
license-url: "${SITE}/terms"
abstract: "Published Irish visa decision counts for New Delhi, Beijing, Dublin, Abu Dhabi, Abuja and Ankara, compiled from the offices' official files. Latest files contain ${num(stats.decisions)} decisions across ${stats.offices.length} offices."
keywords:
  - Irish visa
  - visa decisions
  - immigration data
  - Ireland
`;
}

export function zenodoMetadata(data, asOf) {
  const stats = latestStats(data);
  return `${JSON.stringify({
    title: 'Irish Visa Decision Tracker: published visa decisions by office',
    description: `Published Irish visa decision counts for New Delhi, Beijing, Dublin, Abu Dhabi, Abuja and Ankara, compiled from the offices' official files. Version ${asOf} contains ${num(stats.decisions)} decisions in the latest files across ${stats.offices.length} offices. The tracker is independent and unofficial; underlying decisions remain the publications of the Irish embassies and the Immigration Service Delivery.`,
    creators: [{ name: 'Soni, Parth' }],
    publication_date: asOf,
    version: asOf,
    access_right: 'open',
    keywords: ['Irish visa', 'visa decisions', 'immigration data', 'Ireland'],
    related_identifiers: [
      { identifier: `${SITE}/data-study`, relation: 'isDocumentedBy', scheme: 'url' },
      { identifier: `${SITE}/data/snapshots/${asOf}/metadata.json`, relation: 'isSupplementedBy', scheme: 'url' },
    ],
  }, null, 2)}\n`;
}

