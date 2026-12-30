#!/usr/bin/env node
/**
 * Office landing pages.
 *
 * Six substantive pages, one per published visa office. The page copy is
 * office-specific; this module owns the shared shell, schema, CTA and table
 * markup so the pages do not drift apart. Dynamic numbers are emitted as
 * `data-office="…"` spans and replaced at build time by deploy-pages.mjs from
 * data_manifest.json and visa_decisions.json.
 *
 *   node tools/build/office-pages.mjs --write
 *   node tools/build/office-pages.mjs --check
 */

import fs from 'node:fs';
import path from 'node:path';
import { writeFileIfChanged } from './write-json.mjs';
import { fileURLToPath } from 'node:url';
import { scopeTableHeaders } from './html-tables.mjs';
import { officeDatePickerHtml } from './office-dates.mjs';

import { SITE_ORIGIN } from './site-config.mjs';
import { longDate, SNAPSHOT_OFFICES, officeTopFreshness } from '../data/freshness.mjs';
import { OFFICE_SEO, officeTitle, officeDescription } from './office-seo.mjs';
import { refusalFigure } from './office-refusal.mjs';
import { officeWaitingStateHTML } from './freshness-ui.mjs';
import { breadcrumbNav } from './breadcrumbs.mjs';
import { deriveOfficeHistory, officeFileKind, summarizeDecisions } from '../data/office-history.mjs';
import { loadSearcherQueries, searcherWordingBlock } from './searcher-wording.mjs';
import { officeDatasetNode } from './dataset-schema.mjs';
import { OFFICE_BY_SLUG } from '../../shared/offices.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SITE = SITE_ORIGIN;
const REPOSITORY_URL = 'https://github.com/parth-soni-10/Irish-Visa-Tracker';
const CONTENT_DATES = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'content-dates.json'), 'utf8')).pages || {}; }
  catch { return {}; }
})();
const reviewedDate = (route) => String(CONTENT_DATES[route] || '2026-11-28').slice(0, 10);
const pct = (part, total) => `${total ? ((part / total) * 100).toFixed(1) : '0.0'}%`;
const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const esc = (value) => String(value).replace(/[&<>"]/g, (char) => HTML_ESCAPES[char]);

const OFFICE_CONTENT = [
  {
    slug: 'new-delhi',
    title: OFFICE_SEO['new-delhi'].title,
    description: OFFICE_SEO['new-delhi'].description,
    h1: 'Ireland visa decision New Delhi and Ireland visa decisions Delhi',
    subhead: 'Ireland visa decisions for India, Bangladesh, Nepal and Sri Lanka',
    kicker: 'New Delhi visa office',
    latestLabel: 'Latest official file',
    latestNote: 'Report date',
    fallback: {},
    sourceName: 'Embassy of Ireland, New Delhi — processing times and decisions',
    sourceLabel: 'Open the latest New Delhi ODS',
    dataUrl: '/data/visa_decisions.json',
    aboutName: 'Embassy of Ireland, New Delhi',
    coverage: ['India', 'Bangladesh', 'Nepal', 'Sri Lanka'],
    lede: 'The Embassy of Ireland in New Delhi — the New Delhi Visa Office, or NDVO — publishes a cumulative list of Irish visa decisions each morning. It covers applicants from India, Bangladesh, Nepal and Sri Lanka.',
    historyHtml: (f) => `The tracker’s searchable history covers <strong data-office="history">${f.history}</strong>, from ${longDate(f.firstHistoryDate)}.`,
    historyNote: 'New Delhi publishes one cumulative file on Tuesday and Thursday mornings. A row’s count is the total in that day’s file, not the number added that day; the newest row is the latest official file.',
    extraTableRow: (f) => `<tr><th>Latest official-file day</th><td><span data-office="latest-day">${esc(f.latestDay || '')}</span></td></tr>\n            <tr><th>Tracker’s latest day</th><td><span data-office="tracker-latest">${esc(f.trackerLatest || '')}</span></td></tr>`,
    whatHtml: `
      <p>Each morning, by about 11:00 Indian Standard Time, the Embassy publishes a cumulative spreadsheet of visa decisions made in 2026 up to the previous day. Each row is an application number and one outcome: <strong>Approved</strong> or <strong>Refused</strong>.</p>
      <p>The list is cumulative, not a daily-only file. The tracker keeps the dated history, so you can search one application number or see how many decisions were published on a given day.</p>
      <p>New Delhi does not provide individual status updates. The published list is the status record; the embassy asks applicants not to contact it for updates.</p>`,
    scopeHtml: `
      <p>New Delhi accepts visa applications from <strong>India, Bangladesh, Nepal and Sri Lanka</strong>.</p>
      <p>A VFS centre is not the visa office. Your receipt or acknowledgement shows which office has your file.</p>
      <p>Some applications are transferred to Dublin for processing: EU Free Movement family applications; Join Family applications for an Irish national de facto partner, a CSEP/HA de facto partner or a UK national; Minister of Religion; and Volunteer. Those decisions appear in Dublin’s list, not New Delhi’s.</p>
      <p>If your number is missing here, search <a href="/visa?tab=search">all six offices</a> before concluding anything.</p>`,
    scheduleTitle: 'New Delhi processing times',
    scheduleHtml: `
      <div class="table-wrap" role="region" aria-label="New Delhi processing times" tabindex="0">
        <table class="office-table">
          <caption>Official usual timeframes published by the embassy</caption>
          <thead><tr><th>Visa category</th><th>First-instance decision</th><th>Appeal decision</th></tr></thead>
          <tbody>
            <tr><th>Employment — Category A</th><td>4–6 weeks</td><td>6 calendar months</td></tr>
            <tr><th>Employment — Category B</th><td>8–10 weeks</td><td>6 calendar months</td></tr>
            <tr><th>Join Family</th><td>6–12 months</td><td>12 calendar months</td></tr>
            <tr><th>Study</th><td>4–8 weeks</td><td>6 calendar months</td></tr>
            <tr><th>Business / Conference / Event</th><td>4 weeks</td><td>N/A</td></tr>
            <tr><th>Visit</th><td>6–8 weeks</td><td>N/A</td></tr>
          </tbody>
        </table>
      </div>
      <p class="small-note">Official usual timeframes published on 17 September 2026. They are <strong>not guarantees</strong>. They count working days from receipt at the embassy and exclude VFS appointment waits, document transit and return delivery. The embassy advises applying up to 90 days before travel.</p>
      <p class="small-note">From 1 June 2026, short-stay refusal appeals are no longer available except for EU Free Movement cases. Read your decision letter for the route that applies.</p>`,
    missingExtra: '<li><strong>Another office may have the file.</strong> Some categories are decided in Dublin; search all six offices rather than assuming New Delhi refused or lost the application.</li>',
    dataNoteHtml: (f) => `<p>Latest official file: <span data-office="latest-date">${longDate(f.latest)}</span>. Tracker checked: <span data-office="checked-date">${longDate(f.checked)}</span>. History: <span data-office="archive">${f.archive}</span>. The tracker keeps the New Delhi history as <code>[date, application number, decision]</code> rows. The latest official cumulative file is the authority for the counts above; the history adds the dated days the embassy has published.</p>`,
    faq: () => [
      ['How often does New Delhi publish visa decisions?', 'Each morning, by about 11:00 Indian Standard Time, the embassy publishes a cumulative list of decisions made in 2026 up to the previous day.'],
      ['Where do I find my New Delhi application number?', 'Use the 8-digit application number on your receipt, acknowledgement email or decision email. An IRL prefix, spaces and dashes are optional. Do not use a VFS reference, passport number or courier tracking number.'],
      ['Which countries does the New Delhi visa office handle?', 'India, Bangladesh, Nepal and Sri Lanka. Some categories are processed in Dublin instead, so search all six offices if your number is missing.'],
      ['Why is my application number not in the New Delhi list?', 'It may not be decided or published yet, your file may be with Dublin, the number may be in a different format, or the latest file may not have loaded. A missing number is not a refusal.'],
      ['How long does a New Delhi visa take?', 'The embassy’s published usual timeframes are 4–6 weeks for Employment Category A, 8–10 weeks for Category B, 4–8 weeks for Study, 4 weeks for Business/Conference/Event, 6–8 weeks for Visit and 6–12 months for Join Family. They are not guarantees and exclude VFS transit.'],
      ['Does an Approved result mean my passport is ready?', 'No. The list records the decision, not the passport’s location. Wait for the official decision letter and the VFS return process.'],
    ],
    countryFaq: () => [
      ['I applied in India. Is my decision always in the New Delhi file?', 'Most applications lodged in India are decided by the New Delhi visa office and appear in its published file. Some categories are transferred to Dublin, including specified Join Family, EU Free Movement, Minister of Religion and Volunteer applications; those decisions appear in the Dublin list instead.'],
      ['Do applications from Bangladesh, Nepal and Sri Lanka appear in the same New Delhi file?', 'Yes. The New Delhi visa office covers India, Bangladesh, Nepal and Sri Lanka, and its published file lists decisions for all four. A VFS centre in your country is not a separate visa office.'],
      ['My number from Bangladesh, Nepal or Sri Lanka is missing. Does that mean refusal?', 'No. It may not be decided or published yet, it may be in Dublin if the application was transferred, or the number may be written differently. A missing number is not a refusal.'],
    ],
  },
  {
    slug: 'beijing',
    snapshot: true,
    title: OFFICE_SEO.beijing.title,
    description: OFFICE_SEO.beijing.description,
    h1: 'Beijing Irish visa decisions',
    subhead: 'Ireland visa decisions for China, Hong Kong, Macau and Mongolia',
    kicker: 'Beijing visa office',
    latestLabel: 'Latest snapshot',
    latestNote: 'Snapshot date',
    fallback: {},
    sourceName: 'Embassy of Ireland, Beijing — visa decisions',
    sourceLabel: 'Open the latest Beijing ODS',
    dataUrl: '/data/embassy-beijing.json',
    aboutName: 'Embassy of Ireland, Beijing',
    coverage: ['China', 'Hong Kong', 'Macau', 'Mongolia'],
    lede: 'The Embassy of Ireland in Beijing publishes a cumulative decision file for the applications it handles, covering China, Hong Kong, Macau and Mongolia.',
    historyHtml: (f) => `The tracker holds <strong data-office="history">${f.history}</strong>, not a full dated history.`,
    historyNote: 'Beijing publishes a cumulative decision file rather than dated daily reports. The tracker holds the latest snapshot, so this table has a single row.',
    whatHtml: (f) => `
      <p>Beijing publishes a cumulative decision file for its visa office. The tracker records the latest published snapshot rather than a dated daily archive.</p>
      <p data-office="check-copy">The last successful check on <span data-office="checked-date">${longDate(f.checked)}</span> found no newer decision-file link than the <span data-office="latest-date">${longDate(f.latest)}</span> snapshot. That does not mean no decisions have been made since; it means the tracker has not found a newer published file.</p>
      <p>Check the official Beijing page for a newer file, and use the search above to check the snapshot the tracker holds.</p>`,
    scopeHtml: `
      <p>Beijing accepts visa applications from <strong>China, Hong Kong, Macau and Mongolia</strong>.</p>
      <p>A VFS centre is not the visa office. Your receipt or acknowledgement shows which office has your file.</p>
      <p>If your number is missing here, search <a href="/visa?tab=search">all six offices</a> before concluding anything.</p>`,
    scheduleTitle: 'How to read the Beijing snapshot',
    scheduleHtml: `
      <p>Beijing’s file is a snapshot, not a daily list. The tracker does not hold a separate dated history for Beijing, so the counts on this page describe the latest snapshot only.</p>
      <p>The snapshot date is the date of the published file, not the date of an individual decision. A recent decision may not appear until the office publishes a newer file.</p>
      <p>If the official page shows a file newer than the one linked here, the official file is the authority.</p>`,
    missingExtra: '<li><strong>The snapshot may not have been refreshed.</strong> The tracker’s last successful check found no newer decision-file link than the snapshot shown above.</li>',
    dataNoteHtml: '<p>The tracker stores the latest Beijing snapshot. It is searchable by application number, but it is not a complete dated archive.</p>',
    faq: () => [
      ['How often does Beijing publish visa decisions?', 'The office publishes a cumulative decision file on its official page. The tracker keeps the latest snapshot; its last successful check found no newer file link than the snapshot shown on this page.'],
      ['Which countries does the Beijing visa office handle?', 'China, Hong Kong, Macau and Mongolia.'],
      ['Why is my application number not in the Beijing list?', 'The decision may not be published yet, the snapshot may not include it, your file may be with another office, or the number may be in a different format. A missing number is not a refusal.'],
      ['Is the Beijing data live?', 'No. It is the latest published snapshot the tracker has found, not a live feed or a daily archive.'],
      ['Does an Approved result mean my passport is ready?', 'No. The list records the decision, not the passport’s location. Wait for the official decision letter and the VFS return process.'],
    ],
    countryFaq: () => [
      ['I applied in China. Where are Beijing decisions published?', 'The Beijing visa office publishes a cumulative decision file on its official page for China, Hong Kong, Macau and Mongolia. The tracker holds the latest snapshot it has found; check the official page for a newer file.'],
      ['Do Hong Kong, Macau and Mongolia applications appear in the Beijing snapshot?', 'Yes. The Beijing office covers China, Hong Kong, Macau and Mongolia. The snapshot is cumulative for the applications it handles, not a dated daily archive.'],
    ],
  },
  {
    slug: 'abu-dhabi',
    title: OFFICE_SEO['abu-dhabi'].title,
    description: OFFICE_SEO['abu-dhabi'].description,
    h1: 'Abu Dhabi Irish visa decisions',
    subhead: 'Ireland visa decisions for the UAE, Gulf and North Africa',
    kicker: 'Abu Dhabi visa office',
    latestLabel: 'Latest weekly report',
    latestNote: 'Week ending',
    fallback: {},
    sourceName: 'Embassy of Ireland, Abu Dhabi — weekly decision reports',
    sourceLabel: 'Open the latest Abu Dhabi PDF',
    dataUrl: '/data/embassy-abu-dhabi.json',
    aboutName: 'Embassy of Ireland, Abu Dhabi',
    coverage: ['United Arab Emirates', 'Afghanistan', 'Algeria', 'Bahrain', 'Jordan', 'Kuwait', 'Lebanon', 'Libya', 'Morocco', 'Oman', 'Qatar', 'Sudan', 'Syria', 'Tunisia'],
    lede: 'The Embassy of Ireland in Abu Dhabi publishes visa decisions in weekly PDF reports for the UAE, Afghanistan, Algeria, Bahrain, Jordan, Kuwait, Lebanon, Libya, Morocco, Oman, Qatar, Sudan, Syria and Tunisia.',
    historyHtml: (f) => `The tracker’s archive holds <strong data-office="history">${f.history}</strong>.`,
    historyNote: 'Each row is one weekly report. The count is the number of decisions listed in that report, and the report date is the end of its reporting period.',
    whatHtml: `
      <p>Abu Dhabi publishes a weekly PDF decision report. Each report covers a period and lists the applications decided in that period, with an approved or refused outcome.</p>
      <p>The report date is the end of the period, not the date of an individual decision. A number may appear in one weekly report and not another, so search the office history rather than only the latest file.</p>
      <p>The tracker keeps each dated report it has ingested, which is what makes the weekly history searchable.</p>`,
    scopeHtml: `
      <p>Abu Dhabi accepts visa applications from the <strong>United Arab Emirates, Afghanistan, Algeria, Bahrain, Jordan, Kuwait, Lebanon, Libya, Morocco, Oman, Qatar, Sudan, Syria and Tunisia</strong>.</p>
      <p>Abu Dhabi’s published country list does not include Pakistan. Join-family applications from residents of Pakistan are considered by the <a href="/dublin-visa-decisions">Dublin Visa Office</a>.</p>
      <p>A VFS centre is not the visa office. Your receipt or acknowledgement shows which office has your file.</p>
      <p>If your number is missing here, search <a href="/visa?tab=search">all six offices</a> before concluding anything.</p>`,
    scheduleTitle: 'How the weekly reports work',
    scheduleHtml: (f) => `
      <p>Each report covers a reporting period and ends on the report date shown above. The applications in that report may have been decided at different points inside the period.</p>
      <p>The archive currently holds ${f.history}. A missing number may be in an earlier or later report, so use the office history and check the official page for the newest file.</p>
      <p>Weekly reports are snapshots of their period, not a live queue. They do not show when an individual passport will be returned.</p>`,
    missingExtra: '<li><strong>Try the weekly archive.</strong> A number may be in an earlier or later weekly report rather than the latest one.</li>',
    dataNoteHtml: '<p>The tracker stores each dated Abu Dhabi weekly report. The archive count covers the reports it has ingested, not every report the embassy has ever published.</p>',
    faq: () => [
      ['How often does Abu Dhabi publish visa decisions?', 'The office publishes weekly PDF decision reports. Each report covers a period and carries the period-end date.'],
      ['Which countries does the Abu Dhabi visa office handle?', 'The United Arab Emirates, Afghanistan, Algeria, Bahrain, Jordan, Kuwait, Lebanon, Libya, Morocco, Oman, Qatar, Sudan, Syria and Tunisia.'],
      ['Why is my number missing from the latest Abu Dhabi report?', 'It may be in an earlier or later weekly report, the decision may not be published yet, or your file may be with another office. Search the archive before treating it as a refusal.'],
      ['What does the report date mean?', 'It is the end of the reporting period, not the date of an individual decision.'],
      ['Does an Approved result mean my passport is ready?', 'No. The report records the decision, not the passport’s location. Wait for the official decision letter and the VFS return process.'],
    ],
    countryFaq: () => [
      ['I applied in the UAE. Which file contains my decision?', 'Applications handled by the Abu Dhabi visa office appear in its weekly PDF reports. The report date is the end of the reporting period, not the date of your individual decision.'],
      ['Does Abu Dhabi handle applications from Saudi Arabia?', 'The Abu Dhabi published country list covers the UAE, Afghanistan, Algeria, Bahrain, Jordan, Kuwait, Lebanon, Libya, Morocco, Oman, Qatar, Sudan, Syria and Tunisia, but not Saudi Arabia or Pakistan. Visa-required nationals resident in Saudi Arabia should check the Ankara office; applications from Pakistan may be handled in Dublin. Search all six offices if unsure.'],
    ],
  },
  {
    slug: 'abuja',
    title: OFFICE_SEO.abuja.title,
    description: OFFICE_SEO.abuja.description,
    h1: 'Abuja Irish visa decisions',
    subhead: 'Ireland visa decisions for Nigeria, Ghana, Côte d’Ivoire and Senegal',
    kicker: 'Abuja visa office',
    latestLabel: 'Latest weekly report',
    latestNote: 'Week ending',
    fallback: {},
    sourceName: 'Embassy of Ireland, Abuja — weekly decision reports',
    sourceLabel: 'Open the latest Abuja PDF',
    dataUrl: '/data/embassy-abuja.json',
    aboutName: 'Embassy of Ireland, Abuja',
    coverage: ['Nigeria', 'Côte d’Ivoire', 'Ghana', 'Senegal'],
    lede: 'The Embassy of Ireland in Abuja publishes visa decisions in weekly PDF reports for Nigeria, Côte d’Ivoire, Ghana and Senegal.',
    historyHtml: (f) => `The tracker’s archive holds <strong data-office="history">${f.history}</strong>.`,
    historyNote: 'Each row is one weekly report. The count is the number of decisions listed in that report, and the report date is the end of its reporting period.',
    whatHtml: `
      <p>Abuja publishes a weekly PDF decision report. Each report covers a period and lists the applications decided in that period, with an approved or refused outcome.</p>
      <p>The report date is the end of the period, not the date of an individual decision. A number may appear in one weekly report and not another, so search the office history rather than only the latest file.</p>
      <p>The tracker keeps each dated report it has ingested, including older reports that the office no longer highlights.</p>`,
    scopeHtml: `
      <p>Abuja accepts visa applications from <strong>Nigeria, Côte d’Ivoire, Ghana and Senegal</strong>.</p>
      <p>A VFS centre is not the visa office. Your receipt or acknowledgement shows which office has your file.</p>
      <p>If your number is missing here, search <a href="/visa?tab=search">all six offices</a> before concluding anything.</p>`,
    scheduleTitle: 'How the weekly reports work',
    scheduleHtml: (f) => `
      <p>Each report covers a reporting period and ends on the report date shown above. The applications in that report may have been decided at different points inside the period.</p>
      <p>The archive currently holds ${f.history}. A missing number may be in an earlier or later report, so use the office history and check the official page for the newest file.</p>
      <p>Weekly reports are snapshots of their period, not a live queue. They do not show when an individual passport will be returned.</p>`,
    missingExtra: '<li><strong>Try the weekly archive.</strong> A number may be in an earlier or later weekly report rather than the latest one.</li>',
    dataNoteHtml: '<p>The tracker stores each dated Abuja weekly report. The archive count covers the reports it has ingested, not every report the embassy has ever published.</p>',
    faq: () => [
      ['How often does Abuja publish visa decisions?', 'The office publishes weekly PDF decision reports. Each report covers a period and carries the period-end date.'],
      ['Which countries does the Abuja visa office handle?', 'Nigeria, Côte d’Ivoire, Ghana and Senegal.'],
      ['Why is my number missing from the latest Abuja report?', 'It may be in an earlier or later weekly report, the decision may not be published yet, or your file may be with another office. Search the archive before treating it as a refusal.'],
      ['What does the report date mean?', 'It is the end of the reporting period, not the date of an individual decision.'],
      ['Does an Approved result mean my passport is ready?', 'No. The report records the decision, not the passport’s location. Wait for the official decision letter and the VFS return process.'],
    ],
    countryFaq: () => [
      ['I applied in Nigeria. Where do Abuja decisions appear?', 'Applications handled by the Abuja visa office appear in its weekly PDF reports for Nigeria, Côte d’Ivoire, Ghana and Senegal. Each report covers a period and carries the period-end date.'],
      ['Do Ghana and Côte d’Ivoire applications appear in the Abuja reports?', 'Yes. The Abuja office covers Nigeria, Ghana, Côte d’Ivoire and Senegal. A number may appear in an earlier or later weekly report rather than the latest one, so search the office archive.'],
    ],
  },
  {
    slug: 'ankara',
    title: OFFICE_SEO.ankara.title,
    description: OFFICE_SEO.ankara.description,
    h1: 'Ankara Irish visa decisions',
    subhead: 'Ireland visa decisions for Türkiye, Azerbaijan and Saudi residents',
    kicker: 'Ankara visa office',
    latestLabel: 'Latest weekly report',
    latestNote: 'Week ending',
    fallback: {},
    sourceName: 'Embassy of Ireland, Ankara — weekly decision report',
    sourceLabel: 'Open the latest Ankara PDF',
    dataUrl: '/data/embassy-ankara.json',
    aboutName: 'Embassy of Ireland, Ankara',
    coverage: ['Türkiye', 'Azerbaijan', 'Visa-required nationals resident in Saudi Arabia'],
    lede: 'The Embassy of Ireland in Ankara publishes visa decisions in weekly PDF reports, including scanned reports, for Türkiye, Azerbaijan and visa-required nationals resident in Saudi Arabia.',
    historyHtml: (f) => `The tracker’s archive holds <strong data-office="history">${f.history}</strong>.`,
    historyNote: 'Each row is one weekly report. Ankara reports can be scanned documents, so counts come from OCR-extracted rows; verify any row against the official PDF.',
    whatHtml: `
      <p>Ankara publishes a weekly PDF decision report. Each report covers a period and lists the applications decided in that period, with an approved or refused outcome.</p>
      <p>Some Ankara reports are image-based PDFs. The tracker extracts their text with OCR at 300 DPI and stores the result as a searchable report, so a name or number can be misread at the source.</p>
      <p>The official PDF is always the authority. If a row looks wrong, check the source file before relying on it.</p>`,
    scopeHtml: `
      <p>Ankara accepts visa applications from <strong>Türkiye, Azerbaijan and visa-required nationals resident in Saudi Arabia</strong>.</p>
      <p>A VFS centre is not the visa office. Your receipt or acknowledgement shows which office has your file.</p>
      <p>If your number is missing here, search <a href="/visa?tab=search">all six offices</a> before concluding anything.</p>`,
    scheduleTitle: 'How the weekly reports and OCR work',
    scheduleHtml: (f) => `
      <p>Each report covers a reporting period and ends on the report date shown above. The applications in that report may have been decided at different points inside the period.</p>
      <p>Ankara reports can be scanned documents. The tracker uses poppler and Tesseract OCR at 300 DPI to make them searchable. OCR can miss or misread a character, so the extracted row is a finding aid, not a certified copy.</p>
      <p>The archive currently holds ${f.history}. A missing number may be in an earlier or later report, so use the office history and check the official page for the newest file.</p>`,
    missingExtra: '<li><strong>OCR may have missed the row.</strong> Check the official PDF for the report period before treating a missing number as unpublished.</li>',
    dataNoteHtml: '<p>The tracker stores each dated Ankara weekly report. OCR-extracted rows are compared with the report date and office, but the official PDF remains the authority.</p>',
    faq: () => [
      ['How often does Ankara publish visa decisions?', 'The office publishes weekly PDF decision reports. Each report covers a period and carries the period-end date.'],
      ['Which countries does the Ankara visa office handle?', 'Türkiye, Azerbaijan and visa-required nationals resident in Saudi Arabia.'],
      ['Why is my number missing from the Ankara list?', 'It may be in an earlier or later report, the decision may not be published yet, OCR may have missed the row, or your file may be with another office. Check the official PDF before treating it as a refusal.'],
      ['Why does Ankara data have an OCR note?', 'Some reports are scanned images. The tracker extracts their text with OCR to make them searchable; the official PDF is the authority.'],
      ['Does an Approved result mean my passport is ready?', 'No. The report records the decision, not the passport’s location. Wait for the official decision letter and the VFS return process.'],
    ],
    countryFaq: () => [
      ['I applied in Türkiye. Where are Ankara decisions published?', 'The Ankara visa office publishes weekly PDF reports for Türkiye, Azerbaijan and visa-required nationals resident in Saudi Arabia. Some reports are scanned, so OCR may miss a row; check the official PDF.'],
      ['I am a visa-required national resident in Saudi Arabia. Does Ankara handle my application?', 'Ankara’s published scope includes visa-required nationals resident in Saudi Arabia. Your receipt or acknowledgement shows which office has your file; if the number is missing, search all six offices and check the official Ankara PDF.'],
    ],
  },
  {
    slug: 'dublin',
    snapshot: true,
    // The official Dublin table publishes only its newest rows, while the
    // stored file keeps the rows read from earlier files. Dublin is the only
    // office that gets a paged list of every stored decision.
    decisionsList: true,
    decisionsNote: 'In the latest official table',
    title: OFFICE_SEO.dublin.title,
    description: OFFICE_SEO.dublin.description,
    h1: 'Dublin Irish visa decisions',
    subhead: 'Ireland visa decisions for Pakistan and transferred applications',
    kicker: 'Dublin visa office',
    latestLabel: 'Latest snapshot',
    latestNote: 'Report date',
    fallback: {},
    sourceName: 'Immigration Service Delivery — visa decisions',
    sourceLabel: 'Open the official Dublin decisions page',
    dataUrl: '/data/embassy-dublin.json',
    aboutName: 'Immigration Service Delivery, Dublin Visa Office',
    coverage: ['Ireland', 'Pakistan', 'Applications transferred from overseas offices'],
    lede: 'The Dublin Visa Office publishes decisions every Tuesday and a queue of processing dates by category. It handles join-family applications from Pakistan and applications transferred from overseas offices for certain categories.',
    historyHtml: 'The official table lists only its newest rows. The tracker holds <strong data-office="history">the latest snapshot</strong>, and <a href="#dublin-decisions">the list below holds every stored decision</a>. Dublin publishes decisions every Tuesday.',
    historyNote: 'Dublin publishes a snapshot of its decision list. Repeated checks of an unchanged snapshot are collapsed into one row, so each row is a distinct published list.',
    whatHtml: `
      <p>Dublin publishes a decision list every Tuesday and a separate queue of processing dates by visa category. The decision list is a snapshot of the latest published table, not a full dated archive on this site.</p>
      <p>The Dublin queue is not a decision list. It shows the application date the office has reached in each category; it does not say whether an individual application has been decided.</p>
      <p>Dublin also decides applications transferred from overseas offices, so a number that is missing from an embassy list may still appear here.</p>`,
    scopeHtml: `
      <p>Dublin handles applications transferred from overseas offices and certain categories, including EU Free Movement family applications; Join Family applications for an Irish national de facto partner, a CSEP/HA de facto partner or a UK national; Minister of Religion; and Volunteer.</p>
      <p>Join-family visa applications from residents of <strong>Pakistan</strong> are considered by the Dublin Visa Office.</p>
      <p>Dublin also publishes the queue for visa categories processed by the Dublin Visa Office. The queue is shown on <a href="/visa-processing-times">processing times</a>, not as an individual decision.</p>
      <p>A VFS centre is not the visa office. Your receipt or acknowledgement shows which office has your file.</p>`,
    scheduleTitle: 'Tuesday decisions and the Dublin queue',
    scheduleHtml: `
      <p>Dublin publishes visa decisions every Tuesday. A decision made after the latest snapshot may not appear until the next Tuesday publication.</p>
      <p>The Dublin queue covers 13 visa categories. It shows the processing date reached, not a decision for a particular application. Use <a href="/visa-processing-times">processing times</a> for the queue and this page for the published decision list.</p>
      <p>If your number is missing from the latest snapshot, check the official Dublin page on the next Tuesday before treating it as unpublished.</p>`,
    missingExtra: '<li><strong>Dublin publishes on Tuesdays.</strong> A decision made after the latest snapshot may appear in next week’s publication.</li>',
    dataNoteHtml: '<p>The tracker stores the latest Dublin decision snapshot and the Dublin queue separately. It does not hold a dated Dublin decision history.</p>',
    faq: () => [
      ['How often does Dublin publish visa decisions?', 'The Dublin Visa Office publishes visa decisions every Tuesday.'],
      ['Which applications does the Dublin visa office handle?', 'Dublin handles applications transferred from overseas offices and certain categories, including EU Free Movement family applications, specified Join Family categories, Minister of Religion and Volunteer. Check your receipt and the official ISD page for your file.'],
      ['Why is my number missing from the Dublin list?', 'The decision may not be published until the next Tuesday, your file may be with another office, or the number may be in a different format. A missing number is not a refusal.'],
      ['Which countries does the Dublin visa office handle?', 'It handles applications transferred from overseas offices and certain categories. Join-family applications from residents of Pakistan are considered in Dublin.'],
      ['What is the Dublin queue?', 'It is a set of processing dates by visa category, not an individual decision list. See the processing times page for the current queue.'],
      ['Does an Approved result mean my passport is ready?', 'No. The list records the decision, not the passport’s location. Wait for the official decision letter and the VFS return process.'],
    ],
    countryFaq: () => [
      ['I applied in Pakistan. Is my decision in the Dublin list?', 'Join-family applications from residents of Pakistan are considered by the Dublin Visa Office, and some applications are transferred there. Dublin publishes decisions every Tuesday; check the latest snapshot and search all six offices if the number is missing.'],
      ['Does Dublin handle every application from Pakistan?', 'No. Dublin handles specified categories and applications transferred from overseas offices, including join-family applications from residents of Pakistan. A VFS centre is not the visa office; your receipt or acknowledgement shows where your file is.'],
    ],
  },
];

const OFFICES = OFFICE_CONTENT.map((office) => {
  const shared = OFFICE_BY_SLUG[office.slug];
  if (!shared) throw new Error(`office-pages: unknown office ${office.slug}`);
  return {
    ...office,
    name: shared.name,
    file: shared.page,
    route: shared.route,
    sourceUrl: shared.sourceUrl,
  };
});

function readJsonFile(relative) {
  const file = path.join(ROOT, relative);
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`office-pages: cannot read ${relative}: ${error.message}`);
  }
}

