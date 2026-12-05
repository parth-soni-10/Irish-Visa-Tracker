import fs from 'node:fs';
import path from 'node:path';

/**
 * Write a file by renaming a complete temporary file over it.
 *
 * A plain writeFileSync truncates the target before writing, so a concurrent
 * reader can observe an empty or half-written file. The Node suite runs test
 * files in parallel with generators that rewrite data/ (tests/build-repro runs
 * each generator twice), and the scrape reads these files while it regenerates
 * them, so the swap has to be atomic: a reader sees the previous document or
 * the next one, never a partial one.
 */
export function writeFileAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // Per-process temp name: two concurrent generators must not share a temp file.
  const temp = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(temp, text);
    renameWithRetry(temp, file);
  } catch (error) {
    try {
      fs.rmSync(temp, { force: true });
    } catch {
      // The temp file may not exist; the original error is the useful one.
    }
    throw error;
  }
  return true;
}

// Windows refuses to replace a file another process has open (EPERM/EBUSY) even
// though POSIX renames it atomically. A reader in the suite or an indexer holding
// the file for a few milliseconds must not fail the generator.
const RETRYABLE_RENAME = new Set(['EPERM', 'EBUSY', 'EACCES']);
const RENAME_ATTEMPTS = 10;

function sleepSync(ms) {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch {
    // No SharedArrayBuffer: the retry still helps when the lock is already gone.
  }
}

function renameWithRetry(temp, file) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      fs.renameSync(temp, file);
      return;
    } catch (error) {
      if (!RETRYABLE_RENAME.has(error.code) || attempt >= RENAME_ATTEMPTS - 1) throw error;
      sleepSync(Math.min(80, 10 * (attempt + 1)));
    }
  }
}

/** Write `text` only when the file's bytes differ; returns whether it wrote. */
export function writeFileIfChanged(file, text) {
  try {
    if (fs.readFileSync(file, 'utf8') === text) return false;
  } catch {
    // Missing or unreadable file: write a fresh one.
  }
  writeFileAtomic(file, text);
  return true;
}

/**
 * Write JSON only when its serialized form changes.
 *
 * A no-op ingest must not churn timestamps, git diffs or Cloudflare Pages
 * builds. The comparison is on the exact bytes that would be written, and the
 * write itself goes through writeFileAtomic so a reader never sees a truncation.
 */
export function writeJSONIfChanged(file, value, options = {}) {
  const indent = options.indent == null ? 2 : options.indent;
  return writeFileIfChanged(file, `${JSON.stringify(value, null, indent)}\n`);
}
