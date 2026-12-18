#!/usr/bin/env node
/**
 * Audit the build and rebuild step lists.
 *
 * A step that points at a missing tool, duplicates another step, or writes
 * nothing is dead weight in every build minute. This classifies each command,
 * checks the tool exists and fails on a duplicate or a missing file. It writes
 * `data/build-audit.json` so the inventory is reviewable.
 *
 *   node tools/build/build-audit.mjs
 *   node tools/build/build-audit.mjs --write
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeJSONIfChanged } from './write-json.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'data', 'build-audit.json');

function roleOf(command) {
  if (/--check|verify-|validate-|check-/.test(command)) return 'gate';
  if (/deploy-pages|precompress-search|status-sync/.test(command)) return 'publish';
  if (/--write/.test(command)) return 'write';
  return 'other';
}

export function auditBuild({ root = ROOT } = {}) {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const scripts = {
    build: pkg.scripts.build || '',
    'rebuild:pages': pkg.scripts['rebuild:pages'] || '',
  };
  const results = [];
  for (const [script, value] of Object.entries(scripts)) {
    const steps = value.split('&&').map((step) => step.trim()).filter(Boolean);
    const seen = new Set();
    for (const step of steps) {
      const match = step.match(/^node\s+(tools\/[\w./-]+\.mjs)(.*)$/);
      const tool = match ? match[1] : null;
      const exists = tool ? fs.existsSync(path.join(root, tool)) : false;
      const duplicate = seen.has(step);
      seen.add(step);
      results.push({
        script,
        command: step,
        tool,
        role: roleOf(step),
        exists,
        duplicate,
        ok: Boolean(tool) && exists && !duplicate,
      });
    }
  }
  return {
    scripts: Object.keys(scripts),
    steps: results.length,
    writes: results.filter((row) => row.role === 'write').length,
    gates: results.filter((row) => row.role === 'gate').length,
    publishes: results.filter((row) => row.role === 'publish').length,
    ok: results.every((row) => row.ok),
    results,
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const report = auditBuild();
  const failed = report.results.filter((row) => !row.ok);
  for (const row of failed) {
    console.error(`FAIL ${row.script}: ${row.command} (${row.tool ? (row.exists ? 'duplicate' : 'missing tool') : 'not a node tool'})`);
  }
  if (process.argv.includes('--write')) {
    const previous = (() => { try { return JSON.parse(fs.readFileSync(OUT, 'utf8')); } catch { return null; } })();
    const payload = {
      ...report,
      generated_at: previous && previous.ok === report.ok && previous.steps === report.steps
        ? previous.generated_at
        : new Date().toISOString(),
    };
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    writeJSONIfChanged(OUT, payload);
  }
  console.log(`Build audit: ${report.steps} step(s), ${report.writes} write, ${report.gates} gate, ${report.publishes} publish.`);
  if (!report.ok) process.exit(1);
}
