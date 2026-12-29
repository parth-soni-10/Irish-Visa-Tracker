import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { longDate } from '../shared/dates.js';
import { OFFICE_SERIES_KIND } from '../tools/build/office-analysis.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => readFile(path.join(ROOT, file), 'utf8');

test('the pages with the weakest click rate state a real count, date and office', async () => {
  const manifest = JSON.parse(await read('data/data_manifest.json'));
  const officeDate = (slug) => longDate(manifest.offices.find((office) => office.slug === slug).report_date);
  const latestDate = longDate(manifest.offices
    .map((office) => String(office.report_date || '').slice(0, 10))
    .filter(Boolean)
    .sort()
    .at(-1));
  const TARGETS = [
    { file: '.pages-dist/index.html', key: 'index.html', label: 'homepage', must: ['New Delhi', officeDate('new-delhi')] },
    { file: '.pages-dist/nigeria-visa-decisions.html', key: 'nigeria-visa-decisions.html', label: 'Nigeria', must: ['Abuja', officeDate('abuja')] },
    { file: '.pages-dist/ankara-visa-decisions.html', key: 'ankara-visa-decisions.html', label: 'Ankara', must: ['Ankara', officeDate('ankara')] },
    { file: '.pages-dist/data-study.html', key: 'data-study.html', label: 'data study', must: ['approval rates', latestDate] },
    { file: '.pages-dist/dublin-visa-decisions.html', key: 'dublin-visa-decisions.html', label: 'Dublin', must: ['Dublin', officeDate('dublin')] },
  ];
  const counts = {
    'index.html': manifest.offices.find((office) => office.slug === 'new-delhi').decisions,
    'nigeria-visa-decisions.html': manifest.offices.find((office) => office.slug === 'abuja').decisions,
    'ankara-visa-decisions.html': manifest.offices.find((office) => office.slug === 'ankara').decisions,
    'dublin-visa-decisions.html': manifest.offices.find((office) => office.slug === 'dublin').decisions,
    'data-study.html': manifest.offices
      .filter((office) => (OFFICE_SERIES_KIND[office.slug] || 'weekly') !== 'weekly')
      .reduce((sum, office) => sum + (Number(office.decisions) || 0), 0),
  };
  for (const target of TARGETS) {
    const html = await read(target.file);
    const title = html.match(/<title>([\s\S]*?)<\/title>/)?.[1] || '';
    const description = html.match(/<meta name="description" content="([^"]*)"/)?.[1] || '';
    assert.ok(title.length > 0 && title.length <= 60, `${target.label}: title is ${title.length} characters`);
    assert.ok(description.length > 0 && description.length <= 155, `${target.label}: description is ${description.length} characters`);
    const count = Number(counts[target.key]).toLocaleString('en-IE');
    assert.ok(title.includes(count), `${target.label}: title lacks the real count ${count}`);
    assert.ok(description.includes(count), `${target.label}: description lacks the real count ${count}`);
    for (const text of target.must) {
      assert.ok(title.includes(text) || description.includes(text), `${target.label}: snippet lacks ${text}`);
    }
    assert.match(description, /Not an approval rate|Not a prediction/i, `${target.label}: description lacks the limit`);
  }
});