function recordFor(map, slug, file) {
  const record = map.get(slug);
  if (!record) throw new Error(`office-pages: ${file} has no entry for ${slug}`);
  return record;
}

function requiredNumber(label, ...values) {
  for (const value of values) {
    if (value === undefined || value === null || value === '') continue;
    const number = Number(value);
    if (Number.isFinite(number)) return number;
  }
  throw new Error(`office-pages: ${label} is missing`);
}

// The checked-in fallbacks are the source of the title, FAQ answers, citation
// and JSON-LD, which the build does not rewrite. Derive them from the same
// canonical files the build injects into the data-office spans so a data
// update cannot leave the checked-in page contradicting its own title.
const CURRENT_DATA = (() => {
  const freshness = readJsonFile('data/freshness.json');
  const manifest = readJsonFile('data/data_manifest.json');
  const visa = readJsonFile('data/visa_decisions.json');
  if (!Array.isArray(visa)) throw new Error('office-pages: data/visa_decisions.json must be an array');
  const byDate = summarizeDecisions(visa);
  return {
    freshnessBySlug: new Map((Array.isArray(freshness.offices) ? freshness.offices : []).map((office) => [office.slug, office])),
    manifestBySlug: new Map((Array.isArray(manifest.offices) ? manifest.offices : []).map((office) => [office.slug, office])),
    byDate,
    dates: [...byDate.keys()].sort(),
  };
})();
const count = (value) => requiredNumber('display count', value).toLocaleString('en-IE');
function hydrateOffice(office) {
  const freshness = recordFor(CURRENT_DATA.freshnessBySlug, office.slug, 'data/freshness.json');
  const embassy = readJsonFile(`data/embassy-${office.slug}.json`);
  const manifest = recordFor(CURRENT_DATA.manifestBySlug, office.slug, 'data/data_manifest.json');
  const reportDate = String(freshness.report_date || embassy.report_date || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(reportDate)) {
    throw new Error(`office-pages: ${office.slug} has no valid report date`);
  }
  const checked = String(freshness.last_success_at || freshness.checked_at || embassy.as_of || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(checked)) {
    throw new Error(`office-pages: ${office.slug} has no valid checked date`);
  }
  if (!embassy.source_file) throw new Error(`office-pages: ${office.slug} has no source file`);
  const decisions = requiredNumber(`${office.slug} decisions`, freshness.decisions, Array.isArray(embassy.decisions) ? embassy.decisions.length : undefined);
  const approved = requiredNumber(`${office.slug} approved`, freshness.approved);
  const refused = requiredNumber(`${office.slug} refused`, freshness.refused);
  const snapshot = Boolean(office.snapshot) || SNAPSHOT_OFFICES.has(office.slug);
  const reportCount = Array.isArray(manifest.archive_reports) ? manifest.archive_reports.length : 0;
  if (!snapshot && office.slug !== 'new-delhi' && reportCount < 1) {
    throw new Error(`office-pages: ${office.slug} has no archived reports`);
  }
  const archiveTotal = requiredNumber(`${office.slug} archive decisions`, manifest.archive_decisions);
  if (office.slug === 'new-delhi' && CURRENT_DATA.dates.length === 0) {
    throw new Error('office-pages: data/visa_decisions.json has no dated decisions');
  }
  const history = deriveOfficeHistory({
    slug: office.slug,
    snapshot,
    reportCount,
    archiveTotal,
    dates: CURRENT_DATA.dates,
    byDate: CURRENT_DATA.byDate,
    officialDate: manifest.report_date || reportDate,
  });
  if (office.slug === 'new-delhi' && !history.latestDay) {
    throw new Error('office-pages: New Delhi has no latest official-file day');
  }
  const fallback = {
    ...office.fallback,
    latest: reportDate,
    checked,
    decisions,
    approved,
    refused,
    history: history.history,
    archive: history.archive,
  };
  if (history.firstHistoryDate) fallback.firstHistoryDate = history.firstHistoryDate;
  if (history.latestDay) fallback.latestDay = history.latestDay;
  if (history.trackerLatest) fallback.trackerLatest = history.trackerLatest;
  if (typeof freshness.observation_note === 'string' && freshness.observation_note.trim()) {
    fallback.observation = freshness.observation_note.trim();
  }
  fallback.waiting = officeWaitingStateHTML({
    name: office.name,
    reportDate,
    overdue: Boolean(freshness.overdue),
    sourceUrl: office.sourceUrl,
  });
  // Keep the checked-in page stable on any calendar day; the build injects the
  // live "Updated today" wording against the site's time zone before serving.
  fallback.topFreshness = officeTopFreshness(freshness, new Date(), { allowToday: false });
  office.fallback = fallback;
  office.sourceFile = embassy.source_file;
}

