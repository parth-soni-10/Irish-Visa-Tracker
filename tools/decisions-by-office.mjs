#!/usr/bin/env node
/**
 * Decisions by office and month.
 *
 * The tracker holds no application date: every office file carries an
 * application number, an outcome and a reporting period. So this page cannot
 * measure how long anyone waited, and it must not pretend to. It shows what
 * the stored reports do support - how many decisions each office published in
 * each month, and the share of those that were approved.
 *
 * Three file shapes need three honest counts:
 *   weekly      separate reports, so the reports that ended in a month add up
 *   cumulative  one running file, so a month is the new rows between reports
 *   snapshot    one rolling list, so there is no monthly count at all
 *
 * The shell is a registered page with markers; this module fills the markers
 * at build time, so the numbers cannot drift away from the data.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];

export const MIN_CASES = 10;

export const OFFICES = [
  { slug: 'new-delhi', name: 'New Delhi', kind: 'cumulative', route: '/new-delhi-visa-decisions' },
  { slug: 'beijing', name: 'Beijing', kind: 'cumulative', route: '/beijing-visa-decisions' },
  { slug: 'abu-dhabi', name: 'Abu Dhabi', kind: 'weekly', route: '/abu-dhabi-visa-decisions' },
  { slug: 'abuja', name: 'Abuja', kind: 'weekly', route: '/abuja-visa-decisions' },
  { slug: 'ankara', name: 'Ankara', kind: 'weekly', route: '/ankara-visa-decisions' },
  { slug: 'dublin', name: 'Dublin', kind: 'snapshot', route: '/dublin-visa-decisions' },
];

const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const esc = (value) => String(value == null ? '' : value).replace(/[&<>"]/g, (char) => HTML_ESCAPES[char]);
const num = (value) => Number(value || 0).toLocaleString('en-IE');
const pct = (value) => `${Number(value || 0).toFixed(1)}%`;
const share = (approved, decided) => (decided > 0 ? Math.round((approved / decided) * 1000) / 10 : 0);

const readJson = (file, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
};

export function longDate(value) {
  const raw = String(value || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return '';
  const [year, month, day] = raw.split('-');
  return `${Number(day)} ${MONTHS[Number(month) - 1]} ${year}`;
}

export function monthLabel(month) {
  const raw = String(month || '');
  if (!/^\d{4}-\d{2}$/.test(raw)) return raw;
  const [year, number] = raw.split('-');
  return `${MONTHS[Number(number) - 1]} ${year}`;
}

function monthEnd(month) {
  const [year, number] = String(month || '').split('-').map(Number);
  if (!year || !number) return '';
  return new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10);
}

/**
 * One row per report date. A repeated check of an unchanged file collapses to
 * the copy with the most rows, mirroring the report archive.
 */
export function normaliseReports(entries) {
  const byDate = new Map();
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (!entry) continue;
    const date = String(entry.report_date || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const decisions = Number(entry.decisions);
    const approved = Number(entry.approved);
    const refused = Number(entry.refused);
    if (!Number.isFinite(decisions) || decisions < 0) continue;
    if (!Number.isFinite(approved) || !Number.isFinite(refused)) continue;
    const row = { date, decisions, approved, refused };
    const existing = byDate.get(date);
    if (!existing || row.decisions > existing.decisions) byDate.set(date, row);
  }
  return [...byDate.values()].sort((left, right) => left.date.localeCompare(right.date));
}

