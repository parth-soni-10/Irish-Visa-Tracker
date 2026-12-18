import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE_DIRS = ['tools', 'functions', 'scripts', 'tests'];
const SOURCE_EXT = new Set(['.js', '.mjs', '.cjs']);

// A dependency can be real without a static import: `pdf-poppler` ships the
// pdftoppm binary that ankara-ocr.mjs resolves by path.
const NO_STATIC_IMPORT = {
  'pdf-poppler': 'provides the bundled pdftoppm binary (tools/lib/ankara-ocr.mjs)',
};

function walk(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (SOURCE_EXT.has(path.extname(entry.name))) out.push(full);
  }
}

test('every runtime dependency is imported somewhere', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const files = [];
  for (const dir of SOURCE_DIRS) {
    const full = path.join(ROOT, dir);
    if (fs.existsSync(full)) walk(full, files);
  }
  for (const name of fs.readdirSync(ROOT)) {
    if (SOURCE_EXT.has(path.extname(name))) files.push(path.join(ROOT, name));
  }
  const sources = files.map((file) => ({ file, text: fs.readFileSync(file, 'utf8') }));

  const unused = [];
  for (const dep of Object.keys(pkg.dependencies || {})) {
    if (NO_STATIC_IMPORT[dep]) continue;
    const escaped = dep.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(
      `from\\s+['"]${escaped}['"]|import\\(\\s*['"]${escaped}['"]\\s*\\)|require\\(\\s*['"]${escaped}['"]\\s*\\)`
    );
    if (!sources.some((source) => pattern.test(source.text))) unused.push(dep);
  }
  assert.deepEqual(unused, [], `unused runtime dependencies: ${unused.join(', ')}`);
});