for (const office of OFFICES) hydrateOffice(office);

const content = (value, f) => (typeof value === 'function' ? value(f) : value);

function latestFaq(office) {
  const f = office.fallback;
  return [
    `How current is the ${office.name} data?`,
    `The latest official ${officeFileKind(office.slug, office.snapshot)} is dated ${longDate(f.latest)} and contains ${count(f.decisions)} decisions: ${count(f.approved)} approved and ${count(f.refused)} refused.`,
  ];
}

function faqItems(office) {
  return [latestFaq(office), ...office.faq(office.fallback)];
}

function countryFaqItems(office) {
  return typeof office.countryFaq === 'function' ? office.countryFaq(office.fallback) : [];
}

function schemaFor(office) {
  const f = office.fallback;
  const manifest = {
    offices: OFFICES.map((item) => ({
      slug: item.slug,
      name: item.name,
      report_date: item.fallback.latest,
      decisions: item.fallback.decisions,
      approved: item.fallback.approved,
      refused: item.fallback.refused,
    })),
  };
  const faq = faqItems(office)
    .concat(countryFaqItems(office))
    .map(([question, answer]) => ({
    '@type': 'Question',
    name: question,
    acceptedAnswer: { '@type': 'Answer', text: answer },
  }));
  const graph = [
    {
      '@type': 'WebPage',
      '@id': `${SITE}${office.route}#webpage`,
      url: `${SITE}${office.route}`,
      name: office.h1,
      description: officeDescription(office.slug, f.latest, f.decisions, f.approved, f.refused, f.checked),
      inLanguage: 'en',
      isPartOf: { '@id': `${SITE}/#website` },
      about: { '@type': 'GovernmentOffice', name: office.aboutName },
      author: { '@id': `${SITE}/#author` },
      publisher: { '@id': `${SITE}/#organization` },
      dateModified: f.checked,
      breadcrumb: { '@id': `${SITE}${office.route}#breadcrumb` },
    },
    {
      '@type': 'Person',
      '@id': `${SITE}/#author`,
      name: 'Parth Soni',
      url: `${SITE}/about`,
      sameAs: [REPOSITORY_URL],
    },
    {
      '@type': 'Organization',
      '@id': `${SITE}/#organization`,
      name: 'Irish Visa Decision Tracker',
      url: `${SITE}/`,
      logo: {
        '@type': 'ImageObject',
        url: `${SITE}/icon-512.png`,
        width: 512,
        height: 512,
      },
      founder: { '@id': `${SITE}/#author` },
      sameAs: [REPOSITORY_URL],
      publishingPrinciples: `${SITE}/about#method`,
      correctionsPolicy: `${SITE}/corrections`,
    },
    {
      '@type': 'BreadcrumbList',
      '@id': `${SITE}${office.route}#breadcrumb`,
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Tracker', item: `${SITE}/` },
        { '@type': 'ListItem', position: 2, name: 'Visa offices', item: `${SITE}/decisions-by-office` },
        { '@type': 'ListItem', position: 3, name: `${office.name} visa decisions`, item: `${SITE}${office.route}` },
      ],
    },
    officeDatasetNode(manifest, office),
    {
      '@type': 'FAQPage',
      '@id': `${SITE}${office.route}#faq`,
      mainEntity: faq,
    },
  ];
  return JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }, null, 2);
}

