import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

// Commands that create a D1 database, write rows into one, or restore one.
// Read-only commands such as `wrangler d1 export` and SELECT queries are
// allowed.
const FORBIDDEN = [
  [/\bwrangler\b[^\n]*\bd1\s+create\b/i, 'wrangler d1 create'],
  [/\bwrangler\b[^\n]*\bd1\s+execute\b/i, 'wrangler d1 execute'],
  [/\bwrangler\b[^\n]*\bd1\s+import\b/i, 'wrangler d1 import'],
  [/\bd1\s+(create|execute|import)\b/i, 'd1 create/execute/import'],
  [/\/time_travel\/restore\b/i, 'D1 Time Travel restore API'],
  [/\/d1\/database\/[^\n]*\/import\b/i, 'D1 import API'],
  [/\bclonePlan\b/, 'clone plan that creates a scratch database'],
  [/\brestoreToBookmark\b/, 'D1 restore API helper'],
  [/irish-visa-tracker-drill/i, 'scratch drill database name'],
  [/db:restore-drill/, 'npm restore drill script'],
];

function codeFiles() {
  const files = [];
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (/\.(mjs|js|sh|yml|yaml)$/.test(entry.name)) {
        files.push(full);
      }
    }
  };
  for (const dir of ['tools', 'scripts', 'functions', '.github/workflows']) {
    walk(path.join(ROOT, dir));
  }
  return files;
}

export function scanD1WriteCommands(text) {
  const hits = [];
  for (const [pattern, label] of FORBIDDEN) {
    const match = String(text || '').match(pattern);
    if (match) hits.push({ label, match: match[0] });
  }
  return hits;
}

test('no script or workflow can create a D1 database or import into one', () => {
  for (const file of codeFiles()) {
    const hits = scanD1WriteCommands(fs.readFileSync(file, 'utf8'));
    assert.deepEqual(hits, [], `${path.relative(ROOT, file)} contains a D1 write path: ${hits.map((hit) => hit.label).join(', ')}`);
  }
});

test('npm scripts do not launch D1 write or restore drills', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts['db:restore-drill'], undefined);
  for (const [name, command] of Object.entries(pkg.scripts || {})) {
    const hits = scanD1WriteCommands(command);
    assert.deepEqual(hits, [], `npm script ${name} contains a D1 write path: ${hits.map((hit) => hit.label).join(', ')}`);
  }
});

test('the guard catches scratch create/import commands and allows read-only checks', () => {
  for (const sample of [
    'npx wrangler d1 create irish-visa-tracker-drill',
    'npx wrangler d1 execute irish-visa-tracker-drill --remote --file=d1-drill.sql',
    'npx wrangler d1 import db --file dump.sql',
    'POST /d1/database/db/time_travel/restore',
    'const plan = clonePlan(database)',
    'await restoreToBookmark({ database })',
  ]) {
    assert.ok(scanD1WriteCommands(sample).length > 0, `must flag: ${sample}`);
  }
  for (const sample of [
    'npx --no-install wrangler d1 export irish-visa-tracker-submissions --remote --output d1-export.sql',
    'node tools/qa/d1-restore-drill.mjs --counts',
    'node tools/qa/d1-restore-drill.mjs --schema',
    'SELECT COUNT(*) AS count FROM submissions',
  ]) {
    assert.deepEqual(scanD1WriteCommands(sample), [], `must allow: ${sample}`);
  }
});

test('Source health keeps running only the read-only D1 checks', () => {
  const workflow = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'source-health.yml'), 'utf8');
  assert.match(workflow, /node tools\/qa\/d1-restore-drill\.mjs --counts/);
  assert.match(workflow, /node tools\/qa\/d1-restore-drill\.mjs --schema/);
  assert.doesNotMatch(workflow, /d1-restore-drill\.mjs[^\n]*--(?:plan|restore|allow-in-place)\b/);
  assert.doesNotMatch(workflow, /--allow-in-place\b/);
  assert.doesNotMatch(workflow, /wrangler\b[^\n]*\bd1\s+(create|execute|import)\b/i);
});

test('the daily data tests include the read-only D1 tests and this guard', () => {
  const suite = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'data-suite.json'), 'utf8'));
  assert.ok(suite.files.includes('d1-restore-drill.test.mjs'));
  assert.ok(suite.files.includes('d1-readonly-guard.test.mjs'));
});
