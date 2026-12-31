import { timeHTML } from '../data/freshness.mjs';
import { expectedAfter, expectedDate } from '../../shared/publication-schedule.js';
import { longDate } from '../../shared/dates.js';
import { reportSource } from './report-sources.mjs';
import { distinctReports } from './report-entries.mjs';
import { SITE, CONTENT_PAGES, canonicalFreshnessHTML, publicationDateCopy, officeEntries, reportHistory, latestStats, monthlyVolume, newDelhiFileGrowth, reportArchiveStats, pct, num, shortDate, weekdayDate, esc, shell, wilsonInterval, approvalChart, approvalBars, volumeBars, firstMonthLabel } from './insight-data.mjs';
import { fitDescription, fitTitle } from './serp-fit.mjs';
import { aiAnswersBlock } from './ai-answers.mjs';
import { dataPageDatasetNode, studyDatasetNode, todayDatasetNode } from './dataset-schema.mjs';
import { buildStudyCharts } from './data-study-charts.mjs';

export function studySeo(stats) {
  const decisions = Number(stats && stats.series && stats.series.decisions) || 0;
  const latestDate = String(stats && stats.latestDate || '').slice(0, 10);
  const earliestDate = String(stats && stats.earliestDate || '').slice(0, 10);
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(latestDate);
  const fallbackTitle = 'Irish visa approval rates by office | Tracker';
  const fallbackDescription = 'Approval rates for six Irish visa offices from the latest official files. Not a prediction.';
  if (!decisions || !validDate) return { title: fallbackTitle, description: fallbackDescription };
  const title = fitTitle([
    `Irish visa approval rates: ${num(decisions)} decisions, ${shortDate(latestDate)}`,
    `Irish visa approval rates: ${num(decisions)} decisions`,
    'Irish visa approval rates by office | Tracker',
  ]);
  const firstDay = longDate(earliestDate).replace(/ \d{4}$/, '');
  const sameMonth = earliestDate.slice(0, 7) === latestDate.slice(0, 7);
  const dateRange = earliestDate && earliestDate !== latestDate
    ? (sameMonth
      ? `${Number(earliestDate.slice(8, 10))} to ${longDate(latestDate)}`
      : `${firstDay} to ${longDate(latestDate)}`)
    : longDate(latestDate);
  const description = fitDescription([
    `Approval rates for six Irish visa offices: ${num(decisions)} decisions in the latest cumulative and snapshot files, dated ${dateRange}. Not a prediction.`,
    `Approval rates for six Irish visa offices: ${num(decisions)} decisions, dated ${dateRange}. Not a prediction.`,
    `Approval rates for six Irish visa offices: ${num(decisions)} decisions in the latest files. Not a prediction.`,
    fallbackDescription,
  ]);
  return { title, description };
}