export function monthlySeries(office, rows) {
  const months = new Map();
  let revised = 0;
  if (office.kind === 'weekly') {
    for (const row of rows) {
      const key = row.date.slice(0, 7);
      const bucket = months.get(key) || {
        month: key, reports: 0, decided: 0, approved: 0, refused: 0, from: row.date, to: row.date,
      };
      bucket.reports += 1;
      bucket.decided += row.decisions;
      bucket.approved += row.approved;
      bucket.refused += row.refused;
      bucket.to = row.date;
      months.set(key, bucket);
    }
  } else if (office.kind === 'cumulative') {
    // The first file is the baseline, not a month's output: it already holds
    // the whole year. Only the growth between two files is a countable period.
    for (let index = 1; index < rows.length; index += 1) {
      const previous = rows[index - 1];
      const current = rows[index];
      const approved = current.approved - previous.approved;
      const refused = current.refused - previous.refused;
      if (approved < 0 || refused < 0) {
        revised += 1;
        continue;
      }
      const decided = approved + refused;
      if (!decided) continue;
      const key = current.date.slice(0, 7);
      const bucket = months.get(key) || {
        month: key, reports: 0, decided: 0, approved: 0, refused: 0, from: previous.date, to: current.date,
      };
      bucket.reports += 1;
      bucket.decided += decided;
      bucket.approved += approved;
      bucket.refused += refused;
      bucket.to = current.date;
      months.set(key, bucket);
    }
  }
  return {
    revised,
    months: [...months.values()]
      .sort((left, right) => left.month.localeCompare(right.month))
      .map((bucket) => ({ ...bucket, share: share(bucket.approved, bucket.decided) })),
  };
}

function basisNote(office) {
  if (office.kind === 'weekly') {
    return 'Separate reports. Each figure adds the reports whose period ended in that month. The report date is the end of a period, not an application date.';
  }
  if (office.kind === 'cumulative') {
    return 'One cumulative file, republished. Each figure counts the new rows the office added between reports in that month. That growth is publication output, not the number of applications received.';
  }
  return 'One rolling list. The list replaces itself, so a month has no separate count.';
}

function basisPhrase(group) {
  const span = group.from === group.to
    ? `on ${longDate(group.to)}`
    : `between ${longDate(group.from)} and ${longDate(group.to)}`;
  if (group.kind === 'cumulative') return `as new rows in the cumulative file ${span}`;
  return `across ${num(group.reports)} report${group.reports === 1 ? '' : 's'} dated ${span}`;
}

