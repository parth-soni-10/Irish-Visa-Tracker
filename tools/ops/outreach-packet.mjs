#!/usr/bin/env node
/**
 * Build one monthly outreach packet from the same figures as the public
 * monthly report.
 *
 * The packet is a draft, not a send log. It keeps the six verified targets,
 * their distinct findings and the current monthly story in one place so a
 * later send cannot quote an old number by accident.
 *
 *   node tools/ops/outreach-packet.mjs                 # print the packet
 *   node tools/ops/outreach-packet.mjs --write         # write docs/outreach/YYYY-MM.md
 *   node tools/ops/outreach-packet.mjs --month=2026-10 # build a completed month
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildMonthlyReport } from '../../functions/_lib/data/report-data.js';
import { loadMonthlyData } from '../build/monthly-pages.mjs';
import { SITE_ORIGIN } from '../build/site-config.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SITE = SITE_ORIGIN;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];
const TARGET_FILE = path.join(ROOT, 'data', 'outreach-targets.json');
const CONTACT = 'soni.soni.parth@gmail.com';

const monthLabel = (month) => {
  const [year, value] = String(month || '').split('-');
  return `${MONTHS[Number(value) - 1] || value} ${year}`;
};
const num = (value) => (Number(value) || 0).toLocaleString('en-IE');
const pct = (value) => `${Number(value || 0).toFixed(1)}%`;

function loadTargets(file = TARGET_FILE) {
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  const targets = Array.isArray(parsed.targets) ? parsed.targets : [];
  if (!targets.length) throw new Error('No outreach targets are recorded.');
  const names = new Set();
  const urls = new Set();
  const findings = new Set();
  for (const target of targets) {
    if (!target || !target.name || !target.url || !target.finding || !target.ask) {
      throw new Error('Every outreach target needs a name, URL, finding and ask.');
    }
    if (names.has(target.name)) throw new Error(`Duplicate outreach target: ${target.name}`);
    if (urls.has(target.url)) throw new Error(`Duplicate outreach URL: ${target.url}`);
    if (findings.has(target.finding)) throw new Error(`Reused finding for ${target.name}; each target needs its own.`);
    if (!/^https:\/\//i.test(target.url)) throw new Error(`Target URL must be https: ${target.url}`);
    names.add(target.name);
    urls.add(target.url);
    findings.add(target.finding);
  }
  return { ...parsed, targets };
}

function monthCopy(report) {
  const partial = Boolean(report.partial_month);
  const label = `${monthLabel(report.month)}${partial ? ' to date' : ''}`;
  const previous = monthLabel(report.previous_month);
  const total = Number(report.totals && report.totals.total) || 0;
  const approved = Number(report.totals && report.totals.approved) || 0;
  const refused = Number(report.totals && report.totals.refused) || 0;
  const rate = Number(report.totals && report.totals.approval_rate) || 0;
  const delta = Number(report.change && report.change.total) || 0;
  const noun = Math.abs(delta) === 1 ? 'dated decision' : 'dated decisions';
  const changeCopy = delta === 0
    ? `unchanged from ${previous}`
    : `${num(Math.abs(delta))} ${delta > 0 ? 'more' : 'fewer'} ${noun} than ${partial ? 'all of ' : ''}${previous}${partial ? ', with the month incomplete' : ''}`;
  const offices = Array.isArray(report.offices) ? report.offices : [];
  const busiest = offices.slice().sort((a, b) => (Number(b.total) || 0) - (Number(a.total) || 0))[0];
  const summary = `In ${label}, the official Irish visa decision files recorded ${num(total)} dated decisions: ${num(approved)} approved (${pct(rate)}) and ${num(refused)} refused. That is ${changeCopy}.`
    + (busiest && Number(busiest.total) > 0 ? ` ${busiest.name} accounted for the largest published share, with ${num(busiest.total)} dated decisions.` : '')
    + ' The figures count decisions published in official files, not applications received, and they do not describe any individual application.';
  return {
    label,
    previous,
    total,
    approved,
    refused,
    rate,
    delta,
    changeCopy,
    summary,
    headline: `${label}: ${num(total)} dated decisions, ${pct(rate)} approved. Published volume is ${changeCopy}.`,
    subject: `Data: ${label} Irish visa decisions — ${num(total)} decisions, ${pct(rate)} approved`,
  };
}

function targetSection(target, index) {
  const status = target.status === 'draft' ? 'draft — not sent' : target.status;
  return `### ${index + 1}. ${target.name}${target.kind ? ` (${target.kind})` : ''}

- **Page:** ${target.url}
- **Why it fits:** ${target.fit}
- **Status:** ${status}
- **Subject:** ${target.name}: a published-decision source for your Irish visa coverage

Hi,

I maintain the Irish Visa Decision Tracker, an independent record of the decision files published by the six Irish visa offices. ${target.finding}

${target.ask}

The method note is at ${SITE}/methodology and the correction ledger is at ${SITE}/corrections. I can send a chart or a CSV cut if useful. No reply is needed if it does not fit.

Parth Soni
Irish Visa Decision Tracker
${SITE}/about
${CONTACT}`;
}

export async function buildOutreachPacket({ root = ROOT, month, preparedOn } = {}) {
  const assetsRoot = path.resolve(root);
  const data = await loadMonthlyData(assetsRoot);
  const rows = (data.rows || []).filter((row) => row && row.dated !== false && /^\d{4}-\d{2}/.test(String(row.date || '')));
  const months = [...new Set(rows.map((row) => row.date.slice(0, 7)))].sort().reverse();
  const selectedMonth = month || months[0];
  if (!selectedMonth || !months.includes(selectedMonth)) {
    throw new Error(`No dated decisions are available for ${selectedMonth || 'the latest month'}.`);
  }
  const report = buildMonthlyReport(data.rows, selectedMonth, data.officeList);
  const copy = monthCopy(report);
  const targetData = loadTargets(path.join(assetsRoot, 'data', 'outreach-targets.json'));
  const latestMonth = months[0];
  const permalink = selectedMonth === latestMonth ? `${SITE}/monthly-report` : `${SITE}/monthly-report/${selectedMonth}`;
  const dataThrough = String(report.latest_date || report.report_date || '').slice(0, 10);
  const prepared = String(preparedOn || dataThrough || '').slice(0, 10);
  const studentSubject = 'Free monthly Irish visa-decision dataset for a student data project';
  const studySubject = 'Irish visa approval rates by office — 2026 data study';
  const studyPitch = `### Data-study pitch

- **Subject:** ${studySubject}

Hi,

I maintain the Irish Visa Decision Tracker. The page I would point your readers to is the 2026 data study at ${SITE}/data-study: it compares the latest published decision file from each of the six Irish visa offices and explains why New Delhi's cumulative file, the weekly embassy reports and Dublin's snapshot are not directly comparable.

It is published-decision data, not an approval prediction, and the method and limits are on the page. If it fits a piece you are already writing, the study and its CSV tables are free to cite with attribution.

Parth Soni
Irish Visa Decision Tracker
${SITE}/about
${CONTACT}`;
  const studentOffer = `### Offer to a student newsroom or data-journalism class

- **Subject:** ${studentSubject}

Hi,

I maintain the Irish Visa Decision Tracker, an independent record of the published decision files from six Irish visa offices. I am offering one monthly dataset for a student data project: a one-finding headline, a publication-ready paragraph, the method note, the CSV and JSON files behind it, and a named contact for questions.

This month: ${copy.summary}

The package is at ${permalink}; the reusable files are ${SITE}/data/study/office-summary.csv and ${SITE}/data/study/monthly-volume.csv, and the citation kit is at ${SITE}/press.

I can provide a chart or a cut of the data and answer method questions. I ask for a source citation, not copy approval. Corrections go through ${SITE}/corrections.

Parth Soni
Irish Visa Decision Tracker
${SITE}/about
${CONTACT}`;
  const targetRows = targetData.targets
    .map((target) => `| ${target.name} | ${target.status} | [page](${target.url}) |`)
    .join('\n');
  const sections = targetData.targets.map(targetSection).join('\n\n---\n\n');
  const markdown = `# Outreach packet — ${copy.label}

_Prepared from data through ${dataThrough || 'the latest official file'}. Target list checked ${targetData.checkedOn || 'on the recorded date'}._

> **Draft only. Nothing here has been sent.** Recheck each page before sending, one email per recipient, and update \`data/outreach-targets.json\` with the date and result. Do not paste the same paragraph across targets.

## What this month says

**${copy.headline}**

${copy.summary}

**Method.** Counts come from dated official reports: Abu Dhabi, Abuja and Ankara publish reporting periods; New Delhi's cumulative file is tracked by observation date and excluded from dated totals; Beijing and Dublin publish snapshots shown separately. A correction by an office can change a month after publication. Full method: ${SITE}/methodology. Corrections: ${SITE}/corrections.

**Package links:** [monthly report](${permalink}) · [monthly JSON](${SITE}/api/reports/monthly?month=${selectedMonth}) · [office CSV](${SITE}/data/study/office-summary.csv) · [monthly CSV](${SITE}/data/study/monthly-volume.csv) · [embed badge](${SITE}/embed) · [press kit](${SITE}/press)

## Public student offer

The press page now carries the same offer at ${SITE}/press#student-newsrooms, with the named contact and the request for a source citation rather than copy approval. Use the version below for a class or student newsroom that already covers Irish study visas; do not send it as a bulk mailing.

${studentOffer}

## Link magnet: approval rates by office

${SITE}/data-study is the strongest link asset: six office approval shares, publication volume, New Delhi file growth, a method note and downloadable CSV tables. Lead with it when the target already covers approval rates, refusals or office comparisons. Do not send it to a page that only needs a processing-time link.

${studyPitch}

### Where to pitch it

| Channel | Approach |
| --- | --- |
| r/IrelandVisas | Read the current rules first. Answer a relevant thread with the study only when it adds the missing office-level source; do not post a standalone link. |
| Indian student and visa communities | Use a community you already participate in. Ask the moderators before posting; one finding, one link, no cross-posting. |
| Telegram groups | Ask the group admin first. One message in a relevant group, not a broadcast to every group. |
| Irish university international offices | Email the international office that already publishes visa guidance. Offer the study as a citable source, not a reciprocal link. |
| Immigration consultants and agencies | Email only where the page already publishes processing-time or refusal guidance. Offer a chart or CSV cut. |

These are channel rules, not sent messages. Five relevant links are the target; a link from a page that does not cover Irish visas is not worth the send.

## Prepared pitches

| Target | Status | Page |
| --- | --- | --- |
${targetRows}

${sections}

## Send log

| Target | Sent on | Result | Follow-up |
| --- | --- | --- | --- |
${targetData.targets.map((target) => `| ${target.name} | — | ${target.status} | Recheck the page before sending; do not follow up before 7 days. |`).join('\n')}

## Rules

- One email per recipient, and only where the page already covers Irish visas or immigration data.
- Never describe the tracker as official, and never offer a prediction for an individual application.
- Offer the badge, a chart or a CSV cut; do not ask for a link.
- If a page already links the site, do not ask again.
- After a send, record the date and result in \`data/outreach-targets.json\`; after a reply, verify any resulting link with \`npm run audit:links\`.
`;
  return {
    month: selectedMonth,
    label: copy.label,
    dataThrough,
    preparedOn: prepared,
    total: copy.total,
    headline: copy.headline,
    summary: copy.summary,
    subject: copy.subject,
    studentSubject,
    targets: targetData.targets,
    markdown,
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  const monthArg = args.find((arg) => arg.startsWith('--month='));
  const preparedArg = args.find((arg) => arg.startsWith('--prepared-on='));
  buildOutreachPacket({
    month: monthArg ? monthArg.slice('--month='.length) : undefined,
    preparedOn: preparedArg ? preparedArg.slice('--prepared-on='.length) : undefined,
  }).then((packet) => {
    if (args.includes('--write')) {
      const dir = path.join(ROOT, 'docs', 'outreach');
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `${packet.month}.md`);
      fs.writeFileSync(file, packet.markdown);
      console.log(`Outreach packet written: ${path.relative(ROOT, file)} (${packet.targets.length} targets, data through ${packet.dataThrough}).`);
    } else {
      console.log(packet.markdown);
    }
  }).catch((error) => {
    console.error('Outreach packet failed:', error.message);
    process.exit(1);
  });
}