function stats(office) {
  const f = office.fallback;
  return `<div class="status-grid">
        <div class="status-card"><span class="status-kicker" data-office="latest-label">${office.latestLabel}</span><strong data-office="latest-date">${longDate(f.latest)}</strong><span data-office="latest-note">${office.latestNote}</span></div>
        <div class="status-card"><span class="status-kicker">Decisions</span><strong data-office="decisions">${f.decisions.toLocaleString('en-IE')}</strong><span>${office.decisionsNote || 'In the latest file'}</span></div>
        <div class="status-card"><span class="status-kicker">Approved</span><strong data-office="approved">${f.approved.toLocaleString('en-IE')}</strong><span><span data-office="approval-share">${pct(f.approved, f.decisions)}</span> of decisions</span></div>
        <div class="status-card"><span class="status-kicker">Refused</span><strong data-office="refused">${f.refused.toLocaleString('en-IE')}</strong><span><span data-office="refused-share">${pct(f.refused, f.decisions)}</span> of decisions</span></div>
      </div>`;
}

const refusalFor = (office) => refusalFigure({
  slug: office.slug,
  decisions: office.fallback.decisions,
  refused: office.fallback.refused,
  latest: office.fallback.latest,
});

/**
 * The office's own refusal rate in the first screen: decisions, refused, the
 * rate and the report month, built only from the stored list. A small list is
 * named as too small instead of being given a firm rate.
 */