export function buildAnalysis(reports, { minCases = MIN_CASES } = {}) {
  const offices = OFFICES.map((office) => {
    const rows = normaliseReports(reports && reports.offices ? reports.offices[office.slug] : []);
    const series = monthlySeries(office, rows);
    const months = series.months.filter((month) => month.decided >= minCases);
    const hidden = series.months.filter((month) => month.decided < minCases);
    return {
      ...office,
      fileCount: rows.length,
      first: rows.length ? rows[0].date : '',
      last: rows.length ? rows[rows.length - 1].date : '',
      months,
      hidden,
      revised: series.revised,
    };
  });

  const groups = offices.flatMap((office) => office.months.map((month) => ({
    ...month, office: office.slug, name: office.name, kind: office.kind,
  })));
  const calendar = [...new Set(groups.map((group) => group.month))].sort();
  const latestMonth = calendar[calendar.length - 1] || '';
  const previousMonth = calendar.length > 1 ? calendar[calendar.length - 2] : '';
  const latestGroups = groups
    .filter((group) => group.month === latestMonth)
    .sort((left, right) => right.decided - left.decided || left.name.localeCompare(right.name));
  const busiest = latestGroups[0] || null;
  const lastMonths = calendar.slice(-3);
  const windowGroups = groups.filter((group) => lastMonths.includes(group.month));
  const highest = windowGroups
    .slice()
    .sort((left, right) => right.share - left.share || right.decided - left.decided)[0] || null;
  const lowest = windowGroups
    .slice()
    .sort((left, right) => left.share - right.share || right.decided - left.decided)[0] || null;

  const combined = (month) => {
    const list = groups.filter((group) => group.month === month);
    const decided = list.reduce((sum, group) => sum + group.decided, 0);
    const approved = list.reduce((sum, group) => sum + group.approved, 0);
    return { month, decided, approved, share: share(approved, decided) };
  };

  const latestCombined = latestMonth ? combined(latestMonth) : null;
  const previousCombined = previousMonth ? combined(previousMonth) : null;
  const latestReportDate = groups.map((group) => group.to).sort().pop() || '';
  const partial = Boolean(latestMonth && latestReportDate && latestReportDate < monthEnd(latestMonth));

  const summary = [];
  if (!groups.length) {
    summary.push('No office-month group has enough decided cases to show, so this page makes no claim about volume or approval share.');
  } else {
    summary.push(
      `Busiest in ${monthLabel(latestMonth)}: ${busiest.name}, with ${num(busiest.decided)} decided cases ${basisPhrase(busiest)}.`,
    );
    if (highest && lowest) {
      if (highest.office === lowest.office && highest.month === lowest.month) {
        summary.push(
          `Over the last three months of data the same group holds both ends of the range: ${highest.name}, ${pct(highest.share)} approved in ${monthLabel(highest.month)} (${num(highest.decided)} decided cases).`,
        );
      } else {
        summary.push(
          `Highest approval share over the last three months of data: ${highest.name}, ${pct(highest.share)} in ${monthLabel(highest.month)} (${num(highest.decided)} decided cases). Lowest: ${lowest.name}, ${pct(lowest.share)} in ${monthLabel(lowest.month)} (${num(lowest.decided)} decided cases).`,
        );
      }
    }
    if (previousCombined && latestCombined) {
      const change = Math.round((latestCombined.share - previousCombined.share) * 10) / 10;
      const direction = change === 0 ? 'no change' : change < 0 ? `a fall of ${Math.abs(change).toFixed(1)} points` : `a rise of ${change.toFixed(1)} points`;
      summary.push(
        `Combined approval share: ${pct(previousCombined.share)} in ${monthLabel(previousCombined.month)} (${num(previousCombined.decided)} decided cases), then ${pct(latestCombined.share)} in ${monthLabel(latestCombined.month)}${partial ? ' so far' : ''} (${num(latestCombined.decided)} decided cases). That is ${direction}.`,
      );
    } else if (latestCombined) {
      summary.push(`Only one month of data is available, so no direction can be read from it. The latest month is ${monthLabel(latestCombined.month)}, with ${num(latestCombined.decided)} decided cases and ${pct(latestCombined.share)} approved.`);
    }
  }

  return {
    offices,
    groups,
    hidden: offices.flatMap((office) => office.hidden.map((month) => ({ ...month, name: office.name }))),
    calendar,
    latestMonth,
    latestReportDate,
    partial,
    totalDecided: groups.reduce((sum, group) => sum + group.decided, 0),
    summary,
    lastMonths,
  };
}

function summaryHtml(analysis) {
  return `<p>Every sentence here is generated at build time from the stored report counts. It describes the published rows, not any applicant.</p>
      <ul class="analysis-points">
${analysis.summary.map((line) => `        <li>${esc(line)}</li>`).join('\n')}
      </ul>
      <p class="small-note">The combined share mixes offices, and the mix changes between months. Read the per-office rows before you read the combined line.${analysis.partial ? ` The latest month is not complete: the newest report is dated ${esc(longDate(analysis.latestReportDate))}.` : ''}</p>`;
}

