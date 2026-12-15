import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

test('help explains visa types and country-specific documents', () => {
  const help = read('help.html');
  assert.match(help, /id="visa-types"/);
  for (const type of ['Study', 'Work', 'Visit or short stay', 'Join family', 'Transit', 'Research']) {
    assert.match(help, new RegExp(type));
  }
  assert.match(help, /id="country-documents"/);
  assert.match(help, /TB test certificate/);
  assert.match(help, /checklist/);
});

test('the VFS page explains appointment, biometrics and the decision in order', () => {
  const page = read('vfs-tracking.html');
  assert.match(page, /id="appointment-to-decision"/);
  const order = ['Apply online', 'Book the appointment', 'biometrics', 'The office decides', 'decision is published', 'Collect the passport'];
  let cursor = -1;
  for (const step of order) {
    const index = page.indexOf(step);
    assert.ok(index > cursor, `${step} is out of order`);
    cursor = index;
  }
});

test('the refusal guide links the Ombudsman and the official contact route', () => {
  const page = read('content/merged/after-refusal.html');
  assert.match(page, /ombudsman\.ie/);
  assert.match(page, /does not decide visa appeals/i);
  assert.match(page, /ISD contact routes/);
  // The page is generated; test the generator too, or a rebuild silently
  // overwrites the hand-edited output and the scrape job fails.
  const generator = read('tools/build/growth-pages.mjs');
  assert.match(generator, /ombudsman\.ie/);
  assert.match(generator, /does not decide visa appeals/i);
  assert.match(generator, /ISD contact routes/);
});

test('the publication-schedule page carries the three-date diagram', () => {
  const template = read('tools/build/insight-pages-core.mjs');
  assert.match(template, /date-diagram/);
  assert.match(template, /Decision date/);
  assert.match(template, /Report date/);
  assert.match(template, /Tracker observed/);
  assert.match(template, /usually days apart/);
});

test('the office finder returns country-specific next steps', () => {
  const script = read('scripts/find-office.js');
  assert.match(script, /function nextSteps\(country, category\)/);
  assert.match(script, /VFS Global centre/);
  assert.match(script, /Abu Dhabi covers residents/);
  assert.match(script, /transferred to Dublin/);
  assert.match(script, /office-next-steps/);
});

test('the result card defines its keyboard order', () => {
  const script = read('scripts/index.js');
  assert.match(script, /data-keyboard-order="heading,facts,source,actions"/);
  const heading = script.indexOf('lookup-result-title');
  const facts = script.indexOf('lookup-result-facts');
  const source = script.indexOf('lookup-result-source', facts);
  const actions = script.indexOf('lookup-result-actions');
  assert.ok(heading > 0 && facts > heading && source > facts && actions > source,
    'heading -> facts -> source -> actions');
});
