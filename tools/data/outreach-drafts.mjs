#!/usr/bin/env node
/**
 * Individual outreach drafts from the target list.
 *
 * The packet tool writes one long monthly document. This writes one copy-ready
 * block per target, with no email address stored: send it through the target's
 * own contact route and record the date in `data/outreach-targets.json`.
 *
 *   node tools/data/outreach-drafts.mjs --write
 *   node tools/data/outreach-drafts.mjs --names=ICOS,IUA
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { SITE_ORIGIN } from '../build/site-config.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const TARGETS = path.join(ROOT, 'data', 'outreach-targets.json');
const OUT_DIR = path.join(ROOT, 'docs', 'outreach');

const CONTACT = 'soni.soni.parth@gmail.com';

export function selectTargets(data, { names, limit = 3, kind } = {}) {
  const targets = Array.isArray(data && data.targets) ? data.targets : [];
  const wanted = names && names.length ? new Set(names.map((name) => name.toLowerCase())) : null;
  return targets
    .filter((target) => !wanted || wanted.has(String(target.name).toLowerCase()))
    .filter((target) => !kind || target.kind === kind)
    .filter((target) => ['draft', 'not_contacted'].includes(String(target.status || 'not_contacted')))
    .slice(0, Math.max(1, limit));
}

export function renderDraft(target) {
  const kind = target.kind || 'media';
  const subject = kind === 'solicitor'
    ? `${target.name}: a published-decision source for Irish visa queries`
    : `${target.name}: a published-decision source for your Irish visa coverage`;
  return [
    `## ${target.name} (${kind})`,
    '',
    `- **Page:** ${target.url}`,
    `- **Status:** ${target.status || 'not_contacted'}`,
    `- **Subject:** ${subject}`,
    '',
    '```text',
    'Hi,',
    '',
    `I maintain the Irish Visa Decision Tracker, an independent record of the decision files published by the six Irish visa offices. ${target.finding}`,
    '',
    `${target.ask}`,
    '',
    `The method note is at ${SITE_ORIGIN}/methodology and the correction ledger is at ${SITE_ORIGIN}/corrections. I can send a chart or a CSV cut if useful. No reply is needed if it does not fit.`,
    '',
    `Parth Soni`,
    CONTACT,
    '```',
    '',
  ].join('\n');
}

export function buildDrafts(data, options = {}) {
  const selected = selectTargets(data, options);
  const header = [
    `# Outreach drafts — ${new Date().toISOString().slice(0, 10)}`,
    '',
    'One block per target. No email address is stored here; use the target page\'s',
    'contact route. Update `status` and `checkedOn` in `data/outreach-targets.json`',
    'after sending. A draft is not a sent email.',
    '',
  ].join('\n');
  return {
    targets: selected,
    markdown: header + selected.map(renderDraft).join('\n---\n\n'),
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const namesFlag = process.argv.find((arg) => arg.startsWith('--names='));
  const kindFlag = process.argv.find((arg) => arg.startsWith('--kind='));
  const data = JSON.parse(fs.readFileSync(TARGETS, 'utf8'));
  const result = buildDrafts(data, {
    names: namesFlag ? namesFlag.split('=')[1].split(',').map((name) => name.trim()) : undefined,
    kind: kindFlag ? kindFlag.split('=')[1] : undefined,
  });
  if (process.argv.includes('--write')) {
    fs.mkdirSync(OUT_DIR, { recursive: true });
    const file = path.join(OUT_DIR, `drafts-${new Date().toISOString().slice(0, 10)}.md`);
    fs.writeFileSync(file, result.markdown);
    console.log(`Outreach drafts: ${result.targets.length} target(s) -> ${path.relative(ROOT, file)}`);
  } else {
    console.log(result.markdown);
  }
}