function refusalBlock(office) {
  const r = refusalFor(office);
  const f = office.fallback;
  if (office.slug === 'new-delhi') {
    // The New Delhi first screen uses the same four figures as the India and
    // Nigeria landing pages (report date, decisions, approved, refused). The
    // refusal rate stays in the note so the not-an-approval-rate limit is
    // visible before the intro too.
    return `<section class="office-refusal" aria-label="Latest New Delhi file figures and refusal rate">
      <div class="status-grid">
        <div class="status-card"><span class="status-kicker">Report date</span><strong data-office="latest-date">${longDate(f.latest)}</strong><span>Latest official file</span></div>
        <div class="status-card"><span class="status-kicker">Decisions</span><strong data-office="decisions">${r.total.toLocaleString('en-IE')}</strong><span>In that file</span></div>
        <div class="status-card"><span class="status-kicker">Approved</span><strong data-office="approved">${f.approved.toLocaleString('en-IE')}</strong><span>Published rows</span></div>
        <div class="status-card"><span class="status-kicker">Refused</span><strong data-office="refused">${r.refused.toLocaleString('en-IE')}</strong><span>Published rows</span></div>
      </div>
      <p class="small-note"><strong>Not an approval rate.</strong> Refusal rate: <span data-office="refusal-rate">${r.rateText}</span> of published decisions in <span data-office="refusal-month">${esc(r.month)}</span>. A refusal rate is not the chance that a person is refused. It counts the published decisions in the list, not one application. <span data-office="refusal-sample">${esc(r.sample)}</span></p>
      <p class="small-note" data-office="refusal-scope">${esc(r.scope)}</p>
    </section>`;
  }
  return `<section class="office-refusal" aria-label="Refusal rate in the newest ${office.name} list">
      <div class="status-grid">
        <div class="status-card"><span class="status-kicker">Refusal rate</span><strong data-office="refusal-rate">${r.rateText}</strong><span>of published decisions</span></div>
        <div class="status-card"><span class="status-kicker">Decisions</span><strong data-office="decisions">${r.total.toLocaleString('en-IE')}</strong><span>in the latest list</span></div>
        <div class="status-card"><span class="status-kicker">Refused</span><strong data-office="refused">${r.refused.toLocaleString('en-IE')}</strong><span>published rows</span></div>
        <div class="status-card"><span class="status-kicker">Month</span><strong data-office="refusal-month">${esc(r.month)}</strong><span>report month</span></div>
      </div>
      <p class="small-note"><strong>Not an approval rate.</strong> A refusal rate is not the chance that a person is refused. It counts the published decisions in the list, not one application. <span data-office="refusal-sample">${esc(r.sample)}</span></p>
      <p class="small-note" data-office="refusal-scope">${esc(r.scope)}</p>
    </section>`;
}

function officeChecksum(slug) {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', `embassy-${slug}.json`), 'utf8'));
    return String(data.checksum || '');
  } catch {
    return '';
  }
}

function latestTable(office) {
  const f = office.fallback;
  const checksum = officeChecksum(office.slug);
  return `<div class="table-wrap" role="region" aria-label="Latest ${office.name} official file" tabindex="0">
        <table class="office-table">
          <caption>Latest ${office.name} file</caption>
          <thead><tr><th>Measure</th><th>Value</th></tr></thead>
          <tbody>
            <tr><th>Report date</th><td data-office="latest-date">${longDate(f.latest)}</td></tr>
            <tr><th>Decisions</th><td data-office="decisions">${f.decisions.toLocaleString('en-IE')}</td></tr>
            <tr><th>Approved</th><td><span data-office="approved">${f.approved.toLocaleString('en-IE')}</span> (<span data-office="approval-share">${pct(f.approved, f.decisions)}</span>)</td></tr>
            <tr><th>Refused</th><td><span data-office="refused">${f.refused.toLocaleString('en-IE')}</span> (<span data-office="refused-share">${pct(f.refused, f.decisions)}</span>)</td></tr>
            ${office.extraTableRow ? content(office.extraTableRow, f) : ''}
            <tr><th>Searchable history</th><td data-office="archive">${f.archive}</td></tr>
            <tr><th>Source file</th><td><a data-office="source-file" href="${office.sourceFile}" target="_blank" rel="noopener noreferrer"><span data-office="source-label">${office.sourceLabel}</span></a></td></tr>
            ${checksum ? `<tr><th>Row checksum</th><td><code>${esc(checksum)}</code></td></tr>` : ''}
          </tbody>
        </table>
      </div>`;
}

/**
 * The newest published list as a plain table, before anything else on the
 * page. A searcher who lands from Google sees one dated row: decisions,
 * approved and refused. It is a list, not a dashboard card, and every figure
 * comes from the office's own file.
 */
function latestListTable(office) {
  const f = office.fallback;
  const kind = office.snapshot ? 'snapshot' : 'file';
  // The section is a landmark named by its heading, and the scroll wrapper
  // inside it is a second one. Two landmarks with the same name break the axe
  // `landmark-unique` rule on every office page, so the table region says what
  // it holds instead of repeating the section name.
  return `<section class="latest-list" aria-labelledby="${office.slug}-latest-list-title">
      <h2 id="${office.slug}-latest-list-title">Newest ${office.name} visa decision list</h2>
      <div class="table-wrap" role="region" aria-label="Newest ${office.name} visa decision table" tabindex="0">
        <table class="office-table latest-list-table">
          <caption>${office.name} official ${kind}, published list</caption>
          <thead><tr><th scope="col">Date</th><th scope="col">Decisions</th><th scope="col">Approved</th><th scope="col">Refused</th></tr></thead>
          <tbody>
            <tr><td><time datetime="${f.latest}"><span data-office="latest-date">${longDate(f.latest)}</span></time></td><td data-office="decisions">${f.decisions.toLocaleString('en-IE')}</td><td data-office="approved">${f.approved.toLocaleString('en-IE')}</td><td data-office="refused">${f.refused.toLocaleString('en-IE')}</td></tr>
          </tbody>
        </table>
      </div>
      <p class="small-note">In the latest file, these are the published rows. Not an approval rate. <a href="#report-history">Earlier report dates</a>${office.slug === 'new-delhi' ? ' &middot; <a href="/data/visa_decisions.json">New Delhi decision data</a> &middot; <a href="/india-visa-decisions">India visa decisions</a>' : ''}</p>
    </section>`;
}

