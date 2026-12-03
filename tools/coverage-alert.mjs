#!/usr/bin/env node
/**
 * Turn a weekly coverage snapshot into an alert, not just a dashboard.
 *
 * Compares the previous committed snapshot with the fresh one and reports:
 *   - a priority URL that was indexed and is now unknown or not indexed
 *   - a sitemap that gained errors
 *
 * The dashboard remains the detail view. Alerts are deliberately narrow so a
 * dropped credential (which keeps the previous section) cannot page anyone.
 *
 *   node tools/coverage-alert.mjs --before old.json --after new.json
 *   node tools/coverage-alert.mjs --before old.json --after new.json --fail
 *   node tools/coverage-alert.mjs --before old.json --after new.json --send
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sendAlert } from './alert-webhook.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DASHBOARD = 'https://irishvisaupdatetracker.pages.dev/search-coverage';

const readJson = (file, fallback) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
};

export function isIndexed(state) {
  const text = String(state || '').toLowerCase();
  return text.includes('indexed') && !text.includes('not indexed');
}

export function isUnknown(state) {
  const text = String(state || '').toLowerCase();
  return text.includes('unknown') || text.includes('not indexed') || text.includes('failed');
}

export function diffCoverage(previous, next) {
  const alerts = [];
  const beforeUrls = new Map(
    (Array.isArray(previous && previous.gsc && previous.gsc.priorityUrls)
      ? previous.gsc.priorityUrls
      : []).map((item) => [item.url, item])
  );
  for (const item of (Array.isArray(next && next.gsc && next.gsc.priorityUrls)
    ? next.gsc.priorityUrls
    : [])) {
    const before = beforeUrls.get(item.url);
    if (!before) continue;
    if (isIndexed(before.coverageState) && isUnknown(item.coverageState)) {
      alerts.push({
        kind: 'index-regression',
        subject: item.url,
        from: before.coverageState || 'indexed',
        to: item.coverageState || 'unknown'
      });
    }
  }

  const beforeSitemaps = new Map(
    (Array.isArray(previous && previous.gsc && previous.gsc.sitemaps)
      ? previous.gsc.sitemaps
      : []).map((item) => [item.path, item])
  );
  for (const item of (Array.isArray(next && next.gsc && next.gsc.sitemaps)
    ? next.gsc.sitemaps
    : [])) {
    const before = beforeSitemaps.get(item.path);
    if (!before) continue;
    const was = Number(before.errors) || 0;
    const now = Number(item.errors) || 0;
    if (now > was) {
      alerts.push({
        kind: 'sitemap-errors',
        subject: item.path,
        from: `${was} error${was === 1 ? '' : 's'}`,
        to: `${now} error${now === 1 ? '' : 's'}`
      });
    }
  }
  return alerts;
}

export function formatAlerts(alerts, dashboard = DASHBOARD) {
  if (!alerts.length) return '';
  const lines = [
    'Search coverage regression detected',
    '',
    ...alerts.map((item) => `- ${item.subject}: ${item.from} → ${item.to}`),
    '',
    `Detail: ${dashboard}`,
    'If a credential was missing, rerun with it configured before changing page content.'
  ];
  return lines.join('\n');
}

function arg(name, fallback = '') {
  const index = process.argv.indexOf(name);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

async function main() {
  const beforeFile = arg('--before');
  const afterFile = arg('--after', path.join(ROOT, 'data', 'search-coverage.json'));
  if (!beforeFile) {
    console.error('Usage: node tools/coverage-alert.mjs --before old.json [--after new.json] [--fail] [--send]');
    process.exit(2);
  }
  const alerts = diffCoverage(readJson(beforeFile, {}), readJson(afterFile, {}));
  const message = formatAlerts(alerts);
  if (!message) {
    console.log('No coverage regression.');
    return;
  }
  console.log(message);
  // The consolidated monitor lets its one notify job send the alert. --fail
  // makes this check contribute a failed job without sending a second webhook.
  if (process.argv.includes('--fail')) process.exitCode = 1;
  if (process.argv.includes('--send')) {
    const url = process.env.ALERT_WEBHOOK_URL;
    if (url) {
      await sendAlert(url, message);
      console.log('Alert webhook sent.');
    } else {
      console.log('ALERT_WEBHOOK_URL is not set; leaving this for the issue fallback.');
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error('Coverage alert failed:', error.message);
    process.exit(1);
  });
}