export function studyPage(data) {
  const stats = latestStats(data);
  const monthly = monthlyVolume(data);
  const growth = newDelhiFileGrowth(data);
  const archive = reportArchiveStats(data);
  const datedTotal = monthly.reduce((sum, bucket) => sum + bucket.total, 0);
  const growthTotal = growth.reduce((sum, row) => sum + Math.max(0, row.added || 0), 0);
  const asOf = stats.latestDate || String(data.meta.fileDate || '').slice(0, 10);
  const { title: studyTitle, description: studyDescription } = studySeo(stats);
  const updatedLabel = asOf
    ? `Updated <time datetime="${esc(asOf)}">${esc(longDate(asOf))}</time> &bull; `
    : '';
  const closing = Array.isArray(data.meta.closureDates) ? data.meta.closureDates.slice() : [];
  const charts = buildStudyCharts(data);
  const chartPayload = JSON.stringify(charts).replace(/</g, '\\u003c');
  const blockedOffices = charts.blocked;
  const joinOfficeNames = (items) => {
    const names = (items || []).filter(Boolean);
    if (names.length <= 1) return names[0] || '';
    return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  };
  const blockedChartNote = blockedOffices
    .map((office) => `${esc(office.name)} uses its last stored snapshot dated ${esc(longDate(office.reportDate))} (${num(office.decisions)} decisions) because its source is blocked with ${esc(office.blockedReason)}.`)
    .join(' ');
  const blockedCallout = blockedOffices.length
    ? `<div class="callout study-blocked-note" data-study-blocked>\n        ${blockedOffices.map((office) => `<p><strong>${esc(office.name)}'s source is blocked with ${esc(office.blockedReason)}.</strong> Last stored snapshot dated ${esc(longDate(office.reportDate))}: ${num(office.decisions)} decisions, ${num(office.approved)} approved, ${num(office.refused)} refused (${pct(office.approved, office.decisions)} approval share). It is not plotted over time because its source cannot be read; newer official data may exist.</p>`).join('\n        ')}\n      </div>`
    : '';
  const plottedHistoryNames = joinOfficeNames(charts.timeSeries.map((series) => series.name));
  const historyAriaLabel = `Line chart of decisions in archived official reports over time for ${plottedHistoryNames || 'the tracked offices'}.${blockedOffices.length ? ` ${blockedOffices.map((office) => `${office.name} is not plotted because its source is blocked with ${office.blockedReason}.`).join(' ')}` : ''}`;
  const historyBlockedNote = blockedOffices
    .map((office) => `${esc(office.name)} is not plotted because its source is blocked with ${esc(office.blockedReason)}; its last stored values are shown above.`)
    .join(' ');
  const decisionsAriaLabel = `Bar chart of decisions in the latest stored official file for all six offices.${blockedOffices.length ? ` ${blockedOffices.map((office) => `${office.name} uses its last stored snapshot dated ${longDate(office.reportDate)}.`).join(' ')}` : ''}`;
  const comparisonRows = charts.offices.map((office) => `<tr data-study-office="${esc(office.slug)}">
          <th scope="row"><a href="${office.route}">${esc(office.name)}</a></th>
          <td>${esc(office.basis)}</td>
          <td>${office.reportDate ? `<time datetime="${esc(office.reportDate)}">${esc(longDate(office.reportDate))}</time>` : '—'}</td>
          <td>${office.lastSuccessAt ? timeHTML(office.lastSuccessAt) : '—'}</td>
          <td>${office.blocked ? `<span class="status-pill is-error">${esc(office.statusLabel)}</span>` : esc(office.statusLabel)}</td>
          <td>${num(office.decisions)}</td>
          <td>${num(office.approved)}</td>
          <td>${num(office.refused)}</td>
          <td>${office.approvalShare == null ? '—' : `${office.approvalShare.toFixed(1)}%`}</td>
        </tr>`).join('\n        ');

  const rateRows = data.offices
    .filter((office) => Number(office.decisions) > 0)
    .map((office) => {
      const decisions = Number(office.decisions) || 0;
      const approved = Number(office.approved) || 0;
      const refused = Number(office.refused) || 0;
      return `<tr>
          <th scope="row"><a href="${office.route}">${esc(office.name)}</a></th>
          <td>${esc(office.basis)}</td>
          <td>${num(decisions)}</td>
          <td>${num(approved)}</td>
          <td>${num(refused)}</td>
          <td>${pct(approved, decisions)}</td>
          <td>${wilsonInterval(approved, decisions)}</td>
        </tr>`;
    }).join('\n        ');

  const monthRows = monthly.map((bucket) => `<tr>
          <th scope="row">${esc(bucket.label)}</th>
          <td>${num(bucket.byOffice['abu-dhabi'] || 0)}</td>
          <td>${num(bucket.byOffice.abuja || 0)}</td>
          <td>${num(bucket.byOffice.ankara || 0)}</td>
          <td>${num(bucket.byOffice['new-delhi'] || 0)}</td>
          <td><strong>${num(bucket.total)}</strong></td>
        </tr>`).join('\n        ');

  const growthRows = growth.map((row) => `<tr>
          <th scope="row"><a href="/reports/new-delhi/${esc(row.report_date)}">${esc(longDate(row.report_date))}</a></th>
          <td>${num(row.decisions)}</td>
          <td>${row.added == null ? '—' : `+${num(row.added)}`}</td>
          <td>${pct(row.approved, row.decisions)}</td>
        </tr>`).join('\n        ');

  const sourceRows = data.offices.map((office) => {
    const count = reportHistory(officeEntries(data, office.slug)).length;
    return `<tr>
          <th scope="row">${esc(office.name)}</th>
          <td>${esc(office.basis)}</td>
          <td>${count ? num(count) : '—'}</td>
          <td><a href="${esc(office.source_url || office.route)}" target="_blank" rel="noopener noreferrer">Official page</a></td>
        </tr>`;
  }).join('\n        ');

  const body = `    <h1>Irish visa approval rates by office</h1>
    <p class="page-meta">${updatedLabel}2026 edition &bull; ${num(stats.period.decisions)} dated decisions in the latest weekly reports &bull; ${num(stats.series.decisions)} rows in the cumulative and snapshot files &bull; Independent and unofficial</p>
    <p class="page-freshness small-note"><strong>Data freshness:</strong> ${canonicalFreshnessHTML(data, { current: true })}. <a href="/status">All six offices</a>.</p>

    <p class="page-lede">Six Irish visa offices publish decision files, each in a different shape: New Delhi a cumulative daily spreadsheet, three embassies weekly PDF reports, Dublin a Tuesday snapshot and Beijing an irregular cumulative file. This study measures what those files actually contain — published decisions, not the probability that any one application will be approved.</p>

    <p class="small-note author-line">By <a href="/about">Parth Soni</a> in Dublin. Independent and unofficial: not an Irish government or visa service page.</p>

    <p class="small-note">This study uses the same six-office files as the tracker. For the live New Delhi count and checked time, see <a href="/status">Data status</a>; to query the underlying rows, use <a href="/visa?tab=history">History</a>.</p>

    <section id="office-comparison">
      <h2>Six-office comparison</h2>
      <p>This comparison puts the latest stored file from all six offices side by side, using the same manifest, freshness and archived-report files as the rest of this page. The approval share is approved published rows divided by all decided rows in that office's latest stored file. It describes the file, not the applicant, and is not an approval rate.</p>
      ${blockedCallout}
      <div class="table-wrap" role="region" aria-label="Six-office comparison" tabindex="0">
        <table class="office-table">
          <caption>Newest report date, last successful check, decisions and approval share by office</caption>
          <thead><tr><th scope="col">Office</th><th scope="col">Report basis</th><th scope="col">Newest report date</th><th scope="col">Last successful check</th><th scope="col">Status</th><th scope="col">Decisions</th><th scope="col">Approved</th><th scope="col">Refused</th><th scope="col">Approval share</th></tr></thead>
          <tbody>
        ${comparisonRows}
          </tbody>
        </table>
      </div>
      <p class="small-note">The newest report date is the date printed on each office's latest stored file. The last successful check is the latest time the tracker could read that office's source. Approval share is a share of published rows, not an approval rate, and it does not control for visa category, nationality or application date.</p>
      <div class="study-charts">
        <figure class="study-chart-figure">
          <figcaption>Decisions per office — latest stored official file</figcaption>
          <div class="study-chart-frame"><canvas id="study-chart-decisions" role="img" aria-label="${esc(decisionsAriaLabel)}">Decisions per office chart. The exact values are in the comparison table above.</canvas></div>
          <p class="small-note">${blockedChartNote}</p>
        </figure>
        <figure class="study-chart-figure">
          <figcaption>Approved and refused decisions per office — latest stored official file</figcaption>
          <div class="study-chart-frame"><canvas id="study-chart-outcomes" role="img" aria-label="Stacked bar chart of approved and refused decisions in the latest stored official file for all six offices.">Approved and refused decisions per office chart. The exact values are in the comparison table above.</canvas></div>
          <p class="small-note">${blockedChartNote}</p>
        </figure>
        <figure class="study-chart-figure">
          <figcaption>Approval share of published rows by office — not an approval rate</figcaption>
          <div class="study-chart-frame"><canvas id="study-chart-approval-share" role="img" aria-label="Bar chart of approval share of published rows for all six offices. This is not an approval rate.">Approval share by office chart. The exact values are in the comparison table above.</canvas></div>
          <p class="small-note">${blockedChartNote ? `${blockedChartNote} ` : ''}Approval share is approved published rows divided by all decided rows in the latest stored file, not the chance that any application will be approved.</p>
        </figure>
        <figure class="study-chart-figure">
          <figcaption>Decisions over time per office — archived official reports (log scale)</figcaption>
          <div class="study-chart-frame"><canvas id="study-chart-history" role="img" aria-label="${esc(historyAriaLabel)}">Decisions over time per office chart. Each point is an archived official report date.</canvas></div>
          <p class="small-note">Each point is one archived official report date from the report archive. New Delhi publishes a cumulative file and Beijing publishes cumulative snapshots, so a point is the size of that file or snapshot. Abu Dhabi, Abuja and Ankara publish period reports, so a point is the decisions in that report. ${historyBlockedNote ? `${historyBlockedNote} ` : ''}The log scale keeps the wide range of file sizes and period reports readable; read exact values in the table above.</p>
        </figure>
      </div>
      <script type="application/json" id="study-chart-data">${chartPayload}</script>
    </section>

    <section>
      <h2>Approval rates by office</h2>
      <p>The approval share is the number of <strong>approved</strong> rows divided by all decided rows in the latest file the office published. It describes the file, not the applicant. The offices publish different things: New Delhi's file is cumulative, so its rate covers every decision in the file, while Abu Dhabi's latest PDF covers one reporting period.</p>
      <p>Compare the source file and decision series behind each rate: <a href="/new-delhi-visa-decisions">New Delhi</a> &middot; <a href="/beijing-visa-decisions">Beijing</a> &middot; <a href="/abu-dhabi-visa-decisions">Abu Dhabi</a> &middot; <a href="/abuja-visa-decisions">Abuja</a> &middot; <a href="/ankara-visa-decisions">Ankara</a> &middot; <a href="/dublin-visa-decisions">Dublin</a>.</p>
      ${approvalBars(data)}
      <div class="table-wrap" role="region" aria-label="Approval rate by office" tabindex="0">
        <table class="office-table">
          <caption>Latest official file by office</caption>
          <thead><tr><th scope="col">Office</th><th scope="col">Report basis</th><th scope="col">Decisions</th><th scope="col">Approved</th><th scope="col">Refused</th><th scope="col">Approval rate</th><th scope="col">95% interval</th></tr></thead>
          <tbody>
        ${rateRows}
          </tbody>
        </table>
      </div>
      <p class="small-note">A high or low rate is a property of the published rows. It is not an approval probability and does not control for visa category, nationality or application date, because those fields are not in the public files. The 95% interval is a Wilson score interval for the published share: it shows how much the rate could move from sampling alone, not a range for any applicant. A small weekly report can move several points on a handful of decisions, so compare the interval rather than the headline rate.</p>
    </section>

    <section>
      <h2>How much each office publishes</h2>
      <p>Only three offices publish decisions with a genuine decision or reporting-period date: Abu Dhabi, Abuja and Ankara. The chart adds New Delhi's measured file growth between archived official-file dates. Dublin and Beijing publish snapshots, so counting their rows by month would double-count the same decisions and is excluded here.</p>
      ${monthly.length ? volumeBars(monthly) : '<p class="callout">No dated report volume is available yet.</p>'}
      ${monthly.length ? `<div class="table-wrap" role="region" aria-label="Dated decisions by month" tabindex="0">
        <table class="office-table">
          <caption>Dated decisions by month and office</caption>
          <thead><tr><th scope="col">Month</th><th scope="col">Abu Dhabi</th><th scope="col">Abuja</th><th scope="col">Ankara</th><th scope="col">New Delhi file growth</th><th scope="col">Total</th></tr></thead>
          <tbody>
        ${monthRows}
          </tbody>
        </table>
      </div>` : ''}
      <p class="small-note">Dated reports currently cover ${num(datedTotal)} decisions. New Delhi's figure is the increase in the cumulative file between two archived file dates, so a gap between file dates combines several days. Abu Dhabi's dated archive begins in ${esc(firstMonthLabel(monthly, 'abu-dhabi') || 'September 2026')}, Ankara's in ${esc(firstMonthLabel(monthly, 'ankara') || 'October 2026')} and Abuja's in ${esc(firstMonthLabel(monthly, 'abuja') || 'January 2026')}, so the monthly series is not a complete year.</p>
    </section>

    <section>
      <h2>What ${num(growth.length ? growth[growth.length - 1].decisions : 0)} New Delhi decisions show</h2>
      <p>New Delhi's file is cumulative: every morning's spreadsheet contains every 2026 decision to date. The archive holds ${growth.length} file dates, which makes the file's growth measurable even though the tracker's searchable rows are stamped with the date the tracker saw them.</p>
      <div class="table-wrap" role="region" aria-label="New Delhi official file growth" tabindex="0">
        <table class="office-table">
          <caption>New Delhi cumulative file, archived dates</caption>
          <thead><tr><th scope="col">Official file date</th><th scope="col">Cumulative decisions</th><th scope="col">Added since prior file</th><th scope="col">Approval rate</th></tr></thead>
          <tbody>
        ${growthRows || '<tr><td colspan="4">No archived New Delhi file dates yet.</td></tr>'}
          </tbody>
        </table>
      </div>
      <p class="small-note">Across the archived file dates the cumulative total grew by ${num(growthTotal)} decisions. The first archived file is the initial import, so it is shown as a level rather than a one-day increase.</p>
    </section>

    <section>
      <h2>Closures and seasonal reading</h2>
      <p>The tracker records ${closing.length} Irish public-holiday closure dates for 2026. Embassies also observe local holidays, so a missing file on a working day in Ireland can still be a closure abroad. Treat the monthly series as publication volume, not demand: a short month can mean a holiday, a missing report or a publication gap.</p>
      <ul class="study-list">
        ${closing.map((date) => `<li>${esc(weekdayDate(date))}</li>`).join('\n        ')}
      </ul>
      <p class="small-note">There is not enough complete-year history to claim a stable seasonal pattern. The honest finding is coverage: publication is continuous for the dated offices where reports exist, with visible gaps where a report was not available.</p>
    </section>

    <section>
      <h2>Method and limits</h2>
      <ul class="study-list">
        <li><strong>Latest-file counts</strong> come from each office's most recent published file, as recorded in <a href="/data/data_manifest.json">data_manifest.json</a>.</li>
        <li><strong>Dated counts</strong> come from the dated rows in the office JSON files, plus New Delhi file growth between archived file dates in <a href="/data/reports/index.json">the report archive</a>.</li>
        <li><strong>Approval rate</strong> is approved rows divided by approved plus refused rows. The files do not include visa category, nationality or refusal reason.</li>
        <li><strong>No personal data</strong> is used. Application numbers are searchable on the tracker but are not included in this study's aggregates.</li>
        <li><strong>Not predictive.</strong> Nothing here estimates an individual application's chance of approval or its processing time.</li>
      </ul>
      <div class="table-wrap" role="region" aria-label="Study sources by office" tabindex="0">
        <table class="office-table">
          <caption>Sources and archive coverage</caption>
          <thead><tr><th scope="col">Office</th><th scope="col">Report basis</th><th scope="col">Archived report dates</th><th scope="col">Source</th></tr></thead>
          <tbody>
        ${sourceRows}
          </tbody>
        </table>
      </div>
    </section>

    <section>
      <h2>Download and cite</h2>
      <p>The study is rebuilt from the public data files whenever the site is built, so the figures follow the latest official files. The current 2026 edition is refreshed continuously; the dated snapshot under <code>/data/snapshots/</code> is the citable version for a quarter or year. Download the tables, or cite the study with its data date.</p>
      <p class="study-downloads">
        <a class="btn" href="/data/study/office-summary.csv">Office summary CSV</a>
        <a class="btn" href="/data/study/monthly-volume.csv">Monthly volume CSV</a>
        <a class="btn" href="/data/study/new-delhi-file-growth.csv">New Delhi growth CSV</a>
        <a class="btn" href="/data/study/approval-rates.svg">Approval chart SVG</a>
        <a class="btn" href="/data/study/monthly-volume.svg">Volume chart SVG</a>
      </p>
      <p class="small-note">Citation: Parth Soni. (2026). <em>Irish Visa Decision Tracker: published visa decisions by office</em> (${esc(publicationDateCopy(data))}) [Data set]. ${SITE}/data-study &middot; See the <a href="/about#press">press and citation kit</a> for licence terms and a versioned snapshot.</p>
      <p class="page-nav"><a href="/reports">Official report archive</a> &middot; <a href="/when-are-visa-decisions-published">Publication schedule</a> &middot; <a href="/about#press">Press &amp; citation</a> &middot; <a href="/status">Data status</a></p>
    </section>`;

  return shell({
    route: '/data-study',
    title: studyTitle,
    description: studyDescription,
    body,
    jsonLd: {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'WebPage',
          '@id': `${SITE}/data-study#webpage`,
          url: `${SITE}/data-study`,
          name: studyTitle,
          description: studyDescription,
          inLanguage: 'en',
          dateModified: asOf,
          isPartOf: { '@id': `${SITE}/#website` },
        },
        studyDatasetNode(data.manifest),
      ],
    },
    scripts: `  <script src="/scripts/data-study-charts.js" defer></script>`,
  });
}

