import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

import { OFFICE_SLUGS } from '../shared/offices.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = fs.readFileSync(path.join(ROOT, 'scripts', 'office-pins.js'), 'utf8');

function load() {
  const sandbox = { window: {}, globalThis: {} };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(source, sandbox, { filename: 'scripts/office-pins.js' });
  return sandbox.IVOfficePins;
}

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return {
    data,
    getItem(key) { return Object.hasOwn(data, key) ? data[key] : null; },
    setItem(key, value) { data[key] = String(value); },
  };
}

function classList() {
  const set = new Set();
  return {
    toggle(name, force) {
      if (force === undefined) {
        if (set.has(name)) set.delete(name); else set.add(name);
      } else if (force) set.add(name); else set.delete(name);
    },
    contains(name) { return set.has(name); },
  };
}

function fakeButton(slug, name, home) {
  const attrs = { 'data-office-pin': slug, 'aria-pressed': 'false', 'aria-label': '' };
  const listeners = {};
  return {
    hidden: true,
    dataset: { officeName: name },
    textContent: `Pin ${name}`,
    parentNode: null,
    classList: classList(),
    getAttribute(key) { return attrs[key] ?? null; },
    setAttribute(key, value) { attrs[key] = String(value); },
    addEventListener(type, handler) { listeners[type] = handler; },
    click() {
      if (home) home.doc.activeElement = this;
      if (listeners.click) listeners.click();
    },
    focus() { if (home) home.doc.activeElement = this; },
    closest() { return this.parentNode; },
  };
}

function fakeHome() {
  const appended = [];
  const body = { tagName: 'BODY' };
  const home = { doc: null };
  const list = {
    children: [],
    appendChild(node) {
      // Browsers drop focus to body when the focused node's ancestor moves.
      if (home.doc && home.doc.activeElement
        && home.doc.activeElement !== body
        && home.doc.activeElement.parentNode === node) {
        home.doc.activeElement = body;
      }
      const index = this.children.indexOf(node);
      if (index >= 0) this.children.splice(index, 1);
      this.children.push(node);
      appended.push(node);
    },
  };
  const buttons = {};
  const order = [['new-delhi', 'New Delhi'], ['beijing', 'Beijing'], ['dublin', 'Dublin']];
  const lis = order.map(([slug, name]) => {
    const li = { slug, classList: classList(), parentNode: null };
    const button = fakeButton(slug, name, home);
    button.parentNode = li;
    li.parentNode = list;
    list.children.push(li);
    buttons[slug] = button;
    return li;
  });
  const note = { hidden: true };
  const status = { textContent: '' };
  home.doc = {
    activeElement: body,
    body,
    querySelector(selector) {
      if (selector === '.office-directory-list') return list;
      if (selector === '[data-office-pin-note]') return note;
      return null;
    },
    querySelectorAll(selector) {
      return selector === '[data-office-pin]' ? Object.values(buttons) : [];
    },
    getElementById(id) { return id === 'office-pin-status' ? status : null; },
  };
  return { doc: home.doc, list, buttons, lis, note, status };
}

test('empty, missing and corrupt storage read as no pins', () => {
  const pins = load();
  assert.deepEqual([...pins.readPinned(memoryStorage(), ['dublin'])], []);
  assert.deepEqual([...pins.readPinned(memoryStorage({ 'iv-pinned-offices-v1': '{bad json' }), ['dublin'])], []);
  assert.deepEqual([...pins.readPinned(memoryStorage({ 'iv-pinned-offices-v1': '{"a":1}' }), ['dublin'])], []);
  assert.deepEqual([...pins.readPinned(null, ['dublin'])], []);
});

test('pinned offices are filtered to valid unique slugs and storage failures do not throw', () => {
  const pins = load();
  const storage = memoryStorage();
  assert.equal(pins.writePinned(storage, ['dublin', 'dublin', 'unknown', 4, 'new-delhi']), true);
  assert.deepEqual([...pins.readPinned(storage, ['dublin', 'new-delhi', 'beijing'])], ['dublin', 'new-delhi']);
  const broken = { setItem() { throw new Error('quota'); }, getItem() { return '[]'; } };
  assert.equal(pins.writePinned(broken, ['dublin']), false);
  assert.deepEqual([...pins.readPinned(broken, ['dublin'])], []);
});

