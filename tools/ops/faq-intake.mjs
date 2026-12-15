#!/usr/bin/env node
/**
 * Turn real questions into FAQ drafts.
 *
 * The input is a redacted JSON array of `{ question, date, channel }` supplied
 * by the maintainer. This groups the questions by theme and writes a draft file;
 * it never publishes, and it never reads an inbox. A question enters the FAQ
 * only after the answer is checked against the published data and the page
 * links its source.
 *
 *   node tools/ops/faq-intake.mjs --input questions.json --write
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'docs', 'faq-drafts.md');

const THEMES = [
  { id: 'number', test: /application number|reference|irl|where.*number/i },
  { id: 'status', test: /status|track|where is|missing|not found|no result/i },
  { id: 'refusal', test: /refus|appeal|reject|denied|review/i },
  { id: 'documents', test: /document|checklist|passport|tb test|translation|apostille/i },
  { id: 'timing', test: /how long|processing|wait|when.*decision|report date/i },
  { id: 'office', test: /office|embassy|dublin|delhi|beijing|abuja|ankara|abu dhabi/i },
  { id: 'alerts', test: /alert|telegram|push|notify|watch/i },
];

export function groupQuestions(questions) {
  const groups = new Map();
  for (const entry of questions || []) {
    const question = String(entry && entry.question || '').trim();
    if (!question) continue;
    const theme = (THEMES.find((item) => item.test.test(question)) || { id: 'other' }).id;
    if (!groups.has(theme)) groups.set(theme, []);
    groups.get(theme).push({
      question,
      date: String(entry.date || '').slice(0, 10) || null,
      channel: String(entry.channel || 'unknown').slice(0, 40),
    });
  }
  return Object.fromEntries([...groups.entries()].sort(([a], [b]) => a.localeCompare(b)));
}

export function draftFaq(questions) {
  const groups = groupQuestions(questions);
  const total = Object.values(groups).reduce((sum, list) => sum + list.length, 0);
  const lines = [];
  lines.push('# FAQ drafts from real questions');
  lines.push('');
  lines.push(`Generated from ${total} redacted question(s). A draft is not a published answer.`);
  lines.push('');
  lines.push('Before publishing one:');
  lines.push('');
  lines.push('1. Remove every personal detail; the question text here should already be redacted.');
  lines.push('2. Check the answer against the current official file and link the data page.');
  lines.push('3. Add it to the relevant `/help` section with a stable anchor.');
  lines.push('4. Record the source question date, not the sender.');
  lines.push('');
  if (!total) {
    lines.push('No questions supplied. Keep this file unchanged until a real, redacted question arrives.');
    return lines.join('\n');
  }
  for (const [theme, list] of Object.entries(groups)) {
    lines.push(`## ${theme}`);
    lines.push('');
    for (const entry of list) {
      lines.push(`- **Question:** ${entry.question}`);
      lines.push(`  - Asked: ${entry.date || 'unknown date'} via ${entry.channel}`);
      lines.push('  - Answer status: draft - verify against the current file');
    }
    lines.push('');
  }
  return lines.join('\n');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const flag = process.argv.indexOf('--input');
  const input = flag >= 0 ? JSON.parse(fs.readFileSync(path.resolve(process.argv[flag + 1]), 'utf8')) : [];
  const markdown = draftFaq(Array.isArray(input) ? input : input.questions || []);
  if (process.argv.includes('--write')) fs.writeFileSync(OUT, markdown + '\n');
  else console.log(markdown);
}
