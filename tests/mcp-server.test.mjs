import assert from 'node:assert/strict';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVER = path.join(ROOT, 'tools', 'search/mcp-server.mjs');

function request(child, message) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('MCP server timed out')), 15000);
    const rl = readline.createInterface({ input: child.stdout });
    const onLine = (line) => {
      const data = JSON.parse(line);
      if (data.id !== message.id) return;
      clearTimeout(timer);
      rl.close();
      resolve(data);
    };
    rl.on('line', onLine);
    child.stdin.write(JSON.stringify(message) + '\n');
  });
}

test('the MCP server lists tools and answers freshness and search', async () => {
  const child = spawn(process.execPath, [SERVER], { cwd: ROOT, stdio: ['pipe', 'pipe', 'pipe'] });
  try {
    const init = await request(child, {
      jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' },
    });
    assert.equal(init.result.serverInfo.name, 'irish-visa-tracker');

    const tools = await request(child, { jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const names = tools.result.tools.map((tool) => tool.name).sort();
    assert.deepEqual(names, ['get_freshness', 'get_reports', 'search_decisions']);

    const freshness = await request(child, {
      jsonrpc: '2.0', id: 3, method: 'tools/call',
      params: { name: 'get_freshness', arguments: {} },
    });
    const fresh = JSON.parse(freshness.result.content[0].text);
    assert.ok(fresh.offices.length >= 6);
    assert.ok(fresh.offices.every((office) => office.office && office.status));

    const search = await request(child, {
      jsonrpc: '2.0', id: 4, method: 'tools/call',
      params: { name: 'search_decisions', arguments: { office: 'beijing', decision: 'Approved', limit: 3 } },
    });
    const found = JSON.parse(search.result.content[0].text);
    assert.ok(found.results.length > 0);
    assert.ok(found.results.every((row) => row.office === 'beijing' && row.decision === 'Approved'));
    assert.match(found.citation, /search index/);
  } finally {
    child.kill();
  }
});