test('pinning moves an office first, marks it pressed and unpinning restores the original order', () => {
  const home = fakeHome();
  const storage = memoryStorage();
  const pins = load();
  const controller = pins.init(home.doc, storage);
  assert.deepEqual(home.list.children.map((li) => li.slug), ['new-delhi', 'beijing', 'dublin']);
  assert.equal(home.buttons.dublin.hidden, false);
  assert.equal(home.note.hidden, false);
  assert.equal(home.status.textContent, 'No pinned offices. The office list is in its default order.');

  home.buttons.dublin.click();
  assert.deepEqual(home.list.children.map((li) => li.slug), ['dublin', 'new-delhi', 'beijing']);
  assert.equal(home.buttons.dublin.getAttribute('aria-pressed'), 'true');
  assert.equal(home.buttons.dublin.textContent, 'Unpin Dublin');
  assert.match(home.buttons.dublin.getAttribute('aria-label'), /^Unpin Dublin/);
  assert.equal(home.lis.find((li) => li.slug === 'dublin').classList.contains('is-pinned'), true);
  assert.match(home.status.textContent, /Pinned offices: Dublin/);
  assert.deepEqual(JSON.parse(storage.data['iv-pinned-offices-v1']), ['dublin']);

  home.buttons.dublin.click();
  assert.deepEqual(home.list.children.map((li) => li.slug), ['new-delhi', 'beijing', 'dublin']);
  assert.equal(home.buttons.dublin.getAttribute('aria-pressed'), 'false');
  assert.equal(home.buttons.dublin.textContent, 'Pin Dublin');
  assert.deepEqual(JSON.parse(storage.data['iv-pinned-offices-v1']), []);
});

test('pinning and unpinning keep keyboard focus on the toggled button', () => {
  const home = fakeHome();
  const storage = memoryStorage();
  const pins = load();
  pins.init(home.doc, storage);

  home.buttons.dublin.focus();
  assert.equal(home.doc.activeElement, home.buttons.dublin);

  home.buttons.dublin.click();
  assert.equal(home.doc.activeElement, home.buttons.dublin);
  assert.equal(home.buttons.dublin.getAttribute('aria-pressed'), 'true');
  assert.deepEqual(home.list.children.map((li) => li.slug), ['dublin', 'new-delhi', 'beijing']);

  home.buttons.dublin.click();
  assert.equal(home.doc.activeElement, home.buttons.dublin);
  assert.equal(home.buttons.dublin.getAttribute('aria-pressed'), 'false');
  assert.deepEqual(home.list.children.map((li) => li.slug), ['new-delhi', 'beijing', 'dublin']);
});

test('saved pins are applied on load and invalid saved slugs are ignored', () => {
  const home = fakeHome();
  const storage = memoryStorage({ 'iv-pinned-offices-v1': JSON.stringify(['beijing', 'not-an-office', 'beijing']) });
  const pins = load();
  pins.init(home.doc, storage);
  assert.deepEqual(home.list.children.map((li) => li.slug), ['beijing', 'new-delhi', 'dublin']);
  assert.equal(home.buttons.beijing.getAttribute('aria-pressed'), 'true');
  assert.equal(home.buttons['new-delhi'].getAttribute('aria-pressed'), 'false');
  assert.equal(home.buttons.dublin.getAttribute('aria-pressed'), 'false');
});

test('the homepage directory carries accessible pin controls and the script is loaded', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  for (const slug of OFFICE_SLUGS) {
    assert.match(html, new RegExp(`data-office-pin="${slug}"`));
  }
  assert.equal((html.match(/class="office-pin"/g) || []).length, 6);
  assert.match(html, /type="button"/);
  assert.match(html, /aria-pressed="false"/);
  assert.match(html, /src="\/scripts\/office-pins\.js"/);
  assert.match(html, /id="office-pin-status"[^>]*aria-live="polite"/);
});
