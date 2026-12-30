/**
 * Client-side idempotency guards for submit and save actions.
 *
 * These run the shipped browser scripts in a small VM so a double-fired submit
 * or save is executed through the real handlers, not only checked by source
 * text. LocalStorage writes are synchronous; network submits are fired twice
 * in the same tick and counted at the fake fetch boundary.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import vm from 'node:vm';

import { OFFICE_SLUGS } from '../shared/offices.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

function lazyElement(initial = {}) {
  return {
    innerHTML: '',
    textContent: '',
    hidden: true,
    value: '',
    style: {},
    disabled: false,
    dataset: {},
    classList: { toggle() {} },
    listeners: {},
    addEventListener(type, handler) { this.listeners[type] = handler; },
    setAttribute() {},
    removeAttribute() {},
    focus() {},
    ...initial
  };
}

test('contact form double-submit sends one request and reuses its token across a retry', async () => {
  const source = read('scripts/contact-forms.js');
  const fields = [
    ['form-name', 'feedback'],
    ['name', 'Double Submit'],
    ['topic', 'suggestion'],
    ['message', 'One message only.']
  ];
  const status = lazyElement();
  const summary = lazyElement();
  const button = { disabled: false, textContent: 'Send feedback' };
  const form = {
    id: 'feedback-form',
    dataset: {},
    elements: [],
    addEventListener(type, handler) { this.listeners = this.listeners || {}; this.listeners[type] = handler; },
    querySelector(selector) {
      if (selector === 'button[type="submit"]') return button;
      if (selector === '.contact-form-status') return status;
      if (selector === '.contact-error-summary') return summary;
      return null;
    },
    insertBefore() {},
    getAttribute(name) { return name === 'action' ? '/contact' : null; },
    setAttribute() {},
    removeAttribute() {},
    reset() {}
  };
  const calls = [];
  let uuid = 0;
  class FakeFormData {
    constructor(target) {
      this.target = target;
      this.forEach = (callback) => fields.forEach(([key, value]) => callback(value, key));
    }
  }
  const sandbox = {
    window: {},
    document: {
      querySelectorAll() { return [form]; },
      querySelector() { return null; },
      getElementById() { return null; }
    },
    FormData: FakeFormData,
    URLSearchParams,
    console,
    setTimeout,
    clearTimeout,
    crypto: { randomUUID: () => 'uuid-client-' + (++uuid) },
    fetch: async (url, options) => {
      calls.push({ url, options });
      await new Promise((resolve) => setTimeout(resolve, 5));
      return { ok: true, status: 200 };
    }
  };
  sandbox.window = sandbox;
  vm.runInNewContext(source, sandbox, { filename: 'scripts/contact-forms.js' });
  const submit = form.listeners.submit;
  const event = { preventDefault() {} };

  submit(event);
  submit(event);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(calls.length, 1, 'the second submit in the same tick is ignored');
  const firstBody = new URLSearchParams(calls[0].options.body);
  const firstToken = firstBody.get('submission_id');
  assert.match(firstToken, /^uuid-client-/);
  assert.equal(firstBody.has('form-name'), true);
  assert.equal(status.textContent, 'Thanks - your feedback has been received.');

  submit(event);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(calls.length, 2, 'a new message after success is sent');
  const secondBody = new URLSearchParams(calls[1].options.body);
  assert.notEqual(secondBody.get('submission_id'), firstToken, 'a successful submit clears the token');
});

test('my-case saved search double-submit stores one entry', async () => {
  const source = read('scripts/my-case.js');
  const ids = [
    'my-case-watchlist', 'my-case-timeline', 'my-case-recent', 'my-case-saved-list',
    'my-case-saved-form', 'my-case-saved-query', 'my-case-saved-office',
    'my-case-saved-status', 'my-case-bulk-form', 'my-case-bulk-status',
    'my-case-bulk-results', 'my-case-bulk-numbers', 'my-case-bulk-save',
    'my-case-appeal-form', 'my-case-appeal-date', 'my-case-appeal-days',
    'my-case-appeal-result', 'my-case-recheck'
  ];
  const elements = Object.fromEntries(ids.map((id) => [id, lazyElement()]));
  elements['my-case-saved-query'].value = 'passport';
  elements['my-case-saved-office'].value = 'all';
  const storage = new Map();
  const localStorage = {
    getItem: (key) => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key)
  };
  const sandbox = {
    window: {},
    document: {
      readyState: 'complete',
      getElementById: (id) => elements[id] || null,
      addEventListener() {}
    },
    localStorage,
    console,
    URLSearchParams,
    fetch: async () => ({ ok: true, json: async () => ({ results: [] }) }),
    setTimeout,
    clearTimeout
  };
  sandbox.window = sandbox;
  vm.runInNewContext(source, sandbox, { filename: 'scripts/my-case.js' });
  const handler = elements['my-case-saved-form'].listeners.submit;
  const event = { preventDefault() {} };
  handler(event);
  handler(event);
  const saved = JSON.parse(storage.get('visa-saved-searches'));
  assert.equal(saved.length, 1, 'double-submitting the same saved search inserts one entry');
  assert.deepEqual({ ...saved[0] }, { query: 'passport', office: 'all' });
  assert.equal(elements['my-case-saved-status'].textContent, 'Saved on this device.');
});

test('email alert double-submit sends one request and holds its token through a network error', async () => {
  const source = read('scripts/index-tabs.js');
  const form = {
    dataset: {},
    querySelector(selector) {
      if (selector === 'input[name="email"]') return { value: 'visitor@example.com', focus() {} };
      if (selector === 'input[name="application_number"]') return { value: '85444062', focus() {} };
      if (selector === 'select[name="embassy"]') return { value: 'new-delhi' };
      return null;
    }
  };
  const status = lazyElement();
  const button = { disabled: false };
  const document = {
    getElementById(id) {
      if (id === 'email-alert-form') return form;
      if (id === 'email-alert-status') return status;
      if (id === 'email-alert-btn') return button;
      return null;
    },
    querySelectorAll() { return []; }
  };
  const calls = [];
  let failNext = true;
  let uuid = 0;
  const sandbox = {
    window: {},
    document,
    console,
    URLSearchParams,
    setTimeout,
    clearTimeout,
    localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    crypto: { randomUUID: () => 'email-client-' + (++uuid) },
    fetch: async (url, options) => {
      calls.push({ url, body: JSON.parse(options.body) });
      await new Promise((resolve) => setTimeout(resolve, 5));
      if (failNext) {
        failNext = false;
        throw new Error('network down');
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
  };
  sandbox.window = sandbox;
  sandbox.__IVT_TABS_CTX__ = {
    normalizeIRL: (value) => String(value || '').replace(/\D/g, ''),
    escapeHtml: (value) => String(value)
  };
  vm.runInNewContext(source, sandbox, { filename: 'scripts/index-tabs.js' });
  const tabs = sandbox.__IVT_TABS__;

  const first = tabs.startEmailAlerts();
  const second = tabs.startEmailAlerts();
  await Promise.all([first, second]);
  assert.equal(calls.length, 1, 'the second submit while sending is ignored');
  assert.match(calls[0].body.request_id, /^email-client-/);
  const token = calls[0].body.request_id;

  await tabs.startEmailAlerts();
  assert.equal(calls.length, 2, 'a new attempt after a network error is allowed');
  assert.equal(calls[1].body.request_id, token, 'the retry keeps the same idempotency token');

  failNext = false;
  await tabs.startEmailAlerts();
  assert.equal(calls.length, 3);
  assert.notEqual(calls[2].body.request_id, token, 'a successful email clears the token');
  assert.equal(button.disabled, false);
});

test('office pin and case-watch localStorage saves are idempotent when fired twice', () => {
  const pinSource = read('scripts/office-pins.js');
  const pinSandbox = { window: {}, globalThis: {} };
  pinSandbox.window = pinSandbox;
  pinSandbox.globalThis = pinSandbox;
  vm.runInNewContext(pinSource, pinSandbox, { filename: 'scripts/office-pins.js' });
  const data = {};
  const storage = {
    getItem: (key) => (Object.hasOwn(data, key) ? data[key] : null),
    setItem: (key, value) => { data[key] = String(value); }
  };
  const pins = pinSandbox.IVOfficePins;
  pins.writePinned(storage, ['dublin', 'new-delhi']);
  pins.writePinned(storage, ['dublin', 'new-delhi']);
  assert.deepEqual(JSON.parse(data[pins.STORAGE_KEY]), ['dublin', 'new-delhi']);
  assert.deepEqual([...pins.readPinned(storage, OFFICE_SLUGS)], ['dublin', 'new-delhi']);

  const watchSource = read('scripts/case-watch.js');
  const ruleSandbox = { window: {}, console };
  ruleSandbox.globalThis = ruleSandbox.window;
  vm.runInNewContext(read('scripts/estimate-rule.js'), ruleSandbox, { filename: 'scripts/estimate-rule.js' });
  const store = new Map();
  const watchSandbox = {
    window: { EstimateRule: ruleSandbox.window.EstimateRule },
    console,
    localStorage: {
      getItem: (key) => (store.has(key) ? store.get(key) : null),
      setItem: (key, value) => store.set(key, String(value)),
      removeItem: (key) => store.delete(key)
    }
  };
  watchSandbox.globalThis = watchSandbox.window;
  vm.runInNewContext(watchSource, watchSandbox, { filename: 'scripts/case-watch.js' });
  const CaseWatch = watchSandbox.window.CaseWatch;
  store.clear();
  store.set('visa-case-watch', JSON.stringify({
    number: '48850812', office: 'new-delhi', visa: 'visit', submitted: '2026-10-01',
    weeks: 8, lowWeeks: 6, reportDate: '2026-12-10', checkedAt: '2026-12-10T00:00:00.000Z'
  }));
  const current = CaseWatch.readCase();
  CaseWatch.saveEditedCase(current, { office: 'beijing', visa: 'study', submitted: '2026-11-01' });
  CaseWatch.saveEditedCase(CaseWatch.readCase(), { office: 'beijing', visa: 'study', submitted: '2026-11-01' });
  assert.equal(store.size, 1, 'one saved-case row remains');
  assert.equal(CaseWatch.readCase().office, 'beijing');
});

test('tracker localStorage list writers dedupe repeated identical entries', () => {
  const index = read('scripts/index.js');
  assert.match(index, /const list = getRecentSearches\(\)\.filter\(t => t !== term\);/);
  assert.match(index, /function addWatchItem\(value\) \{[\s\S]*?if \(list\.some\(function\(saved\)/);
  assert.match(index, /localStorage\.setItem\('visa-watchlist', JSON\.stringify\(clean\)\)/);
  assert.match(read('scripts/my-case.js'), /saved = saved\.filter\(function \(entry\) \{ return !\(entry\.query === value && entry\.office === office\.value\); \}\);/);
  assert.match(read('scripts/index-tabs.js'), /if \(form\.dataset\.sending === '1'\) return;/);
  assert.match(read('scripts/index-tabs.js'), /if \(btn\.disabled\) return;/);
  assert.match(read('scripts/wait-times.js'), /if \(form\.dataset\.submitting === '1'\) return;/);
});
