#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// `git diff` ignores untracked files, so a newly archived source artifact used
// to look like a no-op. `git status` sees both modified and untracked paths.
export function dataChanged(paths, cwd = process.cwd()) {
  if (!Array.isArray(paths) || paths.length === 0) {
    throw new Error('dataChanged requires at least one path');
  }
  const status = execFileSync('git', ['status', '--porcelain', '--', ...paths], {
    cwd,
    encoding: 'utf8',
  });
  return status.trim().length > 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    console.log(`changed=${dataChanged(process.argv.slice(2))}`);
  } catch (error) {
    console.error(error.message);
    process.exit(2);
  }
}
