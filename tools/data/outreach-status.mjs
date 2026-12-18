#!/usr/bin/env node
/**
 * Outreach status board.
 *
 * Reads `data/outreach-targets.json` and produces a small status summary. It is
 * a tracker, not a sender: no email address is stored, no message is sent, and
 * a target only moves by a manual status edit.
 *
 *   node tools/data/outreach-status.mjs
 *   node tools/data/outreach-status.mjs --write
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FILE = path.join(ROOT, 'data', 'outreach-targets.json');
const OUT = path.join(ROOT, 'docs', 'outreach', 'status.md');

export function summariseOutreach(data, today = new Date().toISOString().slice(0, 10)) {
  const targets = Array.isArray(data && data.targets) ? data.targets : [];
  const byStatus = {};
  const byKind = {};
  const due = [];
  for (const target of targets) {
    const status = String(target.status || 'unknown');
    const kind = String(target.kind || 'media');
    byStatus[status] = (byStatus[status] || 0) + 1;
    byKind[kind] = (byKind[kind] || 0) + 1;
    if (target.followUpOn && target.followUpOn <= today && !['replied', 'declined', 'linked'].includes(status)) {
      due.push({ name: target.name, followUpOn: target.followUpOn, status });
    }
  }
  return {
    checkedOn: data && data.checkedOn ? data.checkedOn : null,
    total: targets.length,
    byStatus,
    byKind,
    due,
    notContacted: targets.filter((target) => target.status === 'not_contacted').map((target) => target.name),
  };
}

export function renderStatus(report) {
  const lines = [];
  lines.push('# Outreach status');
  lines.push('');
  lines.push(`Checked: ${report.checkedOn || 'not recorded'}. Targets: ${report.total}.`);
  lines.push('');
  lines.push('## By status');
  lines.push('');
  for (const [status, count] of Object.entries(report.byStatus).sort()) lines.push(`- ${status}: ${count}`);
  lines.push('');
  lines.push('## By track');
  lines.push('');
  for (const [kind, count] of Object.entries(report.byKind).sort()) lines.push(`- ${kind}: ${count}`);
  lines.push('');
  if (report.due.length) {
    lines.push('## Follow-up due');
    lines.push('');
    for (const item of report.due) lines.push(`- ${item.name} (${item.status}, due ${item.followUpOn})`);
    lines.push('');
  }
  if (report.notContacted.length) {
    lines.push('## Not contacted yet');
    lines.push('');
    for (const name of report.notContacted) lines.push(`- ${name}`);
    lines.push('');
  }
  lines.push('A draft is not a sent email. Update `status` and `checkedOn` in `data/outreach-targets.json` after each send.');
  return lines.join('\n');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  const report = summariseOutreach(data);
  const markdown = renderStatus(report);
  if (process.argv.includes('--write')) {
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(OUT, markdown + '\n');
  }
  console.log(markdown);
}
