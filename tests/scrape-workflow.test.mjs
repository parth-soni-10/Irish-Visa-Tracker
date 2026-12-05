import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The scrape job runs `npm run rebuild:pages` and refreshes the README before
// the Node suite, because the suite compares data/ with the pages generated
// from it. A generator that runs with `--write` *after* the suite rewrites the
// very files the gate just read: the run goes red on values that changed after
// the read, or the committed tree carries a page the gate never saw. The README
// ordering test pins the refresh to the step before the suite; this test closes
// the other half of the hazard by refusing any later step that writes derived
// files at all.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const workflowPath = path.join(root, '.github', 'workflows', 'scrape.yml');
const scripts = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).scripts || {};

/** Split a workflow into its steps, keeping the name and the `run:` text. */
function readSteps(workflow) {
  return workflow.split(/^ {6}- name: /m).slice(1).map((block) => {
    const lines = block.split('\n');
    const name = lines[0].trim();
    const runLines = [];
    for (let i = 0; i < lines.length; i += 1) {
      const match = lines[i].match(/^(\s*)run:\s*(.*)$/);
      if (!match) continue;
      const indent = match[1].length;
      const inline = match[2].trim();
      if (inline && !/^[|>][-+]?$/.test(inline)) runLines.push(inline);
      for (let j = i + 1; j < lines.length; j += 1) {
        const line = lines[j];
        if (!line.trim()) continue;
        if (line.match(/^\s*/)[0].length <= indent) break;
        runLines.push(line.trim());
      }
    }
    return { name, run: runLines.join('\n') };
  });
}

/** Every command in `text` that regenerates checked-in files, following `npm run`. */
function writeCommands(text, depth = 0) {
  const hits = [];
  if (depth > 3) return hits;
  for (const raw of String(text || '').split('\n')) {
    const line = raw.replace(/(^|\s)#.*$/, '').trim();
    if (!line) continue;
    const direct = line.match(/node\s+(?:\.\/)?(?:tools\/)?([\w./-]+\.mjs)\b(.*)$/);
    if (direct) {
      const args = direct[2].trim();
      if (/(^|\s)--write\b/.test(args)) hits.push(`${direct[1]}${args ? ` ${args}` : ''}`);
      continue;
    }
    const npmRun = line.match(/npm run ([\w:.-]+)/);
    if (npmRun && scripts[npmRun[1]]) {
      hits.push(...writeCommands(scripts[npmRun[1]], depth + 1));
      continue;
    }
    // A wrapper script can pass --write to a generator the parser cannot see.
    if (/(^|\s)--write\b/.test(line)) hits.push(line);
  }
  return hits;
}

test('the scrape never rewrites generated files after the Node suite', () => {
  const steps = readSteps(fs.readFileSync(workflowPath, 'utf8'));
  const suite = steps.findIndex((step) => step.name.startsWith('Run the full Node suite'));
  assert.ok(suite > -1, 'scrape.yml must run the Node suite');

  const offenders = steps.slice(suite + 1).flatMap((step) => {
    const commands = [...new Set(writeCommands(step.run))];
    return commands.map((command) => `"${step.name}" runs ${command}`);
  });

  assert.deepEqual(offenders, [],
    'a scrape step after the Node suite regenerates checked-in files, so the gate reads a '
    + 'tree that no longer matches what gets committed. Move the generator before '
    + '"Run the full Node suite" and let the publish step reuse its output: '
    + offenders.join('; '));
});

test('the detector sees a generator write through an npm script', () => {
  // Guard against a parser that silently matches nothing: rebuild:pages is the
  // exact command that rewrites data/, and it must be recognised.
  assert.ok(writeCommands('npm run rebuild:pages').length > 0,
    'the write detector must follow `npm run` into package.json');
  assert.ok(writeCommands('node tools/readme-facts.mjs --write').length > 0,
    'the write detector must see a direct --write');
  assert.deepEqual(writeCommands('node tools/verify-data-invariants.mjs --require-official'), [],
    'a read-only verification step must not be flagged');
});
