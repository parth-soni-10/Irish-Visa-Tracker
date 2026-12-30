// Truthful Dataset structured data for the home page and the decision data
// pages. Every figure and date is read from data/data_manifest.json, and every
// distribution URL is a public file the build actually emits.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { longDate } from '../../shared/dates.js';
import { SITE_ORIGIN } from './site-config.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SITE = SITE_ORIGIN;
const numberText = (value) => Number(value).toLocaleString('en-IE');
const iso = (value) => String(value || '').slice(0, 10);

const REQUIRED_OFFICE_FIELDS = ['slug', 'name', 'report_date', 'decisions', 'approved', 'refused'];

function manifestOffices(manifest) {
  const offices = Array.isArray(manifest && manifest.offices) ? manifest.offices : [];
  if (!offices.length) throw new Error('dataset-schema: data/data_manifest.json has no offices');
  for (const office of offices) {
    for (const field of REQUIRED_OFFICE_FIELDS) {
      if (office[field] === undefined || office[field] === null || office[field] === '') {
        throw new Error(`dataset-schema: manifest office ${office.slug || '?'} is missing ${field}`);
      }
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso(office.report_date))) {
      throw new Error(`dataset-schema: manifest office ${office.slug} has an invalid report_date`);
    }
  }
  return offices;
}

function latestReportDate(manifest) {
  return manifestOffices(manifest)
    .map((office) => iso(office.report_date))
    .sort()
    .at(-1);
}

function officeBySlug(manifest, slug) {
  const office = manifestOffices(manifest).find((entry) => entry.slug === slug);
  if (!office) throw new Error(`dataset-schema: manifest has no office ${slug}`);
  return office;
}

function newDelhiSentence(manifest) {
  const office = officeBySlug(manifest, 'new-delhi');
  return `The latest New Delhi official file dated ${longDate(office.report_date)} lists ${numberText(office.decisions)} decisions: ${numberText(office.approved)} approved and ${numberText(office.refused)} refused.`;
}

const distribution = (contentUrl, name, encodingFormat) => ({
  '@type': 'DataDownload',
  name,
  contentUrl: `${SITE}${contentUrl}`,
  encodingFormat,
});

function commonDataset({ route, name, description, dateModified, spatialCoverage, distributions, id }) {
  return {
    '@type': 'Dataset',
    '@id': id || `${SITE}${route}#dataset`,
    name,
    description,
    url: `${SITE}${route === '/' ? '/' : route}`,
    creator: {
      '@type': 'Person',
      name: 'Parth Soni',
      url: `${SITE}/about`,
    },
    publisher: {
      '@type': 'Organization',
      name: 'Irish Visa Decision Tracker',
      url: `${SITE}/`,
    },
    license: `${SITE}/terms`,
    isAccessibleForFree: true,
    dateModified,
    spatialCoverage,
    variableMeasured: ['Official report date', 'Decisions', 'Approved', 'Refused'],
    distribution: distributions,
  };
}

const MANIFEST_DOWNLOAD = distribution('/data/data_manifest.json', 'File metadata for all six offices (JSON)', 'application/json');
const SUMMARY_DOWNLOAD = distribution('/data/study/office-summary.csv', 'Office summary (CSV)', 'text/csv');
const MONTHLY_DOWNLOAD = distribution('/data/study/monthly-volume.csv', 'Monthly volume (CSV)', 'text/csv');
const NEW_DELHI_ROWS_DOWNLOAD = distribution('/data/visa_decisions.json', 'New Delhi decision rows (JSON)', 'application/json');

const ALL_OFFICES = 'New Delhi, Beijing, Abu Dhabi, Abuja, Ankara and Dublin';
const DATASET_TITLE = 'Irish Visa Decision Tracker: published visa decisions by office';

export function homeDatasetNode(manifest) {
  return commonDataset({
    manifest,
    route: '/',
    id: `${SITE}/#visa-decisions-dataset`,
    name: DATASET_TITLE,
    description: `Published Irish visa decisions from six offices: ${ALL_OFFICES}. ${newDelhiSentence(manifest)}`,
    dateModified: latestReportDate(manifest),
    spatialCoverage: ALL_OFFICES,
    distributions: [NEW_DELHI_ROWS_DOWNLOAD, MANIFEST_DOWNLOAD, SUMMARY_DOWNLOAD],
  });
}

export function dataPageDatasetNode(manifest) {
  const offices = manifestOffices(manifest);
  const latestDecisions = offices.reduce((sum, office) => sum + Number(office.decisions), 0);
  const latestDate = latestReportDate(manifest);
  return commonDataset({
    manifest,
    route: '/data',
    id: `${SITE}/#visa-decisions-dataset`,
    name: DATASET_TITLE,
    description: `Public decision data files from six Irish visa offices, with ${numberText(latestDecisions)} decisions across the latest official files dated through ${longDate(latestDate)}. The files cover ${ALL_OFFICES}.`,
    dateModified: latestDate,
    spatialCoverage: ALL_OFFICES,
    distributions: [NEW_DELHI_ROWS_DOWNLOAD, MANIFEST_DOWNLOAD, SUMMARY_DOWNLOAD, MONTHLY_DOWNLOAD],
  });
}