function reportHistory(office) {
  const f = office.fallback;
  return `<section id="report-history">
      <h2>Recent report history</h2>
      <p>${office.historyNote}</p>
      <div class="table-wrap" role="region" aria-label="Recent ${office.name} report history" tabindex="0">
        <table class="office-table">
          <caption>Recent reports in the tracker’s public archive, newest first. At most 8 rows are shown; consecutive unchanged snapshots are collapsed into one row.</caption>
          <thead><tr><th scope="col">Report date</th><th scope="col">Decisions</th><th scope="col">Approved</th><th scope="col">Refused</th><th scope="col">Approval rate</th><th scope="col">Official source</th></tr></thead>
          <tbody data-report-history="${office.slug}">
            <tr><td><time datetime="${f.latest}">${longDate(f.latest)}</time></td><td>${f.decisions.toLocaleString('en-IE')}</td><td>${f.approved.toLocaleString('en-IE')}</td><td>${f.refused.toLocaleString('en-IE')}</td><td>${pct(f.approved, f.decisions)}</td><td><a href="${esc(office.sourceFile)}" target="_blank" rel="noopener noreferrer">Official source</a></td></tr>
          </tbody>
        </table>
      </div>
      <div data-office-date-picker-block="${office.slug}">
        ${officeDatePickerHtml(ROOT, office.slug, office.name)}
      </div>
      <p class="small-note">Approval rate is approved decisions divided by the decisions in that report. The latest official file table above remains the authority for the current counts. <a href="/reports/${office.slug}">Open the full ${office.name} report archive</a> for every dated report with its checksum and official file.</p>
    </section>`;
}

function dublinStoredBreakdown() {
  const data = readJsonFile('data/embassy-dublin.json');
  const rows = Array.isArray(data.decisions) ? data.decisions : [];
  const byDate = new Map();
  let total = 0;
  let approvedTotal = 0;
  let refusedTotal = 0;
  for (const row of rows) {
    const date = String(row && row.date || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const cell = byDate.get(date) || { decisions: 0, approved: 0, refused: 0 };
    const decision = String(row.decision || '').toLowerCase();
    cell.decisions += 1;
    if (decision.includes('approv')) { cell.approved += 1; approvedTotal += 1; }
    else if (decision.includes('refus')) { cell.refused += 1; refusedTotal += 1; }
    byDate.set(date, cell);
    total += 1;
  }
  if (!total) return '';
  const body = [...byDate.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([date, cell]) => `<tr><td><time datetime="${date}">${longDate(date)}</time></td><td>${cell.decisions.toLocaleString('en-IE')}</td><td>${cell.approved.toLocaleString('en-IE')}</td><td>${cell.refused.toLocaleString('en-IE')}</td></tr>`)
    .join('\n            ');
  return `<div class="table-wrap" role="region" aria-label="Stored Dublin decisions by decision date" tabindex="0">
        <table class="office-table">
          <caption>Stored Dublin decisions by decision date: ${total.toLocaleString('en-IE')} rows (${approvedTotal.toLocaleString('en-IE')} approved, ${refusedTotal.toLocaleString('en-IE')} refused)</caption>
          <thead><tr><th scope="col">Decision date</th><th scope="col">Decisions</th><th scope="col">Approved</th><th scope="col">Refused</th></tr></thead>
          <tbody>
            ${body}
          </tbody>
        </table>
      </div>
      <p class="small-note">The official table lists the newest rows; these are the rows stored from earlier reads too. A missing number is not a refusal. <a href="/data/embassy-dublin.json">Open the stored data file</a>.</p>`;
}

function dublinQueueSection() {
  const queue = readJsonFile('data/dublin_queues.json');
  const categories = Array.isArray(queue.categories) ? queue.categories : [];
  if (!categories.length) return '';
  const asOf = /^\d{4}-\d{2}-\d{2}$/.test(String(queue.as_of || '')) ? String(queue.as_of) : '';
  const sourceUrl = String(queue.source_url || 'https://www.irishimmigration.ie/visa-decisions/');
  const rows = categories.map((entry) => {
    const applications = String(entry.applications_received || '');
    const appeals = String(entry.appeals_received || '');
    const dateCell = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value)
      ? `<time datetime="${value}">${longDate(value)}</time>`
      : 'Not stated';
    return `<tr><th scope="row">${esc(entry.category || '')}</th><td>${dateCell(applications)}</td><td>${dateCell(appeals)}</td></tr>`;
  }).join('\n            ');
  return `<section id="dublin-queue">
      <h2>Dublin visa queue by category</h2>
      <p>The Dublin Visa Office publishes the application date it has reached for each visa category. The table stores the queue from the office page recorded${asOf ? ` on <time datetime="${asOf}">${longDate(asOf)}</time>` : ''}. It is not a decision list and it does not give a decision date for an individual application.</p>
      <div class="table-wrap" role="region" aria-label="Dublin visa queue by category" tabindex="0">
        <table class="office-table">
          <caption>Published Dublin queue dates by category${asOf ? `, as of ${longDate(asOf)}` : ''}</caption>
          <thead><tr><th scope="col">Visa category</th><th scope="col">Applications received up to</th><th scope="col">Appeals received up to</th></tr></thead>
          <tbody>
            ${rows}
          </tbody>
        </table>
      </div>
      <p class="small-note">Source: <a href="${esc(sourceUrl)}" target="_blank" rel="noopener noreferrer">Immigration Service Delivery - visa decisions</a>. The dates are the office's own published queue dates, not tracker estimates. <a href="/visa-processing-times">All processing times</a>.</p>
    </section>`;
}

function storedDecisionsSection(office) {
  const label = `Stored ${office.name} decisions, newest first`;
  return `<section id="${office.slug}-decisions" data-office-decisions="${office.slug}" data-office-decisions-src="${office.dataUrl}" data-office-decisions-preview-src="/data/office-recent-decisions.json" data-office-decisions-preview-size="100">
      <h2>All ${office.name} decisions in the stored list</h2>
      <p>The official Dublin table publishes only its newest rows. The tracker also keeps the rows it read from earlier files, and this list shows every one of them. <strong data-office-decisions-summary>The list loads from the public ${office.name} data file.</strong></p>
      <p class="small-note">Newest first. A number that is missing is <strong>not a refusal</strong>.</p>
      ${dublinStoredBreakdown()}
      <div class="office-decisions-controls">
        <button type="button" class="btn" data-office-decisions-start>Load the list</button>
        <label class="office-decisions-size">Rows per page
          <select data-office-decisions-size>
            <option value="50">50</option>
            <option value="100" selected>100</option>
            <option value="250">250</option>
            <option value="500">500</option>
          </select>
        </label>
        <span class="note2" data-office-decisions-count aria-live="polite"></span>
        <a class="small-note" href="${office.dataUrl}">Open the full data file</a>
      </div>
      <noscript><p class="small-note">JavaScript is off, so the paged list cannot open. Read <a href="${office.dataUrl}">the ${office.name} data file</a> instead.</p></noscript>
      <div class="table-wrap" role="region" aria-label="${label}" tabindex="0" hidden data-office-decisions-table>
        <table class="office-table">
          <caption>Every stored ${office.name} decision, newest first.</caption>
          <thead><tr><th scope="col">Decision date</th><th scope="col">Application number</th><th scope="col">Decision</th></tr></thead>
          <tbody data-office-decisions-rows></tbody>
        </table>
      </div>
      <div class="office-decisions-more" data-office-decisions-more></div>
    </section>`;
}

/** The checked-in copy of the analysis block. The deploy replaces it with
 *  figures computed from the whole report archive (tools/build/office-analysis.mjs),
 *  so this fallback states the file kind and the limits without inventing a
 *  series the source tree does not hold. */
function analysisPlaceholder(office) {
  const f = office.fallback;
  const kind = office.slug === 'new-delhi'
    ? 'Cumulative list, republished each morning'
    : office.snapshot
      ? 'Snapshot of one published list'
      : 'Separate weekly reporting periods';
  const kindNote = office.slug === 'new-delhi'
    ? 'The file is cumulative: the latest total is the current published count, not a daily figure. Growth between two files is publication output, not demand.'
    : office.snapshot
      ? `The tracker holds a single published list for ${office.name}, so this page does not claim a trend across time. A recent decision may not appear until the office publishes a newer file.`
      : 'Each archived report covers its own period, and its date is the end of that period, not the date of an individual decision inside it.';
  return `<div class="table-wrap" role="region" aria-label="${esc(office.name)} file measures" tabindex="0">
        <table class="office-table">
          <caption>Latest published file and how it accumulates</caption>
          <thead><tr><th scope="col">Measure</th><th scope="col">Value</th></tr></thead>
          <tbody>
            <tr><th scope="row">File kind</th><td>${kind}</td></tr>
            <tr><th scope="row">Latest file date</th><td>${longDate(f.latest)}</td></tr>
            <tr><th scope="row">Decisions</th><td>${f.decisions.toLocaleString('en-IE')}</td></tr>
            <tr><th scope="row">Approval share</th><td>${pct(f.approved, f.decisions)}</td></tr>
            <tr><th scope="row">Searchable history</th><td>${esc(f.archive)}</td></tr>
          </tbody>
        </table>
      </div>
      <p>${kindNote}</p>
      <h3>What this file cannot tell you</h3>
      <ul>
        <li>It cannot tell you that your application was decided on a particular day, or why a decision was made. The file carries an outcome, not a reason.</li>
        <li>It does not publish an application-date queue, nationality, visa category or applicant demographics.</li>
        <li>A number that is absent is not a refusal. It may be unpublished, in another office’s file, or written differently on your receipt.</li>
      </ul>
      <p class="small-note">Approval share is approved published rows divided by published rows: it describes the file, not the chance that a particular application will be approved. <a href="/about#method">Method and sources</a> · <a href="/corrections">Correction ledger</a> · <a href="/data-study">Data study</a></p>`;
}

function faqSection(office) {
  const faq = faqItems(office);
  const country = countryFaqItems(office);
  const renderFaq = (items) => items
    .map(([question, answer]) => `<h3>${question}</h3>\n        <p>${answer}</p>`)
    .join('\n        ');
  return `<section>
      <h2>Frequently asked questions</h2>
      <div class="faq">
        ${renderFaq(faq)}
      </div>
    </section>
    ${country.length ? `<section id="country-faq">
      <h2>Country-specific questions</h2>
      <p class="small-note">These questions follow the countries covered by the ${office.name} office. Your receipt or acknowledgement shows which office has your file.</p>
      <div class="faq">
        ${renderFaq(country)}
      </div>
    </section>` : ''}`;
}

