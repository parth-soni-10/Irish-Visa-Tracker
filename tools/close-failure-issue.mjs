#!/usr/bin/env node
/**
 * Close a workflow's failure issue once that workflow succeeds again.
 *
 * record-failure-issue.mjs opens one issue per failing workflow and comments on
 * it for later failures, but nothing ever closed one: a fixed workflow left its
 * issue open for good, so the open list stopped being a list of current
 * problems. This runs on the same `workflow_run` event with a successful
 * conclusion and closes the issue it no longer describes.
 */
import { execFileSync } from 'node:child_process';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { failureIssueTitle } from './record-failure-issue.mjs';

export function recoveryComment({ workflow, runUrl = '', now = new Date() } = {}) {
  const lines = [`${workflow || 'unknown workflow'} recovered: the latest run succeeded.`, ''];
  if (runUrl) lines.push(`- Run: ${runUrl}`);
  lines.push(`- Closed: ${now.toISOString().replace('T', ' ').slice(0, 16)} UTC`);
  return lines.join('\n');
}

function gh(args, options = {}) {
  const output = execFileSync('gh', args, { encoding: 'utf8', ...options });
  return typeof output === 'string' ? output.trim() : '';
}

/**
 * Close the open failure issue for `workflow`, if one exists.
 *
 * `runner` is injectable so the lookup, comment and close sequence can be
 * exercised without a GitHub token.
 */
export function closeFailureIssue({ workflow, runUrl = '', title = '', runner = gh, now = new Date() } = {}) {
  const wanted = failureIssueTitle(workflow, title);
  const listed = runner(['issue', 'list', '--state', 'open', '--limit', '100', '--json', 'number,title']);
  const issues = listed ? JSON.parse(listed) : [];
  const existing = issues.find((issue) => issue.title === wanted);
  if (!existing) return { closed: false, number: null };
  runner(['issue', 'comment', String(existing.number), '--body', recoveryComment({ workflow, runUrl, now })]);
  runner(['issue', 'close', String(existing.number)]);
  return { closed: true, number: existing.number };
}

function main() {
  const workflow = process.env.WORKFLOW_NAME || 'unknown workflow';
  const result = closeFailureIssue({
    workflow,
    runUrl: process.env.WORKFLOW_RUN_URL || '',
    title: process.env.ISSUE_TITLE || '',
  });
  console.log(result.closed
    ? `Closed issue #${result.number}.`
    : `No open failure issue for ${workflow}.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