export function studyDatasetNode(manifest) {
  return commonDataset({
    manifest,
    route: '/data-study',
    id: `${SITE}/#visa-decisions-dataset`,
    name: DATASET_TITLE,
    description: `Study of published Irish visa decisions from six offices, with approval shares, publication volume and file growth. ${newDelhiSentence(manifest)}`,
    dateModified: latestReportDate(manifest),
    spatialCoverage: ALL_OFFICES,
    distributions: [MANIFEST_DOWNLOAD, SUMMARY_DOWNLOAD, MONTHLY_DOWNLOAD],
  });
}

export function todayDatasetNode(manifest) {
  return commonDataset({
    manifest,
    route: '/irish-visa-decisions-today',
    id: `${SITE}/#visa-decisions-dataset`,
    name: DATASET_TITLE,
    description: `The newest official file from each of six Irish visa offices, with report dates and decision counts. ${newDelhiSentence(manifest)}`,
    dateModified: latestReportDate(manifest),
    spatialCoverage: ALL_OFFICES,
    distributions: [NEW_DELHI_ROWS_DOWNLOAD, MANIFEST_DOWNLOAD, SUMMARY_DOWNLOAD],
  });
}

export function decisionsPageDatasetNode(manifest) {
  const latestDate = latestReportDate(manifest);
  return commonDataset({
    manifest,
    route: '/decisions',
    id: `${SITE}/#visa-decisions-dataset`,
    name: DATASET_TITLE,
    description: `Quality-gated date archive of published Irish visa decisions across six offices, based on report files dated through ${longDate(latestDate)}.`,
    dateModified: latestDate,
    spatialCoverage: ALL_OFFICES,
    distributions: [MANIFEST_DOWNLOAD, SUMMARY_DOWNLOAD],
  });
}

export function reportsPageDatasetNode(manifest) {
  const latestDate = latestReportDate(manifest);
  return commonDataset({
    manifest,
    route: '/reports',
    id: `${SITE}/#visa-decisions-dataset`,
    name: DATASET_TITLE,
    description: `Archive of dated official Irish visa decision reports from six offices, with decision counts, approval shares and source links. The newest office publication is dated ${longDate(latestDate)}.`,
    dateModified: latestDate,
    spatialCoverage: ALL_OFFICES,
    distributions: [MANIFEST_DOWNLOAD, SUMMARY_DOWNLOAD],
  });
}

export function officeDatasetNode(manifest, office) {
  const record = officeBySlug(manifest, office.slug);
  const route = office.route || `/${office.slug}-visa-decisions`;
  const coverage = Array.isArray(office.coverage) && office.coverage.length
    ? office.coverage.join(', ')
    : office.name;
  const dataUrl = office.dataUrl || `/data/embassy-${office.slug}.json`;
  return commonDataset({
    manifest,
    route,
    id: `${SITE}${route}#dataset`,
    name: `Irish Visa Decision Tracker: ${record.name} visa decisions`,
    description: `Published ${record.name} visa decisions from the official files. The latest ${record.name} file dated ${longDate(record.report_date)} lists ${numberText(record.decisions)} decisions: ${numberText(record.approved)} approved and ${numberText(record.refused)} refused.`,
    dateModified: iso(record.report_date),
    spatialCoverage: coverage,
    distributions: [
      distribution(dataUrl, `${record.name} decision data (JSON)`, 'application/json'),
      MANIFEST_DOWNLOAD,
      SUMMARY_DOWNLOAD,
    ],
  });
}

export function injectHomeDataset(options = {}) {
  const assetsRoot = path.resolve(options.assetsRootDir || ROOT);
  const dist = path.resolve(options.distDir || path.join(ROOT, '.pages-dist'));
  const pagePath = path.join(dist, 'index.html');
  if (!fs.existsSync(pagePath)) return { updated: false };
  const manifest = JSON.parse(fs.readFileSync(path.join(assetsRoot, 'data', 'data_manifest.json'), 'utf8'));
  const html = fs.readFileSync(pagePath, 'utf8');
  const match = html.match(/(<script type="application\/ld\+json">)([\s\S]*?)(<\/script>)/);
  if (!match) throw new Error('dataset-schema: home page has no JSON-LD script');
  const doc = JSON.parse(match[2]);
  if (!Array.isArray(doc['@graph'])) throw new Error('dataset-schema: home JSON-LD has no @graph');
  doc['@graph'] = doc['@graph'].filter((node) => node && node['@type'] !== 'Dataset');
  doc['@graph'].push(homeDatasetNode(manifest));
  const next = html.replace(match[0], `${match[1]}${JSON.stringify(doc)}${match[3]}`);
  if (next === html) return { updated: false };
  fs.writeFileSync(pagePath, next);
  return { updated: true };
}