function officeSection(office) {
  if (office.kind === 'snapshot' || !office.months.length) {
    return '';
  }
  const max = Math.max(...office.months.map((month) => month.decided));
  const header = office.kind === 'cumulative' ? 'File checks' : 'Reports';
  const rows = office.months.map((month) => {
    const width = Math.max(2, Math.round((month.decided / max) * 100));
    return `            <tr>
              <th scope="row">${esc(monthLabel(month.month))}</th>
              <td>${num(month.reports)}</td>
              <td>${num(month.decided)}<span class="volume-bar" aria-hidden="true"><span style="width:${width}%"></span></span></td>
              <td>${num(month.approved)}</td>
              <td>${num(month.refused)}</td>
              <td>${pct(month.share)}</td>
            </tr>`;
  }).join('\n');

  return `<section class="analysis-office" aria-labelledby="office-${office.slug}">
        <h2 id="office-${office.slug}">${esc(office.name)}</h2>
        <p>${esc(basisNote(office))} <a href="${office.route}">${esc(office.name)} office page</a>.</p>
        <div class="table-wrap" role="region" aria-label="${esc(office.name)} decisions by month" tabindex="0">
          <table class="office-table">
            <caption>${esc(office.name)} decisions by month of the report period end, oldest month first. Share is approved divided by decided. A group below ${MIN_CASES} decided cases is hidden.</caption>
            <thead>
              <tr>
                <th scope="col">Month</th>
                <th scope="col">${header}</th>
                <th scope="col">Decided</th>
                <th scope="col">Approved</th>
                <th scope="col">Refused</th>
                <th scope="col">Approval share</th>
              </tr>
            </thead>
            <tbody>
${rows}
            </tbody>
          </table>
        </div>
      </section>`;
}

function hiddenHtml(analysis) {
  if (!analysis.hidden.length) {
    return 'No office-month group falls below 10 decided cases, so nothing is hidden for being too small.';
  }
  const items = analysis.hidden
    .map((month) => `${esc(month.name)}, ${esc(monthLabel(month.month))} (${num(month.decided)} case${month.decided === 1 ? '' : 's'})`)
    .join('; ');
  return `${analysis.hidden.length} office-month group${analysis.hidden.length === 1 ? '' : 's'} had fewer than 10 decided cases and ${analysis.hidden.length === 1 ? 'is' : 'are'} hidden: ${items}. A group that small cannot support a share.`;
}

function queueSection(queues) {
  const categories = (Array.isArray(queues && queues.categories) ? queues.categories : [])
    .map((row) => ({
      category: String(row && row.category || '').trim(),
      date: String(row && row.applications_received || '').slice(0, 10),
    }))
    .filter((row) => row.category)
    .sort((left, right) => (left.date || '9999').localeCompare(right.date || '9999')
      || left.category.localeCompare(right.category));
  const asOf = String(queues && queues.as_of || '').slice(0, 10);
  const rows = categories.map((row) => `            <tr>
              <th scope="row">${esc(row.category)}</th>
              <td>${/^\d{4}-\d{2}-\d{2}$/.test(row.date) ? `<time datetime="${esc(row.date)}">${esc(longDate(row.date))}</time>` : 'Not published'}</td>
            </tr>`).join('\n');

  return `<section class="analysis-office" aria-labelledby="queue-positions">
        <h2 id="queue-positions">Queue positions: Dublin</h2>
        <p>Dublin publishes the application date it has reached in each category. That date is a queue position: the office has reached applications received on or before it. It is not a decision date and not a wait time.</p>
        <p class="small-note">Read from the Dublin office page on ${esc(longDate(asOf) || 'an unknown date')}. Category names are as the office publishes them, including the asterisks; the office's footnotes are not repeated here. It does not say when any individual application will be decided.</p>
        <div class="table-wrap" role="region" aria-label="Dublin queue positions by category" tabindex="0">
          <table class="office-table">
            <caption>Dublin Visa Office queue position by category, oldest date first. A queue position is not a wait time.</caption>
            <thead><tr><th scope="col">Category</th><th scope="col">Application date reached</th></tr></thead>
            <tbody>
${rows || '              <tr><td colspan="2">No queue position is published in the stored snapshot.</td></tr>'}
            </tbody>
          </table>
        </div>
        <p><strong>No other office publishes a queue date, and there is no Dubai queue.</strong> The Irish visa office for the United Arab Emirates is Abu Dhabi, which publishes decision reports. The tracker holds no queue data for Dubai.</p>
      </section>`;
}

