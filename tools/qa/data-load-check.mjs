#!/usr/bin/env node
/**
 * Light sanity check for a data-only publish.
 *
 * The published decision figures move on every scrape, so the full test suite
 * does not run on a data-only pull request. This check keeps the safety net
 * small: the data files must parse, the office manifests must agree with their
 * source files, and the built site must contain the pages and data it serves.
 * It does not compare published figures with hard-coded expectations.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export function checkDataLoad({ root = ROOT, dist = path.join(root, '.pages-dist') } = {}) {
  const errors = [];
  const readJson = (relative) => {
    const file = path.join(root, relative);
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (error) {
      errors.push(`${relative}: cannot load JSON (${error.message})`);
      return null;
    }
  };

  const manifest = readJson('data/data_manifest.json');
  const offices = Array.isArray(manifest && manifest.offices) ? manifest.offices : [];
  if (!offices.length) errors.push('data/data_manifest.json: offices is missing or empty');
  for (const office of offices) {
    const slug = office && office.slug;
    if (!slug) {
      errors.push('data/data_manifest.json: an office has no slug');
      continue;
    }
    const source = readJson(`data/embassy-${slug}.json`);
    if (!source) continue;
    if (!Array.isArray(source.decisions) || !source.decisions.length) {
      errors.push(`data/embassy-${slug}.json: decisions is missing or empty`);
    }
    if (office.report_date && source.report_date && office.report_date !== source.report_date) {
      errors.push(
        `data/embassy-${slug}.json: report_date ${source.report_date} does not match manifest ${office.report_date}`,
      );
    }
    const first = Array.isArray(source.decisions) ? source.decisions[0] : null;
    if (!first || !first.number || !first.decision) {
      errors.push(`data/embassy-${slug}.json: first decision is missing number or decision`);
    }
  }

  const decisions = readJson('data/visa_decisions.json');
  if (!Array.isArray(decisions) || !decisions.length) {
    errors.push('data/visa_decisions.json: expected a non-empty array');
  }
  const reports = readJson('data/reports/index.json');
  if (!reports || typeof reports.offices !== 'object' || !reports.offices) {
    errors.push('data/reports/index.json: offices is missing');
  } else {
    for (const office of offices) {
      if (!Array.isArray(reports.offices[office.slug])) {
        errors.push(`data/reports/index.json: no report list for ${office.slug}`);
      }
    }
  }

  const indexFile = path.join(dist, 'index.html');
  let indexHtml = '';
  try {
    indexHtml = fs.readFileSync(indexFile, 'utf8');
  } catch (error) {
    errors.push(`.pages-dist/index.html: cannot read built home page (${error.message})`);
  }
  if (indexHtml && !/<html[\s>]/i.test(indexHtml)) {
    errors.push('.pages-dist/index.html: built home page is not HTML');
  }
  const distManifest = path.join(dist, 'data', 'data_manifest.json');
  if (!fs.existsSync(distManifest)) {
    errors.push('.pages-dist/data/data_manifest.json: built data manifest is missing');
  } else {
    try {
      const built = JSON.parse(fs.readFileSync(distManifest, 'utf8'));
      if (!Array.isArray(built.offices) || built.offices.length !== offices.length) {
        errors.push('.pages-dist/data/data_manifest.json: built manifest does not match the source offices');
      }
    } catch (error) {
      errors.push(`.pages-dist/data/data_manifest.json: cannot load JSON (${error.message})`);
    }
  }

  return errors;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const errors = checkDataLoad();
  if (errors.length) {
    console.error(`Data load check failed with ${errors.length} error(s):`);
    for (const error of errors) console.error(`  ${error}`);
    process.exitCode = 1;
  } else {
    console.log('Data load check passed: data files load and the built site is present.');
  }
}
