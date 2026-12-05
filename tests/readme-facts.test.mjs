import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { syncReadme, readmeDataFacts } from '../tools/readme-facts.mjs';

// The README block between the data-facts markers is generated from
// data/data_manifest.json. Data PRs refresh it through publish-data-pr.sh;
// this guard fails when the committed text drifts from the data.
//
// The ordering test below also pins the scrape job's write discipline: the
// suite must read the tree that gets published, so nothing may write after it.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const scripts = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).scripts || {};

// A tool that can write is recognised from its own source, not from a name
// list: generators here opt in with a flag (--write, --write-baseline,
// --refresh), while a build script such as status-sync.mjs writes on any run.
const CAN_WRITE = /\b(?:writeFileSync|appendFileSync|writeFile|createWriteStream|copyFileSync|renameSync|unlinkSync|rmSync|mkdirSync)\b/;
const SHARED_WRITER_IMPORT = /from\s+'\.\/write-json\.mjs'/;
const WRITE_FLAG = /(?:^|\s)--(?:write|write-baseline|write-json|refresh|fix|emit|update|sync|accept|tar)\b/;
const SHELL_WRITE = /(?:^|\s)(?:sed\s+-i\b|tee\b|cp\s|mv\s|rm\s|mkdir\s|touch\s|git\s+(?:add|commit|push|reset|checkout|restore|switch)\b)|(?:^|[^0-9&>])>>?\s*[^\s&|]+/;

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

/** The tool's source, or null when the command names a file this repo lacks. */
function toolSource(file) {
  for (const candidate of [path.join(root, 'tools', file), path.join(root, file)]) {
    try {
      return fs.readFileSync(candidate, 'utf8');
    } catch {
      // Try the next location.
    }
  }
  return null;
}

/** True when running the tool always writes files, so it has no read-only mode. */
function writesUnconditionally(source) {
  if (!CAN_WRITE.test(source) && !SHARED_WRITER_IMPORT.test(source)) return false;
  return !WRITE_FLAG.test(source);
}

/** A shell redirect to a real file, ignoring the output-only sinks steps use. */
function shellWrites(line) {
  const cleaned = line.replace(/(?:>>?|\d>)\s*(?:\/dev\/null|\$GITHUB_OUTPUT|\$\{GITHUB_OUTPUT\})/g, ' ');
  return SHELL_WRITE.test(cleaned);
}