/** Today and the build time in Dublin, so "today" is the Irish publication
 *  day rather than the UTC day of a late-evening build. */
export function dublinNow() {
  // tools/build/generated-in-step.mjs regenerates as of the committed page's build
  // moment, so a day rollover does not turn a current page into a stale one.
  const pinned = process.env.GENERATED_NOW;
  const now = pinned && !Number.isNaN(Date.parse(pinned)) ? new Date(pinned) : new Date();
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Dublin', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
  const label = new Intl.DateTimeFormat('en-IE', {
    timeZone: 'Europe/Dublin', day: 'numeric', month: 'long', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(now);
  return { iso: now.toISOString(), today, label };
}

export const todayOfficeAnchor = (office) => office.slug === 'new-delhi'
  ? 'New Delhi Ireland visa decisions'
  : `${office.name} Ireland visa decisions`;

export function todayPage(data) {
  const page = CONTENT_PAGES.find((entry) => entry.route === '/irish-visa-decisions-today');
  const fresh = data.freshness && Array.isArray(data.freshness.offices) && data.freshness.offices.length
    ? data.freshness.offices
    : data.offices;
  const { iso, today, label } = dublinNow();
  const reportDates = fresh
    .map((office) => String(office.report_date || '').slice(0, 10))
    .filter(Boolean)
    .sort();
  const newest = reportDates[reportDates.length - 1] || '';
  const publishedToday = fresh.filter((office) => String(office.report_date || '').slice(0, 10) === today);
  const todayCopy = publishedToday.length
    ? `${publishedToday.length === 1 ? 'One office has' : `${publishedToday.length} offices have`} published a decision file dated today: ${publishedToday.map((office) => office.name).join(', ')}.`
    : newest
      ? `No office has published a decision file dated today. The newest publication is dated ${longDate(newest)}.`
      : 'No dated office publication is recorded yet.';

  const lastChecked = fresh
    .map((office) => office.last_success_at || office.checked_at)
    .filter(Boolean)
    .sort()
    .pop() || '';
  const newDelhiFresh = fresh.find((office) => office.slug === 'new-delhi') || null;
  const nextExpected = newDelhiFresh
    ? (newDelhiFresh.next_due_at || expectedAfter(newDelhiFresh.report_date, 'new-delhi', today))
    : '';
  // Snippet copy. The homepage owns "Ireland Visa Decisions Today" and its New
  // Delhi count, so this page must not open with the same phrase or repeat that
  // figure: two titles answering one query split the click and let a crawler
  // pick either, and a second copy carrying a different date for the same count
  // reads as a contradiction in the same result list. The build-time date goes
  // too, because it is fixed at deploy while the page claims "today". What this
  // page uniquely carries is the per-office change table, so the snippet sells
  // that instead.
  const description = "The newest official file from each of Ireland's six visa offices, what changed against the previous report, and when each was last checked.";

  // Daily change: compare each office's newest file with its previous distinct
  // one. Repeated checks of the same snapshot are skipped, so a re-check that
  // returns the same list is not presented as a new decision.
  const changeBySlug = new Map();
  for (const office of fresh) {
    const entries = distinctReports(data.reports.offices[office.slug] || []);
    const latest = entries[0] || null;
    const previous = entries[1] || null;
    changeBySlug.set(office.slug, { latest, previous });
  }
  const signed = (value) => value > 0 ? `+${num(value)}` : value < 0 ? `-${num(Math.abs(value))}` : '0';
  const changeCell = (latest, previous, key) => {
    if (!latest) return '—';
    const value = Number(latest[key]) || 0;
    if (!previous) return `${num(value)} <span class="small-note">(first file)</span>`;
    const delta = value - (Number(previous[key]) || 0);
    return `${num(value)} <span class="small-note">(${signed(delta)})</span>`;
  };
  const changeRows = fresh.map((office) => {
    const { latest, previous } = changeBySlug.get(office.slug) || {};
    if (!latest) {
      return `<tr>\n            <th scope="row"><a href="/${esc(office.slug)}-visa-decisions">${esc(todayOfficeAnchor(office))}</a></th>\n            <td data-label="Latest file">-</td>\n            <td data-label="Previous file">-</td>\n            <td data-label="Decisions">-</td>\n            <td data-label="Approved">-</td>\n            <td data-label="Refused">-</td>\n            <td data-label="Added">-</td>\n            <td data-label="Removed">-</td>\n            <td data-label="Corrected">-</td>\n          </tr>`;
    }
    const latestDate = String(latest.report_date || '').slice(0, 10);
    const added = latest.added == null ? '-' : signed(Number(latest.added) || 0);
    const removed = latest.removed == null ? '-' : signed(-Math.abs(Number(latest.removed) || 0));
    const corrected = Array.isArray(latest.changed) ? num(latest.changed.length) : '0';
    return `<tr>\n            <th scope="row"><a href="/${esc(office.slug)}-visa-decisions">${esc(todayOfficeAnchor(office))}</a></th>\n            <td data-label="Latest file"><time datetime="${latestDate}">${esc(longDate(latestDate))}</time></td>\n            <td data-label="Previous file">${previous ? `<time datetime="${String(previous.report_date || '').slice(0, 10)}">${esc(longDate(previous.report_date))}</time>` : 'No earlier distinct file'}</td>\n            <td data-label="Decisions">${changeCell(latest, previous, 'decisions')}</td>\n            <td data-label="Approved">${changeCell(latest, previous, 'approved')}</td>\n            <td data-label="Refused">${changeCell(latest, previous, 'refused')}</td>\n            <td data-label="Added">${added}</td>\n            <td data-label="Removed">${removed}</td>\n            <td data-label="Corrected">${corrected}</td>\n          </tr>`;
  }).join('\n');
  const noNewToday = fresh
    .map((office) => ({ office, latest: (changeBySlug.get(office.slug) || {}).latest }))
    .filter((item) => item.latest && String(item.latest.report_date || '').slice(0, 10) !== today);
  const noNewCopy = noNewToday.length
    ? `${noNewToday.length === 1 ? 'One office still has' : `${noNewToday.length} offices still have`} an older file: ${noNewToday.map((item) => `${item.office.name} (latest ${longDate(item.latest.report_date)})`).join(', ')}.`
    : 'Every office has a file dated today.';
  const todayFaq = [
    ['What Irish visa decisions were published today?', todayCopy],
    ['Why is there no new file from every office today?', 'The six offices publish on different schedules: New Delhi on Tuesdays and Thursdays, Abu Dhabi, Abuja, Ankara and Dublin weekly, and Beijing irregularly. A single snapshot day will often contain a new file from some offices and not others.'],
    ['Does no new file today mean no decision?', 'No. A decision can be made before its file is published, and a file can be delayed or corrected. Check the office page and its latest report date before concluding that a number is missing.'],
  ];

  // Previous and next cross-office date views, using the same quality gate as
  // the /decisions archive: weekdays only and at least 10 published decisions.
  const crossOfficeDates = (() => {
    const byDate = new Map();
    for (const [slug, entries] of Object.entries((data.reports && data.reports.offices) || {})) {
      for (const entry of distinctReports(entries)) {
        const date = String(entry.report_date || '').slice(0, 10);
        const day = new Date(`${date}T00:00:00Z`);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || day.getUTCDay() === 0 || day.getUTCDay() === 6) continue;
        if (!byDate.has(date)) byDate.set(date, new Map());
        const offices = byDate.get(date);
        const decisions = Number(entry.decisions) || 0;
        if (!offices.has(slug) || decisions > (Number(offices.get(slug)) || 0)) offices.set(slug, decisions);
      }
    }
    return [...byDate.entries()]
      .map(([date, offices]) => ({ date, total: [...offices.values()].reduce((sum, value) => sum + value, 0) }))
      .filter((item) => item.total >= 10)
      .map((item) => item.date)
      .sort()
      .reverse();
  })();
  const latestCross = crossOfficeDates[0] || '';
  const previousCross = crossOfficeDates[1] || '';

  const rows = fresh.map((office) => {
    const meta = (data.bySlug && data.bySlug.get(office.slug)) || {};
    const reportDate = String(office.report_date || '').slice(0, 10);
    const checked = office.last_success_at || office.checked_at;
    const statusNote = office.status === 'error'
      ? '<br><span class="small-note">Latest refresh failed</span>'
      : office.overdue
        ? '<br><span class="small-note">Report overdue</span>'
        : '';
    return `<tr>
            <th scope="row"><a href="/${esc(office.slug)}-visa-decisions">${esc(todayOfficeAnchor(office))}</a></th>
            <td data-label="Usual pattern">${esc(meta.cadence || '')}</td>
            <td data-label="Latest publication">${reportDate ? `<time datetime="${reportDate}">${esc(longDate(reportDate))}</time><br><span class="small-note">${reportDate === today ? 'New file today' : 'No newer file today'}</span>` : '—'}</td>
            <td data-label="Decisions">${num(office.decisions)}</td>
            <td data-label="Approved">${num(office.approved)}</td>
            <td data-label="Refused">${num(office.refused)}</td>
            <td data-label="Last office file check">${checked ? timeHTML(checked) : '—'}${statusNote}</td>
          </tr>`;
  }).join('\n');

  const body = `    <h1>Irish visa decisions — newest file and what changed</h1>
    <p class="page-meta">Snapshot <time datetime="${today}">${esc(longDate(today))}</time> &bull; Independent and unofficial &bull; Not immigration advice</p>

    <p class="page-lede">
      <strong>${esc(todayCopy)}</strong> This page answers that by office: the newest official file date,
      its decision and approved/refused counts, and what changed since that office’s previous distinct file.
    </p>

    <section class="page-answer" aria-labelledby="today-answers-title">
      <h2 id="today-answers-title">What this page answers</h2>
      <ul class="answer-list">
        <li><strong>What was published today:</strong> ${esc(todayCopy)}</li>
        <li><strong>What changed:</strong> each office’s latest file compared with its previous distinct file. <a href="#changes">See the change table</a>.</li>
        <li><strong>How to check a number:</strong> search the published files of all six offices. <a href="#check">Check an application number</a>.</li>
      </ul>
    </section>

    <p class="small-note"><strong>Office decision pages:</strong>
      ${fresh.map((office) => `<a href="/${esc(office.slug)}-visa-decisions">${esc(todayOfficeAnchor(office))}</a>`).join(' · ')}
    </p>
    <p class="small-note"><strong>By country:</strong>
      <a href="/india-visa-decisions">India Irish visa decisions</a> ·
      <a href="/bangladesh-visa-decisions">Bangladesh Irish visa decisions — Dublin office</a> ·
      <a href="/pakistan-visa-decisions">Pakistan Irish visa decisions — Dublin office</a> ·
      <a href="/nepal-visa-decisions">Nepal Irish visa decisions</a> ·
      <a href="/sri-lanka-visa-decisions">Sri Lanka Irish visa decisions</a> ·
      <a href="/nigeria-visa-decisions">Nigeria Irish visa decisions</a> ·
      <a href="/beijing-visa-decisions">China Irish visa decisions — Beijing office</a> ·
      <a href="/south-africa-visa-decisions">South Africa Irish visa decisions</a>
    </p>

    <p class="page-nav"><strong>Daily cross-office views:</strong>
      <a href="/decisions">All dates</a> &middot;
      ${latestCross ? `<a href="/decisions/${latestCross}">Latest published view: ${esc(longDate(latestCross))}</a>` : 'Latest published view: none yet'} &middot;
      ${previousCross ? `<a href="/decisions/${previousCross}">Previous view: ${esc(longDate(previousCross))}</a>` : 'Previous view: none'} &middot;
      <span>Newer view: none yet — this page is current.</span>
    </p>

    <p class="page-data-freshness">
      <strong>Snapshot day:</strong> <time datetime="${today}">${esc(longDate(today))}</time> &middot;
      <strong>Newest official file:</strong> ${newest ? `<time datetime="${newest}">${esc(longDate(newest))}</time>` : '—'} &middot;
      <strong>Last checked:</strong> ${lastChecked ? timeHTML(lastChecked) : '—'} &middot;
      <strong>Next expected New Delhi update:</strong> ${nextExpected ? `<time datetime="${nextExpected}">${esc(longDate(nextExpected))}</time> (Tuesdays and Thursdays around 11:00 IST)` : '—'} &middot;
      <strong>Page built:</strong> <time datetime="${esc(iso)}">${esc(label)}</time> Dublin time
    </p>

    <p class="small-note" data-snapshot-day="${today}" hidden></p>

    <p class="callout"><strong>${esc(todayCopy)}</strong></p>

    <section id="changes">
      <h2>What changed since the previous report</h2>
      <p class="small-note">Each office’s newest official file compared with that office’s previous distinct file. New Delhi publishes a cumulative file, so its change is the number of decisions added since the previous file. Dublin publishes snapshots, so its change compares the newest snapshot with the previous one; a smaller snapshot is not a removal. Abu Dhabi, Abuja and Ankara publish period totals, so their change compares one period with the previous period and can be negative. Beijing publishes snapshots, and a repeated snapshot shows no change.</p>
      <div class="table-wrap" role="region" aria-label="Change since each office's previous official report" tabindex="0">
        <table class="office-table stack-table">
          <caption>Latest distinct file from each office compared with the one before it, as of ${esc(longDate(today))}</caption>
          <thead><tr><th scope="col">Office</th><th scope="col">Latest file</th><th scope="col">Previous file</th><th scope="col">Decisions</th><th scope="col">Approved</th><th scope="col">Refused</th><th scope="col">Added</th><th scope="col">Removed</th><th scope="col">Corrected</th></tr></thead>
          <tbody>
${changeRows}
          </tbody>
        </table>
      </div>
      <p class="callout"><strong>Nothing new today:</strong> ${esc(noNewCopy)}</p>
    </section>

    <section id="latest">
      <h2>Latest published decisions by office</h2>
      <div class="table-wrap" role="region" aria-label="Latest official publication by office" tabindex="0">
        <table class="office-table stack-table">
          <caption>Newest official file from each office as of ${esc(longDate(today))}</caption>
          <thead><tr><th scope="col">Office</th><th scope="col">Usual pattern</th><th scope="col">Latest publication</th><th scope="col">Decisions</th><th scope="col">Approved</th><th scope="col">Refused</th><th scope="col">Last office file check</th></tr></thead>
          <tbody>
${rows}
          </tbody>
        </table>
      </div>
      <p class="small-note">Each count belongs to that office's own latest file. The files cover different periods, so do not add them together as a daily total.</p>
    </section>

    <section id="dated-views">
      <h2>Dated cross-office views</h2>
      <p class="small-note">Every weekday with at least ten published decisions has a permanent dated page. These links are the same quality-gated set used by the <a href="/decisions">date archive</a>; the newest and previous views are also in the navigation above.</p>
      <ul class="study-list">
${crossOfficeDates.map((date) => `        <li><a href="/decisions/${date}">${esc(longDate(date))}</a></li>`).join('\n')}
      </ul>
    </section>

    <section id="faq">
      <h2>Frequently asked questions</h2>
      <div class="faq">
        ${todayFaq.map(([question, answer]) => `<h3>${esc(question)}</h3>\n        <p>${esc(answer)}</p>`).join('\n        ')}
      </div>
    </section>

    <section id="what-today-means">
      <h2>What “today” means here</h2>
      <ul>
        <li><strong>New Delhi</strong> publishes a cumulative file each Tuesday and Thursday morning. Its count is the total in the file, not the number added that day.</li>
        <li><strong>Abu Dhabi, Abuja and Ankara</strong> publish weekly reports. The report date is the end of the period, not the date of an individual decision.</li>
        <li><strong>Beijing and Dublin</strong> publish snapshots. A newer check can return the same list, so a new observation is not always a new decision.</li>
        <li><strong>A missing number is not a refusal.</strong> It may be unpublished, with another office, or in a file the tracker has not seen yet.</li>
      </ul>
    </section>

    <section id="check">
      <h2>Check an application number</h2>
      <p>The tracker searches the published files of all six offices. It records decisions only; it cannot see an application that has not been published or tell you when a passport will be returned.</p>
      <p class="study-downloads">
        <a class="btn" href="/visa?tab=search">Search an application number</a>
        <a class="btn" href="/daily-summaries">New Delhi daily decision counts</a>
        <a class="btn" href="/when-are-visa-decisions-published">Publication schedule</a>
      </p>
    </section>

    <p class="small-note"><strong>Cite this page:</strong> Irish Visa Decision Tracker, “Irish visa decisions — newest file and what changed,” ${SITE}${page.route}. <a href="/about#press">Citation, reuse and data downloads</a>.</p>
`;

  return shell({
    route: page.route,
    title: 'Irish Visa Decisions — Newest File and What Changed',
    description,
    body,
    jsonLd: {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'WebPage',
          '@id': `${SITE}${page.route}#webpage`,
          url: `${SITE}${page.route}`,
          name: 'Irish visa decisions — newest file and what changed',
          description,
          inLanguage: 'en',
          isPartOf: { '@id': `${SITE}/#website` },
          dateModified: today,
        },
        {
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'Tracker', item: `${SITE}/` },
            { '@type': 'ListItem', position: 2, name: 'Irish visa decisions — newest file and what changed', item: `${SITE}${page.route}` },
          ],
        },
        {
          '@type': 'ItemList',
          '@id': `${SITE}${page.route}#offices`,
          name: 'Six Irish visa offices',
          itemListElement: fresh.map((office, index) => ({
            '@type': 'ListItem',
            position: index + 1,
            name: office.name,
            item: `${SITE}/${office.slug}-visa-decisions`,
          })),
        },
        {
          '@type': 'FAQPage',
          '@id': `${SITE}${page.route}#faq`,
          mainEntity: todayFaq.map(([question, answer]) => ({
            '@type': 'Question',
            name: question,
            acceptedAnswer: { '@type': 'Answer', text: answer },
          })),
        },
        todayDatasetNode(data.manifest),
      ],
    },
  });
}

