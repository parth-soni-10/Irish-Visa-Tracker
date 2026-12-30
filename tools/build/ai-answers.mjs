// Short factual Q&A blocks for the pages where the top visa queries land.
// Every number and date comes from data/data_manifest.json and
// data/freshness.json; nothing here is hand-entered.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { longDate } from '../../shared/dates.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const AI_QA_PAGES = {
  '/': 'index.html',
  '/when-are-visa-decisions-published': 'when-are-visa-decisions-published.html',
  '/how-to-read-irish-visa-decision-list': 'how-to-read-irish-visa-decision-list.html',
  '/check': 'check.html',
};

const escapeHtml = (value) => String(value)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

const numberText = (value) => Number(value).toLocaleString('en-IE');

const joinWords = (words) => {
  if (!words.length) return '';
  if (words.length === 1) return words[0];
  if (words.length === 2) return `${words[0]} and ${words[1]}`;
  return `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
};

function officeRule(freshness, slug) {
  const office = (Array.isArray(freshness && freshness.offices) ? freshness.offices : [])
    .find((entry) => entry && entry.slug === slug);
  const rule = office && office.expected_rule && typeof office.expected_rule === 'object'
    ? office.expected_rule
    : {};
  if (rule.kind === 'weekday') {
    const days = Array.isArray(rule.weekdays) && rule.weekdays.length
      ? rule.weekdays.map((day) => WEEKDAYS[Number(day)]).filter(Boolean)
      : rule.weekday !== null && rule.weekday !== undefined && WEEKDAYS[Number(rule.weekday)]
        ? [WEEKDAYS[Number(rule.weekday)]]
        : [];
    if (days.length) {
      const weekly = days.length === 1 && (Number(office.cadence_days) === 7 || Number(rule.interval) === 7);
      return { kind: 'weekday', days, weekly };
    }
  }
  if (rule.kind === 'weekly' || Number(rule.interval) === 7) return { kind: 'weekly' };
  if (rule.kind === 'irregular') return { kind: 'irregular' };
  return { kind: 'unknown' };
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

function newDelhiFacts(manifest) {
  const office = (Array.isArray(manifest && manifest.offices) ? manifest.offices : [])
    .find((entry) => entry && entry.slug === 'new-delhi');
  const reportDate = String(office && office.report_date || '').slice(0, 10);
  const decisions = Number(office && office.decisions);
  const approved = Number(office && office.approved);
  const refused = Number(office && office.refused);
  if (!office || !/^\d{4}-\d{2}-\d{2}$/.test(reportDate)
    || !Number.isFinite(decisions) || !Number.isFinite(approved) || !Number.isFinite(refused)
    || decisions <= 0) {
    throw new Error('ai-answers: data/data_manifest.json has no usable New Delhi figures');
  }
  return {
    reportDate,
    reportLong: longDate(reportDate),
    decisions,
    decisionsText: numberText(decisions),
    approved,
    approvedText: numberText(approved),
    refused,
    refusedText: numberText(refused),
  };
}

function scheduleFacts(freshness) {
  const delhi = officeRule(freshness, 'new-delhi');
  const dublin = officeRule(freshness, 'dublin');
  const weeklyNames = ['abu-dhabi', 'abuja', 'ankara'].filter((slug) => officeRule(freshness, slug).kind === 'weekly');
  const names = { 'abu-dhabi': 'Abu Dhabi', abuja: 'Abuja', ankara: 'Ankara' };
  const beijing = officeRule(freshness, 'beijing');
  if (delhi.kind !== 'weekday' || dublin.kind !== 'weekday' || !weeklyNames.length || beijing.kind !== 'irregular') {
    return null;
  }
  const delhiDays = joinWords(delhi.days);
  const dublinDays = joinWords(dublin.days);
  return {
    delhiDays,
    dublinDays,
    weeklyText: joinWords(weeklyNames.map((slug) => names[slug])),
  };
}

function itemsFor(route, facts, schedule) {
  const { reportLong, decisionsText, approvedText, refusedText } = facts;
  const latestNewDelhi = `The latest New Delhi file dated ${reportLong} lists ${decisionsText} decisions: ${approvedText} approved and ${refusedText} refused.`;
  const approvedMeaning = `Approved means the published office file records that the application was granted, and refused means it records a refusal. ${latestNewDelhi}`;
  const missingMeaning = `A number missing from the list is not a refusal; it may be unpublished, handled by another office, or written differently. The latest New Delhi file dated ${reportLong} lists ${decisionsText} decisions, so check the number format and search all six offices.`;
  const checkMeaning = `Search the published files by the 8-digit application number on your receipt, or use the check page to search by number, date or country. ${latestNewDelhi}`;
  const weeklyAnswer = schedule
    ? `It depends on the office: ${schedule.weeklyText} publish weekly reports, while New Delhi publishes on ${schedule.delhiDays} and Dublin publishes every ${schedule.dublinDays.replace(/^every /, '')}. Beijing publishes irregular snapshots rather than a weekly list.`
    : '';
  const updateAnswer = schedule
    ? `New Delhi publishes on ${schedule.delhiDays}, Dublin every ${schedule.dublinDays.replace(/^every /, '')}, ${schedule.weeklyText} weekly, and Beijing irregular snapshots. The latest New Delhi file dated ${reportLong} lists ${decisionsText} decisions.`
    : '';

  if (route === '/') {
    const items = [];
    if (weeklyAnswer) items.push({ question: 'Are Irish visa decisions published weekly?', answer: weeklyAnswer });
    if (updateAnswer) items.push({ question: 'How often are the lists updated?', answer: updateAnswer });
    items.push({ question: 'How do I check my decision?', answer: checkMeaning });
    return { heading: 'Quick answers about Irish visa decisions', items };
  }
  if (route === '/when-are-visa-decisions-published') {
    const items = [];
    if (weeklyAnswer) items.push({ question: 'Are Irish visa decisions published weekly?', answer: weeklyAnswer });
    if (updateAnswer) items.push({ question: 'How often are the lists updated?', answer: updateAnswer });
    return { heading: 'Quick answers on publication dates', items };
  }
  if (route === '/how-to-read-irish-visa-decision-list') {
    return {
      heading: 'Quick answers on reading the decision list',
      items: [
        { question: 'What does approved or refused mean?', answer: approvedMeaning },
        { question: 'Why is my application number not on the list?', answer: missingMeaning },
      ],
    };
  }
  if (route === '/check') {
    return {
      heading: 'Quick answers on checking a decision',
      items: [
        { question: 'How do I check my decision?', answer: checkMeaning },
        { question: 'Why is my application number not on the list?', answer: missingMeaning },
        { question: 'What does approved or refused mean?', answer: approvedMeaning },
      ],
    };
  }
  throw new Error(`ai-answers: no Q&A set for route ${route}`);
}

export function aiAnswers({ route, manifest, freshness }) {
  const facts = newDelhiFacts(manifest);
  const schedule = scheduleFacts(freshness);
  const { heading, items } = itemsFor(route, facts, schedule);
  const text = `${heading} ${items.map((item) => `${item.question} ${item.answer}`).join(' ')}`;
  return { route, heading, items, text };
}

export function aiAnswersBlock({ route, manifest, freshness }) {
  const { heading, items } = aiAnswers({ route, manifest, freshness });
  const rows = items
    .map((item) => `<h3>${escapeHtml(item.question)}</h3><p>${escapeHtml(item.answer)}</p>`)
    .join('');
  return `<section class="ai-qa" data-ai-qa="${escapeHtml(route)}"><h2>${escapeHtml(heading)}</h2><div class="faq">${rows}</div></section>`;
}

export function injectAiAnswers(options = {}) {
  const assetsRoot = path.resolve(options.assetsRootDir || ROOT);
  const target = path.resolve(options.distDir || path.join(ROOT, '.pages-dist'));
  const manifest = readJson(path.join(assetsRoot, 'data', 'data_manifest.json'), { offices: [] });
  const freshness = readJson(path.join(assetsRoot, 'data', 'freshness.json'), { offices: [] });
  let updated = 0;
  for (const [route, file] of Object.entries(AI_QA_PAGES)) {
    const pagePath = path.join(target, file);
    if (!fs.existsSync(pagePath)) continue;
    const html = fs.readFileSync(pagePath, 'utf8');
    const escapedRoute = route.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(`<section\\b[^>]*data-ai-qa="${escapedRoute}"[^>]*>[\\s\\S]*?<\\/section>`);
    if (!pattern.test(html)) continue;
    const next = html.replace(pattern, aiAnswersBlock({ route, manifest, freshness }));
    if (next !== html) {
      fs.writeFileSync(pagePath, next);
      updated += 1;
    }
  }
  return { updated };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  if (process.argv.includes('--write')) {
    const assetsIndex = process.argv.indexOf('--assets-root');
    const assetsRootDir = assetsIndex >= 0 ? process.argv[assetsIndex + 1] : ROOT;
    const result = injectAiAnswers({ assetsRootDir, distDir: ROOT });
    console.log(`AI answers: ${result.updated} source page(s) updated.`);
  } else {
    console.log('Usage: node tools/build/ai-answers.mjs --write');
  }
}