function notesSection(analysis) {
  const cumulative = analysis.offices.filter((office) => office.kind === 'cumulative' && office.first);
  const names = cumulative.map((office) => `${office.name}'s first archived report (${longDate(office.first)})`);
  const firstCumulative = names.length === 1
    ? `${names[0]} has no earlier report to compare with. The rows it already held are not counted in any month; the next report becomes the starting point.`
    : `${names.join(' and ')} have no earlier report to compare with. The rows they already held are not counted in any month; the next report becomes the starting point.`;
  return `<section class="analysis-office" aria-labelledby="not-shown">
        <h2 id="not-shown">What is not shown</h2>
        <ul class="analysis-points">
          <li><strong>Dublin</strong> publishes a rolling list, not dated reports, so it has no monthly figure. Its queue positions are above; its list total is on the <a href="/dublin-visa-decisions">Dublin office page</a>.</li>
          <li><strong>The first cumulative file.</strong> ${esc(firstCumulative)}</li>
          <li><strong>Groups below 10 cases.</strong> ${esc(hiddenHtml(analysis))}</li>
          <li><strong>Wait times.</strong> The files carry no application date, so the tracker cannot measure how long an application took. The <a href="/wait-times">community wait-time page</a> shows how many reports it holds.</li>
          <li><strong>Revisions.</strong> A check is counted only when neither the approved nor the refused total fell since the previous report. ${analysis.offices.some((office) => office.revised)
    ? 'Some checks lowered an earlier total, so they are left out rather than counted as negative decisions.'
    : 'Every check in this data met that rule.'}</li>
        </ul>
        <p class="small-note">An approval share describes the published rows. It is not the chance that any application is approved, and it does not control for visa category, nationality or application date, because those fields are not in the files.</p>
      </section>`;
}

export function renderAnalysisBody(analysis, queues) {
  const offices = analysis.offices.map(officeSection).filter(Boolean).join('\n      ');
  return `<p>Each figure below is a count from the stored official files. A month means the month in which the report period ended, not the month a person applied. Some offices publish a running file, so their figure counts the new rows added between reports.</p>
      <section class="analysis-office" aria-labelledby="summary-heading">
        <h2 id="summary-heading">What the numbers say</h2>
        ${summaryHtml(analysis)}
      </section>
      ${offices}
      ${queueSection(queues)}
      ${notesSection(analysis)}`;
}

export function buildDecisionsByOffice({ assetsRoot = ROOT, distDir } = {}) {
  const dist = path.resolve(distDir || path.join(ROOT, '.pages-dist'));
  const built = path.join(dist, 'decisions-by-office.html');
  const shellFile = fs.existsSync(built) ? built : path.join(assetsRoot, 'decisions-by-office.html');
  if (!fs.existsSync(shellFile)) throw new Error('decisions-by-office.html is missing');
  const shell = fs.readFileSync(shellFile, 'utf8');
  const marker = /<!-- decisions-by-office:start -->[\s\S]*?<!-- decisions-by-office:end -->/;
  if (!marker.test(shell)) throw new Error('decisions-by-office.html has no decisions-by-office markers');

  const reports = readJson(path.join(assetsRoot, 'data', 'reports', 'index.json'), { offices: {} });
  const queues = readJson(path.join(assetsRoot, 'data', 'dublin_queues.json'), { categories: [] });
  const analysis = buildAnalysis(reports);
  if (!analysis.totalDecided) {
    throw new Error('Decisions by office: no decided cases in the stored reports, so the page would be empty');
  }

  const body = renderAnalysisBody(analysis, queues);
  const html = shell.replace(marker, `<!-- decisions-by-office:start -->\n${body}\n      <!-- decisions-by-office:end -->`);
  fs.writeFileSync(built, html);
  return {
    offices: analysis.offices.filter((office) => office.months.length).length,
    groups: analysis.groups.length,
    hidden: analysis.hidden.length,
    decided: analysis.totalDecided,
    path: built,
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const result = buildDecisionsByOffice({});
  console.log(`Decisions by office: ${result.offices} office(s), ${result.groups} month group(s), ${result.hidden} hidden, ${result.decided.toLocaleString('en-IE')} decided case(s).`);
}