export function schedulePage(data) {
  const stats = latestStats(data);
  const asOf = stats.latestDate;
  const closing = (Array.isArray(data.meta.closureDates) ? data.meta.closureDates : []).slice().sort();
  const upcoming = closing.filter((date) => date >= asOf).slice(0, 8);

  const rows = data.offices.map((office) => {
    const latest = String(office.report_date || '').slice(0, 10);
    const fresh = data.freshness && data.freshness.bySlug && data.freshness.bySlug[office.slug];
    const expected = (fresh && fresh.due_at) || expectedDate(latest, office.slug);
    const nextWindow = (fresh && fresh.next_due_at) || expectedAfter(latest, office.slug, asOf);
    const overdue = Boolean(fresh && fresh.overdue);
    const ageLabel = fresh && (fresh.age_label_at_build || fresh.age_label);
    const age = ageLabel
      ? `<br><span class="small-note" data-freshness-age>${esc(ageLabel)}</span>`
      : '';
    const pastWindow = Boolean(expected && asOf && expected < asOf);
    const window = expected
      ? overdue
        ? `<strong>Due since ${esc(weekdayDate(expected))} — not yet published</strong>` +
          `<br><span class="small-note">Next expected ${esc(weekdayDate(nextWindow))}</span>`
        : `<strong>${esc(weekdayDate(pastWindow ? nextWindow : expected))}</strong>` +
          '<br><span class="small-note">Expected, not guaranteed</span>'
      : 'No fixed date';
    const statusClass = fresh && fresh.status_tone ? ` is-${fresh.status_tone}` : '';
    const checkHealth = fresh
      ? `<span class="status-pill${statusClass}">${esc(fresh.status_label || 'Published')}</span>` +
        `<br><span class="small-note">Last successful ${timeHTML(fresh.last_success_at)}</span>` +
        `<br><span class="small-note">Last attempt ${timeHTML(fresh.last_attempt_at)}</span>` +
        `<br><a class="small-note" href="/status#office-coverage">Office coverage</a>`
      : '<span class="small-note">Not recorded</span>';
    return `<tr data-freshness-slug="${esc(office.slug)}" data-freshness-view="schedule">
          <th scope="row"><a href="${office.route}">${esc(office.name)}</a></th>
          <td data-label="Usual pattern">${esc(office.cadence)}</td>
          <td data-label="Latest report">${latest ? `<time datetime="${latest}">${esc(longDate(latest))}</time>${age}` : '—'}</td>
          <td data-label="Expected next file" data-freshness-expected>${window}</td>
          <td data-label="Check health" data-freshness-check>${checkHealth}</td>
        </tr>`;
  }).join('\n        ');

  const observations = data.offices.flatMap((office) => officeEntries(data, office.slug).slice(0, 2).map((entry) => {
    const observed = String(entry.fetched_at || '');
    const when = /^\d{4}-\d{2}-\d{2}T/.test(observed)
      ? timeHTML(observed)
      : '—';
    const source = reportSource(entry, office);
    return `<tr>
          <th scope="row">${esc(office.name)}</th>
          <td data-label="Report date"><time datetime="${String(entry.report_date).slice(0, 10)}">${esc(longDate(entry.report_date))}</time></td>
          <td data-label="Tracker observed">${when}</td>
          <td data-label="Source"><a href="${esc(source.href)}" target="_blank" rel="noopener noreferrer">${esc(source.label)}</a></td>
        </tr>`;
  })).join('\n        ');

  const body = `    <h1>When are Irish visa decisions published?</h1>
    <p class="page-meta">Expected windows as of ${esc(longDate(asOf))} &bull; Not guaranteed &bull; Independent and unofficial</p>

    <p class="page-lede">Each Irish visa office publishes on its own rhythm. New Delhi updates a cumulative file on Tuesday and Thursday mornings, three embassies publish weekly PDF reports, Dublin publishes every Tuesday and Beijing publishes irregular snapshots. This page turns the latest report dates into expected windows so you know when to look again.</p>

    <p class="callout"><strong>Expectations, not promises.</strong> A public holiday, a local closure, a broken file link or a late upload can move any date. The office's own page is always the authority. Where a window has passed without a new file, the table says “due since” and also shows the next expected window; missed windows are not rolled forward.</p>

    ${aiAnswersBlock({ route: '/when-are-visa-decisions-published', manifest: data.manifest, freshness: data.freshness })}

    <section>
      <h2>What a report date is, and what it is not</h2>
      <figure class="date-diagram">
        <svg viewBox="0 0 720 180" role="img" aria-labelledby="date-diagram-title date-diagram-desc">
          <title id="date-diagram-title">Three different dates in one published file</title>
          <desc id="date-diagram-desc">A decision date inside the file, the report date printed on the file, and the time the tracker observed it are separate.</desc>
          <line x1="60" y1="100" x2="660" y2="100" stroke="#9ca3af" stroke-width="2" />
          <circle cx="120" cy="100" r="8" fill="#059669" />
          <circle cx="360" cy="100" r="8" fill="#0ea5e9" />
          <circle cx="600" cy="100" r="8" fill="#f59e0b" />
          <text x="120" y="70" text-anchor="middle" font-size="15" font-weight="700" fill="currentColor">Decision date</text>
          <text x="120" y="132" text-anchor="middle" font-size="13" fill="currentColor">Inside the file</text>
          <text x="360" y="70" text-anchor="middle" font-size="15" font-weight="700" fill="currentColor">Report date</text>
          <text x="360" y="132" text-anchor="middle" font-size="13" fill="currentColor">Printed on the file</text>
          <text x="600" y="70" text-anchor="middle" font-size="15" font-weight="700" fill="currentColor">Tracker observed</text>
          <text x="600" y="132" text-anchor="middle" font-size="13" fill="currentColor">When the tracker read it</text>
        </svg>
        <figcaption>The decision date is when the office says it decided. The report date is the period the file covers. The observation time is when the tracker managed to read the file. They are usually days apart.</figcaption>
      </figure>
      <p>A report date is not the date you applied, and it is not the date your passport is ready. It is the date printed on the office's file, or the end of the period that file covers. The decision date on a row is when that decision was made. The tracker's observation time is when the file was first read and archived. A file published on Monday can contain decisions from the previous week, and a tracker observation can lag the report date by hours or days.</p>
    </section>

    <section>
      <h2>Expected next publication by office</h2>
      <div class="table-wrap" role="region" aria-label="Expected publication windows" tabindex="0">
        <table class="office-table stack-table">
          <caption>Usual pattern and the next expected file</caption>
          <thead><tr><th scope="col">Office</th><th scope="col">Usual pattern</th><th scope="col">Latest report</th><th scope="col">Expected next file</th><th scope="col">Check health</th></tr></thead>
          <tbody>
        ${rows}
          </tbody>
        </table>
      </div>
      <p class="small-note">Dates are calculated from the latest report date and the office's usual cadence, then rolled forward past the latest data date. New Delhi's next weekday is skipped at weekends; Dublin's next Tuesday is calculated from its last publication.</p>
    </section>

    <section>
      <h2>Recent tracker observations</h2>
      <p>The tracker records when it last saw each report, not the exact moment the office uploaded it. Use these timestamps as an observation window, not as an official publication time.</p>
      <div class="table-wrap" role="region" aria-label="Recent tracker observations" tabindex="0">
        <table class="office-table stack-table">
          <caption>Most recent archived reports per office</caption>
          <thead><tr><th scope="col">Office</th><th scope="col">Report date</th><th scope="col">Tracker observed</th><th scope="col">Source</th></tr></thead>
          <tbody>
        ${observations || '<tr><td colspan="4">No archived reports yet.</td></tr>'}
          </tbody>
        </table>
      </div>
    </section>

    <section>
      <h2>Closures that can delay a file</h2>
      <p>The tracker carries ${closing.length} Irish public-holiday dates for 2026. Embassies also close for local holidays, so this list is a starting point rather than the full calendar for each office.</p>
      ${upcoming.length ? `<ul class="study-list">${upcoming.map((date) => `<li>${esc(weekdayDate(date))}</li>`).join('')}</ul>` : '<p class="small-note">No further 2026 closure dates are recorded in the current data.</p>'}
      <p class="small-note">A missing file on a working day in Ireland can still be a public holiday in the office's own country.</p>
    </section>

    <section>
      <h2>Subscribe to expected and published dates</h2>
      <p>The calendar feed marks expected windows as <code>TENTATIVE</code> and published reports as <code>CONFIRMED</code>, with a link to the official source. It covers all six offices.</p>
      <p class="study-downloads">
        <a class="btn" href="/api/calendar/offices.ics">Open the all-office calendar</a>
        <a class="btn" href="webcal://irishvisaupdatetracker.pages.dev/api/calendar/offices.ics">Subscribe in a calendar app</a>
        <a class="btn" href="/status">Data status</a>
      </p>
      <p class="small-note">Calendar clients refresh the subscription themselves. The feed is generated from <a href="/data/reports/index.json">the public report archive</a>.</p>
    </section>

    <section>
      <h2>Why a report can still be missing</h2>
      <ul class="study-list">
        <li><strong>The office has not published yet.</strong> The expected window is a cadence estimate, not a deadline.</li>
        <li><strong>A closure intervened.</strong> Public holidays and local embassy closures interrupt the usual pattern.</li>
        <li><strong>The file link changed.</strong> The tracker reports a gap rather than inventing rows when a link cannot be found.</li>
        <li><strong>The report is a snapshot.</strong> Beijing and Dublin can re-check an unchanged list, so a new observation is not always a new decision.</li>
      </ul>
      <p class="page-nav"><a href="/data-study">Data study</a> &middot; <a href="/reports">Report archive</a> &middot; <a href="/status">Data status</a> &middot; <a href="/help">Help</a></p>
    </section>`;

  return shell({
    route: '/when-are-visa-decisions-published',
    title: CONTENT_PAGES.find((page) => page.route === '/when-are-visa-decisions-published').title,
    description: CONTENT_PAGES.find((page) => page.route === '/when-are-visa-decisions-published').description,
    body,
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      url: `${SITE}/when-are-visa-decisions-published`,
      name: 'When are Irish visa decisions published?',
      description: 'Expected publication windows for the six Irish visa offices, with recent observations and closures.',
      inLanguage: 'en',
      dateModified: asOf,
      isPartOf: { '@id': `${SITE}/#website` },
    },
  });
}

