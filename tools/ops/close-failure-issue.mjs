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
import { failureIssueTitle } from '../data/record-failure-issue.mjs';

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
 * Whether this run actually deployed. A main `Tests` run can conclude success
 * while a newer run superseded its deploy and smoke/canary were skipped; closing
 * the failure issue then would claim production recovered when it did not.
 */
export function deploySucceeded(jobs, jobName = 'Deploy production (main only)', requiredStep = 'Smoke-test production') {
  const job = (Array.isArray(jobs) ? jobs : []).find((entry) => entry && entry.name === jobName);
  if (!job || job.conclusion !== 'success') return false;
  // The deploy job uploads before it can know a newer run superseded it; the
  // verify step then marks it superseded and smoke/canary skip, while the job
  // still concludes success. Require the smoke step itself, or a superseded
  // upload would close the issue without verifying production.
  const steps = Array.isArray(job.steps) ? job.steps : [];
  return steps.some((step) => step && step.name === requiredStep && step.conclusion === 'success');
}

/**
 * Close the open failure issue for `workflow`, if one exists.
 *
 * `runner` is injectable so the lookup, comment and close sequence can be
 * exercised without a GitHub token. `deploy` carries the run's jobs when the
 * caller requires a successful deploy before closing.
 */
export function closeFailureIssue({ workflow, runUrl = '', title = '', runner = gh, now = new Date(), deploy = null } = {}) {
  if (deploy && !deploySucceeded(deploy.jobs, deploy.jobName)) {
    return { closed: false, number: null, skipped: 'the run did not deploy' };
  }
  const wanted = failureIssueTitle(workflow, title);
  const listed = runner(['issue', 'list', '--state', 'open', '--limit', '100', '--json', 'number,title']);
  const issues = listed ? JSON.parse(listed) : [];
  const existing = issues.find((issue) => issue.title === wanted);
  if (!existing) return { closed: false, number: null };
  runner(['issue', 'comment', String(existing.number), '--body', recoveryComment({ workflow, runUrl, now })]);
  runner(['issue', 'close', String(existing.number)]);
  return { closed: true, number: existing.number };
}

function jobsOfRun(runId) {
  const raw = gh(['run', 'view', String(runId), '--json', 'jobs']);
  const parsed = raw ? JSON.parse(raw) : {};
  return Array.isArray(parsed.jobs) ? parsed.jobs : [];
}

function main() {
  const workflow = process.env.WORKFLOW_NAME || 'unknown workflow';
  let deploy = null;
  if (process.env.REQUIRE_VERIFIED_DEPLOY === 'true') {
    const runId = process.env.WORKFLOW_RUN_ID || '';
    deploy = {
      jobs: runId ? jobsOfRun(runId) : [],
      jobName: process.env.DEPLOY_JOB_NAME || undefined,
    };
  }
  const result = closeFailureIssue({
    workflow,
    runUrl: process.env.WORKFLOW_RUN_URL || '',
    title: process.env.ISSUE_TITLE || '',
    deploy,
  });
  console.log(result.closed
    ? `Closed issue #${result.number}.`
    : result.skipped
      ? `Left the issue open: ${result.skipped}.`
      : `No open failure issue for ${workflow}.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