/** Every command in `text` that writes files, following `npm run` into package.json. */
function writeCommands(text, depth = 0) {
  const hits = [];
  if (depth > 3) return hits;
  for (const raw of String(text || '').split('\n')) {
    const line = raw.replace(/(^|\s)#.*$/, '').trim();
    if (!line) continue;
    // An npm script is a chain of commands; split it so a failure names the
    // generator that writes rather than the whole rebuild script.
    for (const part of line.split(/\s*&&\s*|\s*\|\|\s*/)) {
      const segment = part.trim();
      if (!segment) continue;
      const npmRun = segment.match(/npm run ([\w:.-]+)/);
      if (npmRun && scripts[npmRun[1]]) {
        hits.push(...writeCommands(scripts[npmRun[1]], depth + 1));
        continue;
      }
      const direct = segment.match(/node\s+(?:\.\/)?(?:tools\/)?([\w./-]+\.mjs)\b(.*)$/);
      if (direct) {
        const file = direct[1];
        const args = direct[2].trim();
        if (WRITE_FLAG.test(args)) {
          hits.push(`${file}${args ? ` ${args}` : ''}`);
          continue;
        }
        const source = toolSource(file);
        if (source === null) {
          hits.push(`${file} (not in this repo, so its write behaviour is unproven)`);
        } else if (writesUnconditionally(source)) {
          hits.push(`${file} (writes on every run, with no flag to turn it off)`);
        }
        continue;
      }
      if (WRITE_FLAG.test(segment) || shellWrites(segment)) hits.push(segment);
    }
  }
  return hits;
}

test('README data facts match the manifest', () => {
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  assert.match(readme, /<!-- data-facts:start -->/);
  assert.match(readme, /<!-- data-facts:end -->/);
  const { changed, block } = syncReadme();
  assert.equal(changed, false, 'README data facts are stale: run node tools/readme-facts.mjs --write');
  assert.match(block, /latest-report rows/);
  assert.match(block, /dated placeholders/);
});

test('the scrape refreshes the facts immediately before the gate that reads them', () => {
  // The scrape job failed for days because this refresh sat in the publish
  // script, which runs after the Node suite: every run that changed data left
  // README stale and the gate red. It has to run before the suite, and it has
  // to be the step right before it, so no intervening step can rewrite data/
  // between the write and the read.
  const steps = readSteps(fs.readFileSync(
    path.join(root, '.github', 'workflows', 'scrape.yml'),
    'utf8',
  )).map((step) => step.name);
  const refresh = steps.findIndex((name) => name === 'Refresh README data facts');
  const gate = steps.findIndex((name) => name.startsWith('Run the full Node suite'));
  assert.ok(refresh > -1, 'scrape.yml must refresh the README data facts');
  assert.ok(gate > -1, 'scrape.yml must run the Node suite against the data');
  assert.equal(refresh, gate - 1, 'README facts must be refreshed immediately before the Node suite');
  assert.ok(refresh < steps.findIndex((name) => name.startsWith('Publish data through the protected gate')),
    'the refresh must run before the publish step copies the tree');
});

test('no step after the Node suite writes checked-in files', () => {
  // The suite compares data/ against the pages built from it, and the publish
  // step then commits that tree. A write after the gate means either the run
  // goes red on values that changed after it was read, or the commit carries
  // files no gate ever saw. The README refresh used to be the only writer this
  // was pinned against; any generator, npm script or shell redirect is the
  // same hazard, so none of them may run below the suite.
  const steps = readSteps(fs.readFileSync(
    path.join(root, '.github', 'workflows', 'scrape.yml'),
    'utf8',
  ));
  const suite = steps.findIndex((step) => step.name.startsWith('Run the full Node suite'));
  assert.ok(suite > -1, 'scrape.yml must run the Node suite');

  // The publish step is the one writer after the gate: it turns the tree the
  // suite just read into a commit. Its README refresh is a no-op there because
  // the refresh step ran on the same data immediately before the suite
  // (readme-facts.mjs writes only when the block changed), so allowing exactly
  // this command keeps the invariant honest for every other line in the job.
  const publisher = /\bbash\s+tools\/publish-data-pr\.sh\b/;

  const offenders = steps.slice(suite + 1).flatMap((step) => {
    const run = step.run.split('\n').filter((line) => !publisher.test(line)).join('\n');
    return [...new Set(writeCommands(run))].map((command) => `"${step.name}" runs ${command}`);
  });

  assert.deepEqual(offenders, [],
    'a scrape step after the Node suite writes checked-in files, so the gate reads a tree that '
    + 'no longer matches what gets published. Move the write before '
    + '"Run the full Node suite" and let the publish step reuse its output: '
    + offenders.join('; '));
});

test('the post-suite write detector sees writers and leaves readers alone', () => {
  // Guard against a parser that silently matches nothing.
  assert.ok(writeCommands('node tools/office-pages.mjs --write').length > 0,
    'a direct write flag must be recognised');
  assert.ok(writeCommands('npm run rebuild:pages').length > 0,
    'the detector must follow `npm run` into package.json');
  assert.ok(writeCommands('node tools/status-sync.mjs').length > 0,
    'a tool that writes on every run must be recognised without a flag');
  assert.ok(writeCommands('echo updated > data/visa_decisions.json').length > 0,
    'a shell redirect must be recognised');
  assert.deepEqual(writeCommands('node tools/verify-data-invariants.mjs --require-official'), [],
    'a read-only verification (its write mode needs --write-baseline) must not be flagged');
  assert.deepEqual(writeCommands('bash tools/publish-data-pr.sh "data: record"'), [],
    'the publish wrapper is not a generator');
});

test('the generated facts are internally consistent', () => {
  const facts = readmeDataFacts();
  assert.ok(facts.latestRows > 0 && facts.archiveRows >= facts.latestRows);
  assert.equal(facts.trackerDecisions + facts.trackerPlaceholders, facts.trackerRows);
});
