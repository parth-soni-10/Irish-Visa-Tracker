import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { auditTokens } from '../tools/qa/token-audit.mjs';

test('the token audit names unused variables without reading their values', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'iv-tokens-'));
  try {
    fs.mkdirSync(path.join(root, 'functions'));
    fs.writeFileSync(path.join(root, 'functions', 'x.js'), 'const key = env.USED_TOKEN;');
    fs.writeFileSync(path.join(root, '.dev.vars'), 'USED_TOKEN=secret-value\nUNUSED_TOKEN=other-secret\n');
    const rows = auditTokens({ root });
    assert.equal(rows.find((row) => row.name === 'USED_TOKEN').status, 'used');
    assert.equal(rows.find((row) => row.name === 'UNUSED_TOKEN').status, 'unused');
    assert.doesNotMatch(JSON.stringify(rows), /secret-value|other-secret/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
