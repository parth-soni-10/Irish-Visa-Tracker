import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { CLIENT_EVENTS, SERVER_EVENTS } from '../functions/_lib/http/events.js';

function readDir(dir, extension) {
  return fs.readdirSync(dir)
    .filter((name) => name.endsWith(extension))
    .map((name) => fs.readFileSync(path.join(dir, name), 'utf8'))
    .join('\n');
}

test('every client event is used by client code', () => {
  const scripts = readDir('scripts', '.js');
  for (const event of CLIENT_EVENTS) {
    assert.ok(scripts.includes(event), `${event} is in the vocabulary but no client code sends it`);
  }
});

test('every server event is used by server code', () => {
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return walk(full);
    return entry.name.endsWith('.js') && entry.name !== 'events.js' ? [fs.readFileSync(full, 'utf8')] : [];
  });
  const functions = walk('functions').join('\n');
  for (const event of SERVER_EVENTS) {
    assert.ok(functions.includes(event), `${event} is in the vocabulary but no server code records it`);
  }
});

test('the client and server vocabularies stay disjoint', () => {
  for (const event of CLIENT_EVENTS) {
    assert.ok(!SERVER_EVENTS.has(event), `${event} cannot be both client and server`);
  }
});