function related(office) {
  // One office-qualified anchor per destination. "Beijing decisions" alone is
  // ambiguous once the anchor is read outside this page; "Irish visa decisions
  // in Beijing" carries both the head term and the office.
  const anchorFor = (item) => item.slug === 'new-delhi'
    ? 'New Delhi Irish visa decisions'
    : `Irish visa decisions in ${item.name}`;
  const links = OFFICES.filter((item) => item.slug !== office.slug)
    .map((item) => `<a href="${item.route}">${anchorFor(item)}</a>`)
    .join(' · ');
  // The footer already carries the site-wide links, so this stays a compact
  // office cross-link rather than a second copy of the whole navigation.
  const guides = [
    ['/refusal-reasons', 'Irish visa refusal reasons'],
    ['/wait-times', 'Reported visa wait times'],
    ['/seasonal', 'Seasonal visa patterns'],
    ['/decisions', 'Decisions by date'],
    ['/visa-decisions-archive', 'Monthly and weekly archive'],
    ['/irish-visa-decision-dates-2026', 'Decision dates in 2026'],
  ].map(([href, label]) => `<a href="${href}">${label}</a>`).join(' · ');
  return `<nav class="page-nav office-crosslinks" aria-label="Other visa offices and latest decisions"><strong>Other offices:</strong> ${links} · <a href="/irish-visa-decisions-today">Newest file from every office</a></nav>\n    <nav class="page-nav office-guides" aria-label="Related guides"><strong>Related:</strong> ${guides}</nav>`;
}

function officeSearch(office) {
  const id = `office-search-${office.slug}`;
  // Two search landmarks share this page (this form and the phone dock below),
  // so each needs its own name or axe reports `landmark-unique` at phone and
  // tablet widths.
  return `<form class="office-search" action="/" method="get" role="search" aria-label="Search ${office.name} decisions by application number">
      <input type="hidden" name="tracker" value="visa">
      <input type="hidden" name="tab" value="search">
      <input type="hidden" name="office" value="${office.slug}">
      <label for="${id}">Search by application number</label>
      <div class="office-search-row">
        <input id="${id}" name="q" type="text" inputmode="numeric" autocomplete="off" maxlength="200" placeholder="e.g. 12345678" aria-describedby="${id}-note" required>
        <button class="btn primary" type="submit">Check ${office.name}</button>
      </div>
      <p class="small-note" id="${id}-note">The 8-digit number on your receipt or decision email. An IRL prefix, spaces and dashes are optional. <a href="/visa?tab=search">Search all six offices</a>.</p>
    </form>`;
}

function officeDock(office) {
  const id = `dock-search-${office.slug}`;
  const chips = OFFICES.map((item) => `<a href="${item.route}"${item.slug === office.slug ? ' aria-current="page"' : ''}>${item.name}</a>`).join('\n        ');
  // Phone-only dock: one sticky search line and one chip rail. The cover keeps
  // the full form for wide screens, where the page never scrolls a long list
  // past a lost search box. Both forms submit the same tracker query.
  return `<div class="office-dock no-print">
      <form class="office-dock-form" action="/" method="get" role="search" aria-label="Quick search of ${office.name} decisions">
        <input type="hidden" name="tracker" value="visa">
        <input type="hidden" name="tab" value="search">
        <input type="hidden" name="office" value="${office.slug}">
        <input id="${id}" name="q" type="search" inputmode="numeric" enterkeyhint="search" autocomplete="off" maxlength="200" placeholder="Application number" aria-label="Search by application number" required>
        <button class="btn primary" type="submit">Search</button>
      </form>
      <nav class="office-chips" aria-label="Visa offices">
        ${chips}
      </nav>
    </div>`;
}

function answerBlock(office) {
  const f = office.fallback;
  const kind = office.snapshot ? 'snapshot' : 'report';
  return `<section class="page-answer" aria-labelledby="${office.slug}-answers-title">
      <h2 id="${office.slug}-answers-title">What this page answers</h2>
      <ul class="answer-list">
        <li><strong>Latest file:</strong> the newest official ${kind} is dated ${longDate(f.latest)} and contains ${f.decisions.toLocaleString('en-IE')} decisions.</li>
        <li><strong>What changed:</strong> how this file compares with the previous ${kind} and what moved in the counts. <a href="#what-changed">Read the comparison</a>.</li>
        <li><strong>What it cannot tell you:</strong> the file records outcomes, not reasons, passport return or a live application status. A missing number is not a refusal.</li>
      </ul>
    </section>`;
}

function officeSummary(office) {
  const f = office.fallback;
  const kind = officeFileKind(office.slug, office.snapshot);
  return `<section class="page-answer office-summary" aria-labelledby="${office.slug}-summary-title">
      <h2 id="${office.slug}-summary-title">${office.name} visa decisions at a glance</h2>
      <ul class="answer-list">
        <li><strong>Latest official ${kind}:</strong> ${longDate(f.latest)} with ${count(f.decisions)} decisions (${count(f.approved)} approved, ${count(f.refused)} refused).</li>
        <li><strong>Last successful check:</strong> ${longDate(f.checked)}.</li>
        <li><strong>Who it covers:</strong> ${esc(office.subhead.replace(/^Ireland visa decisions for /, ''))}.</li>
      </ul>
    </section>`;
}

function officeLinks(office) {
  const links = OFFICES.filter((item) => item.slug !== office.slug)
    .map((item) => `<a href="${item.route}">${item.name} visa decisions</a>`)
    .join(' · ');
  const own = office.slug === 'new-delhi'
    ? `<strong>New Delhi data:</strong> <a href="#new-delhi-latest-list-title">Newest New Delhi visa decision list</a> · <a href="/visa?tab=search&amp;office=new-delhi">Search New Delhi decisions</a> · <a href="/india-visa-decisions">India visa decisions</a> · <a href="/data/visa_decisions.json">New Delhi decision data</a><br>`
    : '';
  return `<nav class="page-nav office-links" aria-label="Visa office pages">${own}<strong>Visa office pages:</strong> ${links}</nav>`;
}

