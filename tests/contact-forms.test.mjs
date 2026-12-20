import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { FORM_NAMES, invalidField, isISODate } from '../functions/_lib/core/_router-shared.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP_DIRS = new Set(['.git', 'node_modules', '.pages-dist', 'test-results', 'playwright-report', 'data', 'docs']);

function htmlFiles(dir = ROOT) {
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      found.push(...htmlFiles(path.join(dir, entry.name)));
    } else if (entry.isFile() && entry.name.endsWith('.html')) {
      found.push(path.join(dir, entry.name));
    }
  }
  return found;
}

test('every live form name in the HTML is accepted by the server', () => {
  const names = new Set();
  for (const file of htmlFiles()) {
    const html = fs.readFileSync(file, 'utf8');
    for (const match of html.matchAll(/<input\b[^>]*name="form-name"[^>]*value="([^"]+)"/gi)) {
      names.add(match[1]);
    }
    for (const match of html.matchAll(/<form\b[^>]*data-async-form[^>]*>/gi)) {
      const name = /\bname="([^"]+)"/i.exec(match[0]);
      assert.ok(name, `${path.relative(ROOT, file)} has an async form without a name`);
      names.add(name[1]);
    }
  }
  assert.ok(names.size > 0, 'no async form found in the HTML');
  for (const name of names) {
    assert.ok(FORM_NAMES.has(name), `HTML form "${name}" is not in FORM_NAMES`);
  }
  assert.ok(FORM_NAMES.has('corrections'));
  assert.ok(FORM_NAMES.has('feedback'));
});

test('the retired timeline form and its client branch are gone', () => {
  const contact = fs.readFileSync(path.join(ROOT, 'contact.html'), 'utf8');
  const script = fs.readFileSync(path.join(ROOT, 'scripts/contact-forms.js'), 'utf8');
  assert.doesNotMatch(contact, /share-timeline|timeline-form|timelines-visa|Share your visa timeline/);
  assert.doesNotMatch(script, /timeline-form|validateTimeline|timeline has been shared/i);
});

test('router and notifier comments do not describe the removed timeline API', () => {
  for (const file of [
    'functions/[[path]].js',
    'functions/_lib/core/_router.js',
    'functions/_lib/core/_router-shared.js',
    'functions/_lib/telegram/feedback-notify.js'
  ]) {
    const source = fs.readFileSync(path.join(ROOT, file), 'utf8');
    assert.doesNotMatch(source, /\/api\/community-submissions/, file);
    assert.doesNotMatch(source, /Serve the timeline rows the sync job reads/, file);
    assert.doesNotMatch(source, /Timeline rows are deliberately excluded/, file);
  }
});

test('form validation accepts each live form with valid fields', () => {
  assert.equal(invalidField('feedback', {
    name: 'Aoife',
    topic: 'suggestion',
    message: 'Please add a filter.',
    email: 'aoife@example.com'
  }), null);
  assert.equal(invalidField('corrections', {
    name: 'Aoife',
    office: 'new-delhi',
    report_date: '2026-12-17',
    source_url: 'https://www.ireland.ie/example.ods',
    issue: 'wrong_decision',
    application_number: '12345678',
    details: 'The decision differs from the official file.'
  }), null);
  assert.equal(invalidField('suggestions', {
    name: 'Aoife',
    suggestion: 'Add a CSV export.'
  }), null);
});

test('form validation rejects missing and malformed fields', () => {
  assert.equal(invalidField('feedback', { name: '', topic: 'suggestion', message: 'Hi' }), 'name');
  assert.equal(invalidField('feedback', { name: 'Aoife', topic: 'other', message: 'Hi' }), 'topic');
  assert.equal(invalidField('feedback', { name: 'Aoife', topic: 'suggestion', message: '' }), 'message');
  assert.equal(invalidField('feedback', { name: 'Aoife', topic: 'suggestion', message: 'Hi', email: 'bad' }), 'email');
  assert.equal(invalidField('corrections', {
    name: 'Aoife', office: 'nowhere', report_date: '2026-12-17',
    source_url: 'https://example.test/a', issue: 'other', details: 'x'
  }), 'office');
  assert.equal(invalidField('corrections', {
    name: 'Aoife', office: 'new-delhi', report_date: '2026-02-30',
    source_url: 'https://example.test/a', issue: 'other', details: 'x'
  }), 'report_date');
  assert.equal(invalidField('corrections', {
    name: 'Aoife', office: 'new-delhi', report_date: '2026-12-17',
    source_url: 'javascript:alert(1)', issue: 'other', details: 'x'
  }), 'source_url');
  assert.equal(invalidField('corrections', {
    name: 'Aoife', office: 'new-delhi', report_date: '2026-12-17',
    source_url: 'https://example.test/a', issue: 'other', application_number: '1234', details: 'x'
  }), 'application_number');
  assert.equal(invalidField('suggestions', { name: '', suggestion: 'Hi' }), 'name');
  assert.equal(invalidField('suggestions', { name: 'Aoife', suggestion: '' }), 'suggestion');
  assert.equal(invalidField('suggestions', { name: 'Aoife', suggestion: 'Hi', email: 'bad' }), 'email');
});

test('ISO date validation rejects impossible calendar dates', () => {
  assert.equal(isISODate('2026-02-28'), true);
  assert.equal(isISODate('2024-02-29'), true);
  assert.equal(isISODate('2026-02-29'), false);
  assert.equal(isISODate('2026-02-30'), false);
  assert.equal(isISODate('2026-13-01'), false);
  assert.equal(isISODate('17-12-2026'), false);
});
