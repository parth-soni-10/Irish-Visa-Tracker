#!/usr/bin/env node
/**
 * Record a failed workflow run in a GitHub issue when no webhook is set.
 *
 * Shared by the consolidated monitor and cron-failure-alerts. The caller
 * supplies the title, workflow name and optional failed-check summary. When a
 * webhook is configured this is a no-op, because the webhook already carried
 * the alert.
 */
import { execFileSync } from 'node:child_process';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

export function failureIssueTitle(workflow, override = '') {
  return String(override || '').trim() || `Workflow failure: ${workflow}`;
}

export function failureIssueBody({
  workflow,
  failedChecks = '',
  event = '',
  runUrl = '',
  now = new Date()
} = {}) {
  const lines = [`${workflow || 'unknown workflow'} failed.`, ''];
  if (failedChecks) lines.push(`- Failed checks: ${failedChecks}`);
  lines.push(`- Trigger: ${event || 'unknown'}`);
  lines.push(`- Run: ${runUrl || 'unknown'}`);
  lines.push(`- Detected: ${now.toISOString().replace('T', ' ').slice(0, 16)} UTC`);
  lines.push(
    '',
    'Set the ALERT_WEBHOOK_URL repository secret to route these to Slack, Teams, Discord or Telegram instead of this issue.'
  );
  return lines.join('\n');
}

function gh(args, options = {}) {
  const output = execFileSync('gh', args, { encoding: 'utf8', ...options });
  return typeof output === 'string' ? output.trim() : '';
}

function main() {
  if (process.env.ALERT_WEBHOOK_URL) {
    console.log('ALERT_WEBHOOK_URL is set; the webhook carried this failure.');
    return;
  }

  const workflow = process.env.WORKFLOW_NAME || 'unknown workflow';
  const title = failureIssueTitle(workflow, process.env.ISSUE_TITLE);
  const body = failureIssueBody({
    workflow,
    failedChecks: process.env.FAILED_CHECKS || '',
    event: process.env.WORKFLOW_EVENT || '',
    runUrl: process.env.WORKFLOW_RUN_URL || ''
  });

  const listed = gh(['issue', 'list', '--state', 'open', '--limit', '100', '--json', 'number,title']);
  const issues = listed ? JSON.parse(listed) : [];
  const existing = issues.find((issue) => issue.title === title);
  if (existing) {
    gh(['issue', 'comment', String(existing.number), '--body', body], { stdio: 'inherit' });
    console.log(`Commented on issue #${existing.number}.`);
    return;
  }
  gh(['issue', 'create', '--title', title, '--body', body], { stdio: 'inherit' });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