export function dataPage(data) {
  const stats = latestStats(data);
  const archive = reportArchiveStats(data);
  const asOf = stats.latestDate || archive.latest;
  const earliest = archive.earliest || '2026-01-04';
  const files = [
    ['/data/visa_decisions.json', 'New Delhi decision rows', 'JSON array of [date, application number, "Approved" | "Refused"]. The tracker’s dated New Delhi record; observation-dated, not official decision dates.', 'Daily when the embassy publishes'],
    ['/data/embassy-new-delhi.json', 'New Delhi office file', 'Latest official New Delhi snapshot with report metadata and decisions.', 'Each successful scrape'],
    ['/data/embassy-beijing.json', 'Beijing office file', 'Latest Beijing snapshot with report metadata and decisions.', 'When a newer file is found'],
    ['/data/embassy-abu-dhabi.json', 'Abu Dhabi office file', 'Latest Abu Dhabi weekly report with report-period dates.', 'Weekly'],
    ['/data/embassy-abuja.json', 'Abuja office file', 'Latest Abuja weekly report with report-period dates.', 'Weekly'],
    ['/data/embassy-ankara.json', 'Ankara office file', 'Latest Ankara weekly report; some rows are OCR-extracted.', 'Weekly'],
    ['/data/embassy-dublin.json', 'Dublin office file', 'Latest Dublin decision snapshot.', 'Tuesday publication'],
    ['/data/data_manifest.json', 'Coverage manifest', 'One record per office: status, report date, counts, archive dates and source links.', 'Each data refresh'],
    ['/data/freshness.json', 'Freshness and search window', 'Per office: report date, status, and the earliest and latest date a search can match, with the scope of that history.', 'Each data refresh'],
    ['/data/search_index.json', 'Compact search index', 'Trimmed rows used by /api/search: office, application number, decision date, outcome, report date and source. The office archives remain authoritative.', 'Each deploy'],
    ['/data/search_fallback.json', 'Browser fallback index', 'The compact index the tracker falls back to when the live search endpoint is unavailable.', 'Each deploy'],
    ['/data/reports/index.json', 'Official report archive', 'Dated official reports with counts, approval shares, checksums and source files.', 'Each data refresh'],
    ['/data/study/office-summary.csv', 'Office summary CSV', 'Latest-file totals by office for the data study.', 'Each deploy'],
    ['/data/study/monthly-volume.csv', 'Monthly volume CSV', 'Dated publication volume by office and month.', 'Each deploy'],
    ['/official-file-feed.json', 'Official file feed', 'JSON Feed of newly published official files, or new snapshots for offices that publish only a page. No applicant rows.', 'Each data refresh'],
  ];
  const rows = files.map(([url, name, description, cadence]) => `<tr><th scope="row"><a href="${url}"><code>${url}</code></a><br><span class="small-note">${esc(name)}</span></th><td>${esc(description)}</td><td>${esc(cadence)}</td></tr>`).join('\n          ');
  const newDelhi = data.freshness && data.freshness.bySlug && data.freshness.bySlug['new-delhi'];
  const newDelhiReport = newDelhi && newDelhi.report_date ? longDate(newDelhi.report_date) : '';
  const newDelhiThrough = newDelhi && newDelhi.official_data_through ? longDate(newDelhi.official_data_through) : '';
  const newDelhiObserved = newDelhi && newDelhi.observed_data_through ? longDate(newDelhi.observed_data_through) : '';
  const cutoffNote = newDelhiReport
    ? ` For example, New Delhi's latest file is dated ${esc(newDelhiReport)}` +
      (newDelhiThrough ? ` and its official decisions are dated through ${esc(newDelhiThrough)}` : '') +
      (newDelhiObserved && newDelhi.observed_data_through > newDelhi.official_data_through
        ? `; the tracker has observed decisions dated through ${esc(newDelhiObserved)} in a partial day not in that file`
        : '') + '.'
    : '';
  const body = `
    <h1>Irish visa decision data</h1>
    <p class="page-meta">Independent and unofficial &bull; Six offices</p>
    <p class="page-freshness small-note"><strong>Data freshness:</strong> ${canonicalFreshnessHTML(data)}. <a href="/status">All six offices</a>.</p>
    <p class="page-lede">The tracker publishes the public files it uses: dated decision rows, the latest official snapshot for each office, the report archive and a coverage manifest. The files are plain JSON or CSV, need no key and are free to read.</p>

    <div class="status-grid">
      <div class="status-card"><span class="status-kicker">Offices</span><strong>${num(data.offices.length)}</strong><span>New Delhi, Beijing, Abu Dhabi, Abuja, Ankara, Dublin</span></div>
      <div class="status-card"><span class="status-kicker">Latest-file decisions</span><strong>${num(stats.decisions)}</strong><span>Across the latest official files</span></div>
      <div class="status-card"><span class="status-kicker">Reports archived</span><strong>${num(archive.count)}</strong><span>Dated reports and snapshot checks</span></div>
      <div class="status-card"><span class="status-kicker">Newest office file</span><strong>${esc(shortDate(asOf))}</strong><span>Office dates differ; see the manifest</span></div>
    </div>

    <section>
      <h2>Files and endpoints</h2>
      <div class="table-wrap" role="region" aria-label="Open data files" tabindex="0">
        <table class="office-table">
          <caption>Public data files, what they contain and how often they change</caption>
          <thead><tr><th scope="col">File</th><th scope="col">Contents</th><th scope="col">Update cadence</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <p class="small-note">Every file is served with <code>Cache-Control: no-store</code>. Read <a href="/status">Data status</a> for the latest successful check, <a href="/status.md">its Markdown version</a> for an agent-readable summary, and <a href="/data/data_manifest.json">the manifest</a> for machine-readable coverage.</p>
    </section>

    <section>
      <h2>Definitions</h2>
      <ul class="study-list">
        <li><strong>Published decision.</strong> One application number and the outcome printed in an official file: Approved or Refused. It is not a prediction and not a legal status check.</li>
        <li><strong>Report date.</strong> The date on the official file or the end of its reporting period. It is not necessarily the date an individual decision was made, and each office has its own report date.</li>
        <li><strong>Approval share.</strong> Approved decisions divided by all decisions in the same file or period. It describes published rows, not the chance that a particular application is approved.</li>
        <li><strong>Dated decision.</strong> A row whose office publishes an official decision or report-period date. New Delhi tracker rows are observation-dated and excluded from dated monthly totals; New Delhi, Beijing and Dublin latest files are reported separately.</li>
        <li><strong>Missing row.</strong> A number absent from a file has not necessarily been refused. It may be unpublished, handled by another office, or affected by a file gap or OCR error.</li>
      </ul>
      <h3>Field reference</h3>
      <div class="table-wrap" role="region" aria-label="Field reference" tabindex="0">
        <table class="office-table">
          <caption>Fields in the public files, their units and where each value comes from</caption>
          <thead><tr><th scope="col">Field</th><th scope="col">Unit or format</th><th scope="col">Source</th></tr></thead>
          <tbody>
            <tr><th scope="row"><code>date</code></th><td>YYYY-MM-DD</td><td>The decision date printed in a dated official file; for New Delhi tracker rows, the date the tracker observed the row.</td></tr>
            <tr><th scope="row"><code>application_number</code></th><td>8 digits</td><td>The number printed in the office file. It is not a passport, PPS or client number.</td></tr>
            <tr><th scope="row"><code>decision</code></th><td>Approved / Refused</td><td>The outcome printed in the office file. A missing number is not a refusal.</td></tr>
            <tr><th scope="row"><code>report_date</code></th><td>YYYY-MM-DD</td><td>The date on the official file or the end of its reporting period.</td></tr>
            <tr><th scope="row"><code>approved</code>, <code>refused</code></th><td>Row counts</td><td>Counted from the rows in the same file or period; the two add up to <code>decisions</code>.</td></tr>
            <tr><th scope="row"><code>checksum</code></th><td>16 hex characters</td><td>A digest of the decision rows, so a citation can be checked against the archived file.</td></tr>
            <tr><th scope="row"><code>source_file</code></th><td>https URL</td><td>The official file the rows came from; page-only offices link to the office page instead.</td></tr>
            <tr><th scope="row"><code>fetched_at</code></th><td>ISO 8601 UTC</td><td>When the tracker observed the file. It is not the office's upload time.</td></tr>
          </tbody>
        </table>
      </div>
      <p class="small-note">Every archive entry carries its own <code>checksum</code>, <code>source_file</code> and <code>fetched_at</code> in <a href="/data/reports/index.json"><code>reports/index.json</code></a>, so a row can be traced to the official artifact that produced it. Visa type and nationality are deliberately absent: no office decision file prints them per application, so the tracker never infers a category from an application number.</p>
    </section>

    <section>
      <h2>Coverage and freshness</h2>
      <p>Coverage starts with the oldest report currently archived (${esc(longDate(earliest))}). The newest office publication is dated ${esc(longDate(asOf))}, but that is not a shared cutoff.${cutoffNote} The six offices publish on different schedules: New Delhi on business days, Abu Dhabi, Abuja and Ankara weekly, Dublin on Tuesdays and Beijing irregularly. A missing office report is a gap, not a zero. Read <a href="/data/data_manifest.json">the manifest</a> for every office's report date and <a href="/data/freshness.json">freshness.json</a> for its official data-through date and any trailing tracker observation.</p>
      <p>The data is refreshed by a scheduled scraper and committed to the public repository. GitHub Actions can run late; offices do not publish on weekends or public holidays. Read <code>lastRunAt</code> and <code>ok</code> in <a href="/data/visa_meta.json"><code>visa_meta.json</code></a> before describing the data as current.</p>
    </section>

    <section>
      <h2>How quickly decisions arrive</h2>
      <p>Community wait-time reports let us show the share of applications decided within 30, 60 and 90 days. Official decision files carry no application date, so this is community data, not an official duration. A group is shown only when it has at least 10 reports.</p>
      <div class="table-wrap" role="region" aria-label="Share of applications decided within 30, 60 and 90 days" tabindex="0">
        <table class="office-table stack-table" id="cohort-table">
          <caption>Share of applications decided within 30, 60 and 90 days, by office</caption>
          <thead><tr><th scope="col">Office</th><th scope="col">Reports</th><th scope="col">Within 30 days</th><th scope="col">Within 60 days</th><th scope="col">Within 90 days</th></tr></thead>
          <tbody><tr><td colspan="5">Loading community cohorts&hellip;</td></tr></tbody>
        </table>
      </div>
      <p class="small-note" id="cohort-note">A group with fewer than 10 reports is shown as insufficient data, never as zero.</p>
      <script src="/scripts/cohort.js" defer></script>
    </section>

    <section>
      <h2>Reuse and citation</h2>
      <p>The underlying decisions are the publications of the Irish embassies and the Immigration Service Delivery and remain subject to their own re-use terms. The tracker’s compilation, charts and tables may be reused with attribution to the Irish Visa Decision Tracker and a link to this page. The source code is MIT licensed.</p>
      <p><strong>Cite this data:</strong> Parth Soni, <em>Irish Visa Decision Tracker: published Irish visa decisions</em> (${esc(publicationDateCopy(data))}), ${SITE}/data.</p>
      <p>For the full method, limits and downloadable study tables, see <a href="/data-study">the data study</a> and <a href="/about#method">Method &amp; sources</a>. For press use, see the <a href="/about#press">press and citation kit</a>.</p>
    </section>
  `;
  return shell({
    route: '/data',
    title: 'Irish Visa Open Data | Irish Visa Tracker',
    description: 'Download the public JSON and CSV files behind the Irish Visa Decision Tracker, with coverage, definitions, update cadence and citation details.',
    body,
    markdown: '/data.md',
    jsonLd: {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'WebPage',
          '@id': `${SITE}/data#webpage`,
          url: `${SITE}/data`,
          name: 'Irish visa decision data',
          description: 'Public JSON and CSV files behind the Irish Visa Decision Tracker, with coverage, definitions and citation details.',
          inLanguage: 'en',
          dateModified: asOf,
          isPartOf: { '@id': `${SITE}/#website` },
        },
        dataPageDatasetNode(data.manifest),
      ],
    },
  });
}

