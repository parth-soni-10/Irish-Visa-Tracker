import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { auditBuild } from '../tools/build/build-audit.mjs';
import { evaluateCost } from '../tools/ops/cost-guard.mjs';
import { validatePartners } from '../tools/data/partner-embeds.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('every build step points at an existing tool and no step repeats', () => {
  const report = auditBuild({ root: ROOT });
  const failures = report.results.filter((row) => !row.ok);
  assert.deepEqual(failures.map((row) => row.command), []);
  assert.ok(report.writes > 0 && report.gates > 0 && report.publishes > 0);
});

test('the cost guard is unmeasured without an export and fails only when over', () => {
  const budget = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'cost-budget.json'), 'utf8'));
  assert.equal(evaluateCost(budget, null).status, 'insufficient');
  assert.equal(evaluateCost(budget, { pages_builds_per_month: 10 }).status, 'ok');
  assert.equal(evaluateCost(budget, { pages_builds_per_month: 450 }).status, 'warn');
  assert.equal(evaluateCost(budget, { pages_builds_per_month: 900 }).status, 'over');
});

test('the committed partner directory is valid and stores no contact', () => {
  const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'partner-embeds.json'), 'utf8'));
  assert.equal(validatePartners(data).ok, true);
  const bad = validatePartners({ partners: [{ name: 'X', url: 'http://x.test', type: 'university', email: 'a@b.c' }] });
  assert.equal(bad.ok, false);
  assert.ok(bad.issues.some((issue) => /https/.test(issue)));
  assert.ok(bad.issues.some((issue) => /email/.test(issue)));
});
