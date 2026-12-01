import fs from 'node:fs';
import path from 'node:path';

/**
 * Write JSON only when its serialized form changes.
 *
 * A no-op ingest must not churn timestamps, git diffs or Cloudflare Pages
 * builds. The comparison is on the exact bytes that would be written.
 */
export function writeJSONIfChanged(file, value, options = {}) {
  const indent = options.indent == null ? 2 : options.indent;
  const next = `${JSON.stringify(value, null, indent)}\n`;
  try {
    if (fs.readFileSync(file, 'utf8') === next) return false;
  } catch {
    // Missing or unreadable file: write a fresh one.
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, next);
  return true;
}