export function pressPage(data) {
  const stats = latestStats(data);
  const archive = reportArchiveStats(data);
  const asOf = stats.latestDate;
  const citation = `Parth Soni. (2026). Irish Visa Decision Tracker: published visa decisions by office (${publicationDateCopy(data)}) [Data set]. ${SITE}/data-study`;
  const archiveCounts = data.offices.map((office) => `${office.name}: ${num(office.decisions)}`).join('; ');
  // Approval shares are compared within a basis, never across one week of a
  // period report and a year of a cumulative list.
  const shareRange = (list) => {
    const shares = list
      .filter((office) => Number(office.decisions) > 0)
      .map((office) => (Number(office.approved) / Number(office.decisions)) * 100);
    if (!shares.length) return '';
    const low = Math.min(...shares);
    const high = Math.max(...shares);
    return low === high ? `${low.toFixed(1)}%` : `${low.toFixed(1)}% to ${high.toFixed(1)}%`;
  };
  const periodShareRange = shareRange(stats.period.offices);
  const seriesShareRange = shareRange(stats.series.offices);

  const body = `    <h1>Press and citation kit</h1>
    <p class="page-meta">Six offices &bull; Independent and unofficial</p>
    <p class="page-freshness small-note"><strong>Data freshness:</strong> ${canonicalFreshnessHTML(data)}. <a href="/status">All six offices</a>.</p>

    <p class="page-lede">The tracker is an independent, searchable record of the decision files published by six Irish visa offices. It is useful for a story about published decision volume, approval shares or the shape of the official files — never as a prediction for an individual application.</p>

    <div class="study-grid">
      <div class="study-stat"><span class="status-kicker">Latest period reports</span><strong>${num(stats.period.decisions)}</strong><span>${stats.period.offices.length} weekly offices &middot; ${stats.period.rate.toFixed(1)}% approved</span></div>
      <div class="study-stat"><span class="status-kicker">Cumulative &amp; snapshot files</span><strong>${num(stats.series.decisions)}</strong><span>Latest file per office, not a period</span></div>
      <div class="study-stat"><span class="status-kicker">Archived dated reports</span><strong>${num(archive.datedCount)}</strong><span>${esc(shortDate(archive.datedEarliest))} to ${esc(shortDate(archive.datedLatest))}</span></div>
      <div class="study-stat"><span class="status-kicker">Public files</span><strong>JSON</strong><span>No account, no paywall</span></div>
    </div>

    <section>
      <h2>Live chart: approval share by office</h2>
      ${approvalChart(data)}
      <p class="small-note">The chart is an SVG generated from the latest published file, so it moves with the data. A screenshot in an article can be checked against <a href="/data-study">the data study</a>. The tracker's compilation may be reused with attribution; the underlying decisions remain the offices' publications.</p>
    </section>

    <section>
      <h2>What the tracker records</h2>
      <p>For each office the tracker stores the published application number, decision and the date basis the office uses: a daily cumulative file for New Delhi, weekly report periods for Abu Dhabi, Abuja and Ankara, and dated snapshots for Beijing and Dublin. The latest-file totals are ${esc(archiveCounts)}.</p>
      <p>The files do not contain visa category, nationality, refusal reason or applicant demographics. Any statement about those would be unsupported by this data.</p>
    </section>

    <section>
      <h2>Story angles the data supports</h2>
      <ul class="study-list">
        <li><strong>Approval shares differ sharply by office, and by file kind.</strong> The latest weekly reports run from ${periodShareRange} approved; the cumulative and snapshot files sit at ${seriesShareRange} and each describes a whole list rather than one week, so the two sets are not compared as a single range. The <a href="/data-study">data study</a> sets out the figures and caveats.</li>
        <li><strong>Publication volume is not demand.</strong> Weekly reports show how many decisions an office published in a period, not how many people applied.</li>
        <li><strong>New Delhi's cumulative file is measurable day by day.</strong> Archived file dates show how the list grew across the run of file dates in November 2026.</li>
        <li><strong>Gaps are visible.</strong> The tracker records missing reports as gaps rather than estimating them.</li>
      </ul>
    </section>

    <section>
      <h2>Monthly story package</h2>
      <p>Each monthly report carries a one-finding package: a headline number, a publication-ready sentence, the method note, a pitch you can send and the CSV files behind it. The latest package sits on the <a href="/monthly-report#story-package">monthly report</a>; each office page carries its own <a href="/data-study">analysis of the published series</a>.</p>
      <ul class="report-office-list">
        ${data.offices.map((office) => `<li><a href="${office.route}">${esc(office.name)} visa decisions</a> <span class="small-note">latest file and report series</span></li>`).join('\n        ')}
      </ul>
    </section>

    <section>
      <h2 id="student-newsrooms">For student newsrooms and data-journalism classes</h2>
      <p>The tracker offers one monthly dataset to a student newsroom or data-journalism class working on Irish study visas, international-student policy or published decision data. The package includes a one-finding headline, a publication-ready paragraph, the method note, the CSV and JSON behind it, and a named contact for questions.</p>
      <ul class="study-list">
        <li><strong>The data:</strong> <a href="/data/study/office-summary.csv">office summary CSV</a>, <a href="/data/study/monthly-volume.csv">monthly volume CSV</a> and the <a href="/monthly-report#story-package">latest monthly story package</a>.</li>
        <li><strong>The method:</strong> <a href="/methodology">methodology and revision log</a>, including why New Delhi's cumulative file is excluded from dated monthly totals and why Beijing and Dublin snapshots are shown separately.</li>
        <li><strong>The offer:</strong> a chart or a cut of the data for your audience, plus a short method briefing. One class or student newsroom per month; no bulk mailing.</li>
      </ul>
      <p><strong>Named contact:</strong> Parth Soni, <a href="mailto:soni.soni.parth@gmail.com">soni.soni.parth@gmail.com</a>. <strong>What I ask:</strong> a source citation, not copy approval. The tracker remains independent and unofficial; the files are the official offices' publications.</p>
      <p class="small-note">Corrections go through the <a href="/corrections">correction ledger</a> and <a href="/contact#report-error">contact form</a>. Do not send applicant-level data: the public files contain no names, emails, passport numbers or application histories.</p>
    </section>

    <section>
      <h2>Cite this data</h2>
      <p>Use the study URL and the data date. The citation is stable; the figures behind it are rebuilt from the latest official files.</p>
      <pre class="press-citation" tabindex="0"><code>${esc(citation)}</code></pre>
      <p class="small-note">A versioned snapshot of the summary tables, metadata and a deposit-ready <a href="/data/snapshots/${esc(asOf)}/CITATION.cff">CITATION.cff</a> is published at <a href="/data/snapshots/${esc(asOf)}/metadata.json">/data/snapshots/${esc(asOf)}/metadata.json</a>.</p>
    </section>

    <section>
      <h2>Reusable assets</h2>
      <p class="study-downloads">
        <a class="btn" href="/data/study/approval-rates.svg">Approval-rate chart (SVG)</a>
        <a class="btn" href="/data/study/monthly-volume.svg">Monthly-volume chart (SVG)</a>
        <a class="btn" href="/data/study/office-summary.csv">Office summary (CSV)</a>
        <a class="btn" href="/data/study/monthly-volume.csv">Monthly volume (CSV)</a>
        <a class="btn" href="/embed">Embeddable badge</a>
      </p>
      <p class="small-note">Charts and tables may be reused with attribution to the Irish Visa Decision Tracker and a link to the study. The underlying decisions remain the publications of the Irish embassies and the Immigration Service Delivery. The site's source code is MIT licensed; the tracker's compilation and charts are offered for reuse with attribution.</p>
    </section>

    <section>
      <h2>DOI-backed snapshots and data catalogs</h2>
      <p>A DOI is minted by depositing a dated snapshot with a repository such as Zenodo; it cannot be created by the site itself. The tracker publishes the snapshot files, <a href="/data/snapshots/${esc(asOf)}/CITATION.cff">CITATION.cff</a> and <a href="/data/snapshots/${esc(asOf)}/zenodo.json">Zenodo deposit metadata</a>, so a deposit can point at an immutable version and the study can cite the DOI once it exists.</p>
      <p>The office pages and the dated report pages publish a decision table per office and per date, built from the published decision lists: each table carries its decision count and the report date of the file it came from, and the <a href="/data-study">data study</a> is the human-readable version of the same data. The decision data pages and the home page publish Dataset structured data that matches the manifest; a DOI can be added when a repository deposit returns one, but no DataCite, OpenAIRE or re3data registration exists yet, and this page does not claim otherwise.</p>
      <p class="small-note">Publishing the DOI requires the maintainer's Zenodo account. Until then, cite the study URL and the data date above. Corrections are logged in the <a href="/corrections">correction ledger</a>.</p>
    </section>

    <section>
      <h2>Interview and correction requests</h2>
      <p>Use the <a href="/contact">contact page</a> for questions, methodology details or a correction. The tracker cannot comment on an individual application or change a decision.</p>
      <p class="page-nav"><a href="/data-study">Data study</a> &middot; <a href="/reports">Report archive</a> &middot; <a href="/about">About</a> &middot; <a href="/about#method">Method &amp; sources</a></p>
    </section>`;

  return shell({
    route: '/press',
    title: CONTENT_PAGES.find((page) => page.route === '/press').title,
    description: CONTENT_PAGES.find((page) => page.route === '/press').description,
    body,
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      url: `${SITE}/press`,
      name: 'Press and citation kit',
      description: 'Key statistics, methodology and citation guidance for the Irish Visa Decision Tracker.',
      inLanguage: 'en',
      dateModified: asOf,
      isPartOf: { '@id': `${SITE}/#website` },
    },
  });
}