function render(office) {
  const f = office.fallback;
  const pageTitle = officeTitle(office.slug, f.latest, f.decisions, f.refused);
  const seoDescription = officeDescription(office.slug, f.latest, f.decisions, f.approved, f.refused, f.checked);
  const searcherSection = ['/dublin-visa-decisions', '/ankara-visa-decisions'].includes(office.route)
    ? searcherWordingBlock({
      route: office.route,
      rows: loadSearcherQueries().rows,
      count: f.decisions,
      reportDate: f.latest,
      checkedDate: f.checked,
    })
    : '';
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${esc(pageTitle)}</title>
  <meta name="description" content="${esc(seoDescription)}">
  <link rel="canonical" href="${SITE}${office.route}">
  <link rel="alternate" type="text/markdown" href="${office.route}.md">
  <link rel="manifest" href="/manifest.json">
  <link rel="describedby" href="/llms.txt" type="text/plain">
  <meta name="theme-color" content="#ffffff">
  <meta property="og:type" content="article">
  <meta property="og:title" content="${esc(pageTitle)}">
  <meta property="og:description" content="${esc(seoDescription)}">
  <meta property="og:url" content="${SITE}${office.route}">
  <meta property="og:image" content="${SITE}/assets/social/office-${office.slug}.png">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="${esc(office.name)} latest official Irish visa file">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${esc(pageTitle)}">
  <meta name="twitter:description" content="${esc(seoDescription)}">
  <meta name="twitter:image" content="${SITE}/assets/social/office-${office.slug}.png">
  <meta name="twitter:image:alt" content="${esc(office.name)} latest official Irish visa file">
  <link rel="icon" href="/icon.svg" type="image/svg+xml">
  <link rel="apple-touch-icon" href="/apple-touch-icon.png">
  <link rel="stylesheet" href="/pages.css">
  <link rel="stylesheet" href="/site-chrome.css">
  <link rel="stylesheet" href="/styles/blueprint.css">
  <script type="application/ld+json">
${schemaFor(office)}
  </script>
</head>
<body>
  <!-- site-chrome:start -->
  <!-- site-chrome:end -->
  <main id="main-content" tabindex="-1" class="page">
    ${breadcrumbNav([
      { name: 'Home', href: '/' },
      { name: 'Visa offices', href: '/decisions-by-office' },
      { name: `${office.name} visa decisions` },
    ])}
    <h1>${office.h1}</h1>
    <p class="page-subhead"><span data-office="refusal-line">${esc(refusalFor(office).line)}</span> ${office.subhead}.</p>
    <p class="page-meta">Independent and unofficial &bull; Not immigration advice &bull; By <a href="/about">Parth Soni</a> &bull; Last reviewed: <time datetime="${reviewedDate(office.route)}">${longDate(reviewedDate(office.route))}</time></p>
    <p class="office-top-freshness" data-office-top-freshness="${office.slug}" data-top-date="${office.fallback.latest}">${esc(office.fallback.topFreshness)}</p>

    ${refusalBlock(office)}

    ${latestListTable(office)}

    ${officeSearch(office)}
    <p class="office-freshness" data-freshness="${office.slug}">${office.name} — latest official ${office.snapshot ? 'snapshot' : 'report'}: ${longDate(f.latest)} &middot; ${f.decisions.toLocaleString('en-IE')} decisions &middot; checked ${longDate(f.checked)} &middot; ${office.snapshot ? 'Snapshot' : 'Official'}${f.observation ? ` <span class="office-freshness-observation">${esc(f.observation)}</span>` : ''}</p>
    <div data-office-waiting="${office.slug}">${f.waiting || ''}</div>

    <p class="page-lede">${office.lede}</p>

    ${officeDock(office)}

    <!-- first-paint:end -->

    ${answerBlock(office)}
    ${officeSummary(office)}
    ${officeLinks(office)}
${searcherSection ? `${searcherSection}\n` : ''}
    <p class="office-when"><a class="btn primary" href="/when-will-i-hear-${office.slug}">When will I hear from ${office.name}?</a> <span class="small-note">Official time, recorded history, four-week output and a date calculator.</span></p>

    <p class="small-note"><a href="/visa-list-dates.ics">Next list dates calendar (.ics)</a> — one all-day event per office with a known schedule; Beijing has no fixed date, so it has no event.</p>

    <p class="small-note">${content(office.historyHtml, f)}</p>

    <section id="what-changed">
      <h2>What changed in this file</h2>
      <p data-office-change="${office.slug}">The latest file is dated ${longDate(f.latest)} with ${f.decisions.toLocaleString('en-IE')} decisions. This build compares it with the previous report and states the movement in decisions, the approval share and the next expected publication date.</p>
    </section>

    <section id="forecast">
      <h2>Next expected publication and forecast</h2>
      <div data-office-forecast="${office.slug}">
        <p class="small-note">The written forecast uses this office's stored publication history. <a href="/forecast-scoreboard">See the public forecast scoreboard and past-list accuracy</a>.</p>
      </div>
    </section>

    <p class="office-actions">
      <a class="btn" href="${office.sourceUrl}" target="_blank" rel="noopener noreferrer">Official ${office.name} page</a>
      <a class="btn" href="/monthly-report?utm_source=office_page&amp;utm_medium=referral&amp;utm_campaign=monthly_report">Monthly report</a>
      <button type="button" class="btn" data-office-alerts="${office.slug}" aria-label="Get ${esc(office.name)} publication updates on Telegram" hidden>Get ${office.name} publication updates</button>
      <button type="button" class="btn secondary" data-public-channel hidden>Follow the public Telegram channel</button>
    </p>

    <section>
      <h2>What ${office.name} publishes</h2>
      ${content(office.whatHtml, f)}
    </section>
${office.slug === 'dublin' ? `\n    ${dublinQueueSection()}\n` : ''}
    <section>
      <h2>Latest official file details</h2>
      ${latestTable(office)}
      <p class="small-note">Source: <a href="${office.sourceUrl}" target="_blank" rel="noopener noreferrer">${office.sourceName}</a>. The table links the latest ingested source file.</p>
      <p class="small-note">The tracker checked the source on <span data-office="checked-date">${longDate(f.checked)}</span>. The approval share describes the published rows, not the chance that a particular application will be approved.</p>
    </section>

    <section id="office-analysis">
      <h2>What the ${office.name} file shows over time</h2>
      <p>Published rows, read as a series: how often this office publishes, how large its files are, what share of the published decisions are approvals, and where the file stops being able to answer a question.</p>
      <div data-office-analysis="${office.slug}">
        ${analysisPlaceholder(office)}
      </div>
    </section>

    ${reportHistory(office)}
${office.decisionsList ? '    ' + storedDecisionsSection(office) + '\n' : ''}
    <section>
      <h2>Which applications are handled by ${office.name}</h2>
      ${office.scopeHtml}
    </section>

    <section>
      <h2>${office.scheduleTitle}</h2>
      ${content(office.scheduleHtml, f)}
    </section>

    <section>
      <h2>Why your number may be missing</h2>
      <ul>
        <li><strong>The decision has not been made or published yet.</strong> The office publishes on its own schedule; a recent decision may not appear in the latest file.</li>
        <li><strong>Your file may be with another office.</strong> A VFS centre is not necessarily the visa office that decided the case.</li>
        <li><strong>The number may be in a different format.</strong> Use the 8-digit application number; an IRL prefix, spaces and dashes are optional.</li>
        <li><strong>You may be using a different reference.</strong> A VFS reference, passport number, payment reference or courier tracking number will not match a published decision.</li>
        <li><strong>The latest file may not have loaded.</strong> Check <a href="/status">Data status</a> for the last successful check. Do not read a missing file as a refusal.</li>
        ${office.missingExtra}
      </ul>
      <p class="small-note">A missing number is <strong>not a refusal</strong>. It means the tracker could not find it in the reports it checked.</p>
      <p class="small-note">New to the list? <a href="/how-to-read-irish-visa-decision-list">How to read a decision list</a> &middot; <a href="/new-delhi-or-dublin">New Delhi or Dublin?</a> &middot; <a href="/vfs-reference-vs-application-number">VFS reference vs application number</a>.</p>
    </section>

    <section>
      <h2>What Approved and Refused mean</h2>
      <p><strong>Approved</strong> means the published report records an approval. It is not the visa itself, and it does not tell you when your passport will be returned.</p>
      <p><strong>Refused</strong> means the published report records a refusal. The report does not give the reason. Read your decision letter for the reason and any review or appeal deadline.</p>
      <p>Always confirm the outcome on the official source and in your own decision letter. The tracker cannot change or appeal a decision.</p>
    </section>

    <section>
      <h2>How to search and get alerts</h2>
      <ol>
        <li>Open <a href="/visa?tab=search&amp;office=${office.slug}">Search</a> with ${office.name} already selected.</li>
        <li>Enter the 8-digit application number.</li>
        <li>Confirm the result against the official ${office.name} file.</li>
      </ol>
      <p><strong>Free Telegram alert:</strong> add the number in the <a href="/visa?tab=alerts">Alerts tab</a> and open the Telegram bot link. The bot sends one message when the number appears in a later published report. No account and no fee.</p>
    </section>

    <section>
      <h2>Data notes and corrections</h2>
      <p>Source: <a href="${office.sourceUrl}" target="_blank" rel="noopener noreferrer">${office.sourceName}</a>. Public data: <a href="${office.dataUrl}">${office.dataUrl}</a>.</p>
      ${content(office.dataNoteHtml, f)}
      <p class="small-note">This is an independent, unofficial tracker. It is not affiliated with the Embassy of Ireland, ISD or any Irish government body, and it is not immigration advice. If a row is wrong or missing, report it with the office, report date and source URL through the <a href="/corrections">correction ledger</a>.</p>
    </section>

    <section id="who-runs-this-page">
      <h2>Who runs this page and how it is checked</h2>
      <p>The Irish Visa Decision Tracker is built and maintained by <strong>Parth Soni</strong>. It is an independent, unofficial project: not affiliated with the Embassy of Ireland, the Immigration Service Delivery or any Irish government body, and not immigration advice.</p>
      <ul>
        <li><strong>Method and sources</strong> — how each office file is read, what a report date means and where every count comes from: <a href="/about#method">method and sources</a> and the <a href="/methodology">methodology and revision log</a>.</li>
        <li><strong>Corrections</strong> — a wrong or missing row is logged with its office, report date and source URL in the <a href="/corrections">public correction ledger</a>. Report one through <a href="/contact#feedback">contact and corrections</a>.</li>
        <li><strong>Freshness</strong> — the data date on this page is the last successful read of the office’s own file, not the build date. <a href="/status">Data status</a> shows every office.</li>
        <li><strong>Source code</strong> — the generator and the data pipeline are public at <a href="${REPOSITORY_URL}" rel="noopener">GitHub</a>.</li>
      </ul>
    </section>

    <p class="small-note"><strong>Cite this page:</strong> Irish Visa Decision Tracker, “${office.name} visa decisions,” ${SITE}${office.route}. Updated ${longDate(f.latest)}. <a href="/about#press">Citation and reuse</a> · <a href="/data-study">Data study</a>.</p>

    ${faqSection(office)}

    ${related(office)}
  </main>
  <!-- site-footer:start -->
  <!-- site-footer:end -->
  <script src="/scripts/public-channel.js" defer></script>
  <script src="/site-chrome.js" defer></script>
  <script src="/scripts/time-mode.js" defer></script>
  <script src="/scripts/office-deferred.js" defer></script>
  <script src="/scripts/office-date-picker.js" defer></script>
${office.decisionsList ? '  <script src="/scripts/office-decisions.js" defer></script>\n' : ''}</body>
</html>
`.replace(/[ \t]+$/gm, '');
}

function preserveChrome(html, existing) {
  if (!existing) return html;
  for (const [start, end] of [
    ['<!-- site-chrome:start -->', '<!-- site-chrome:end -->'],
    ['<!-- site-footer:start -->', '<!-- site-footer:end -->'],
  ]) {
    const from = existing.indexOf(start);
    const to = existing.indexOf(end, from);
    if (from === -1 || to === -1) continue;
    const block = existing.slice(from, to + end.length);
    const outFrom = html.indexOf(start);
    const outTo = html.indexOf(end, outFrom);
    if (outFrom === -1 || outTo === -1) continue;
    html = html.slice(0, outFrom) + block + html.slice(outTo + end.length);
  }
  return html;
}

function main() {
  const mode = process.argv.includes('--write') ? 'write' : 'check';
  let changed = 0;
  const failures = [];
  for (const office of OFFICES) {
    const file = path.resolve(ROOT, office.file);
    const existing = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    const next = scopeTableHeaders(preserveChrome(render(office), existing));
    if (next !== existing) {
      changed += 1;
      if (mode === 'write') writeFileIfChanged(file, next);
      else failures.push(`${office.file}: office page is stale (run node tools/build/office-pages.mjs --write)`);
    }
  }
  if (mode === 'write') console.log(`Office pages written: ${changed} of ${OFFICES.length}.`);
  else if (!failures.length) console.log(`Office pages are in sync: ${OFFICES.length}.`);
  if (failures.length) {
    console.error(failures.join('\n'));
    process.exitCode = 1;
  }
}

main();
