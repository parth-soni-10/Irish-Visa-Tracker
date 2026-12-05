/**
 * How the scrape job is allowed to write, shared by its two guards.
 *
 * The scrape runs `npm run rebuild:pages` and refreshes the README before the
 * Node suite, because the suite compares data/ against the pages generated from
 * it. A generator that runs after the suite rewrites the very files the gate
 * just read: the run goes red on values that changed after the read, or the
 * committed tree carries a page the gate never saw.
 *
 * tests/readme-facts.test.mjs pins the refresh ordering. The no-write-after-the-
 * suite invariant and its non-vacuity checks live in tests/scrape-workflow.test.mjs.
 * Both read the workflow and classify commands through this module, so the
 * detector is authored and reviewed in one place.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const scripts = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).scripts || {};

// A tool that can write is recognised from its own source, not from a name
// list: generators here opt in with a flag (--write, --write-baseline,
// --refresh), while a build script such as status-sync.mjs writes on any run.
const CAN_WRITE = /\b(?:writeFileSync|appendFileSync|writeFile|createWriteStream|copyFileSync|renameSync|unlinkSync|rmSync|mkdirSync)\b/;
const SHARED_WRITER_IMPORT = /from\s+'\.\/write-json\.mjs'/;
const WRITE_FLAG = /(?:^|\s)--(?:write|write-baseline|write-json|refresh|fix|emit|update|sync|accept|tar)\b/;
const SHELL_WRITE = /(?:^|\s)(?:sed\s+-i\b|tee\b|cp\s|mv\s|rm\s|mkdir\s|touch\s|git\s+(?:add|commit|push|reset|checkout|restore|switch)\b)|(?:^|[^0-9&>])>>?\s*[^\s&|]+/;

// The publish step is the one writer allowed after the suite: it turns the tree
// the suite just read into a commit. Its README refresh is a no-op there,
// because the refresh step ran on the same data immediately before the suite
// (readme-facts.mjs writes only when the block changed).
const PUBLISHER = /\bbash\s+tools\/publish-data-pr\.sh\b/;

/** Split a workflow into its steps, keeping the name and the `run:` text. */
export function readSteps(workflow) {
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
export function toolSource(file) {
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
export function writesUnconditionally(source) {
  if (!CAN_WRITE.test(source) && !SHARED_WRITER_IMPORT.test(source)) return false;
  return !WRITE_FLAG.test(source);
}

/** A shell redirect to a real file, ignoring the output-only sinks steps use. */
export function shellWrites(line) {
  const cleaned = line.replace(/(?:>>?|\d>)\s*(?:\/dev\/null|\$GITHUB_OUTPUT|\$\{GITHUB_OUTPUT\})/g, ' ');
  return SHELL_WRITE.test(cleaned);
}

/** Every command in `text` that writes files, following `npm run` into package.json. */
export function writeCommands(text, depth = 0) {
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

/**
 * The suite's position and every command below it that writes checked-in
 * files. `suiteIndex` is -1 when the workflow has no Node suite step.
 */
export function postSuiteWriters(workflow) {
  const steps = readSteps(workflow);
  const suiteIndex = steps.findIndex((step) => step.name.startsWith('Run the full Node suite'));
  if (suiteIndex === -1) return { suiteIndex, offenders: [] };
  const offenders = steps.slice(suiteIndex + 1).flatMap((step) => {
    const run = step.run.split('\n').filter((line) => !PUBLISHER.test(line)).join('\n');
    return [...new Set(writeCommands(run))].map((command) => `"${step.name}" runs ${command}`);
  });
  return { suiteIndex, offenders };
}
