import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { writeJSONIfChanged } from '../build/write-json.mjs';

/**
 * The raw source archive lives in the repository, not in R2/D1.
 *
 * Every successful fetch is stored once by SHA-256 before parsing, so a
 * parser regression or an OCR misread can be replayed against the exact bytes.
 * `data/source-artifacts/index.json` is the manifest; files are kept per
 * office and bounded by retention.
 */
export const DEFAULT_RETENTION = 30;
export const SOURCE_PARSER_VERSION = 'scrape-embassies-2026-12-01';
export const SOURCE_SCHEMA_VERSION = 1;

export function artifactIndexPath(dataDir) {
  return path.join(dataDir, 'source-artifacts', 'index.json');
}

export function readArtifactIndex(dataDir) {
  try {
    const parsed = JSON.parse(fs.readFileSync(artifactIndexPath(dataDir), 'utf8'));
    return {
      artifacts: Array.isArray(parsed.artifacts) ? parsed.artifacts : [],
    };
  } catch {
    return { artifacts: [] };
  }
}

function extensionFor(url, contentType) {
  let pathname = '';
  try {
    pathname = new URL(url).pathname;
  } catch {
    pathname = String(url || '').split('?')[0];
  }
  const fromUrl = path.extname(pathname).toLowerCase();
  if (/^\.(pdf|ods|xlsx|html?|csv|zip)$/.test(fromUrl)) return fromUrl;
  const type = String(contentType || '').toLowerCase();
  if (type.includes('pdf')) return '.pdf';
  if (type.includes('spreadsheet') || type.includes('excel')) return '.xlsx';
  if (type.includes('html')) return '.html';
  return '.bin';
}

function compactTimestamp(value) {
  const date = value instanceof Date ? value : new Date(value);
  const iso = Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
  return iso.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
}

function relativeArtifactFile(office, fetchedAt, sha256, url, contentType) {
  return path.posix.join(
    'source-artifacts',
    office,
    `${compactTimestamp(fetchedAt)}-${sha256}${extensionFor(url, contentType)}`
  );
}

function prune(index, office, retention, dataDir) {
  const forOffice = index.artifacts.filter((entry) => entry.office === office);
  if (forOffice.length <= retention) return index;
  const keep = new Set(
    forOffice
      .slice()
      .sort((a, b) => String(b.first_seen_at).localeCompare(String(a.first_seen_at)))
      .slice(0, retention)
      .map((entry) => entry.sha256)
  );
  for (const entry of forOffice) {
    if (keep.has(entry.sha256) || !entry.file) continue;
    try {
      fs.unlinkSync(path.join(dataDir, ...String(entry.file).split('/')));
    } catch {
      // The index is still bounded even if an already-missing file cannot be
      // removed; the next run will not reference it.
    }
  }
  index.artifacts = index.artifacts.filter(
    (entry) => entry.office !== office || keep.has(entry.sha256)
  );
  return index;
}

export function archiveSourceArtifact({
  dataDir,
  office,
  url,
  buffer,
  fetchedAt = new Date().toISOString(),
  reportDate = null,
  contentType = null,
  sourceChecksum = null,
  retention = DEFAULT_RETENTION,
  parserVersion = SOURCE_PARSER_VERSION,
  schemaVersion = SOURCE_SCHEMA_VERSION,
}) {
  if (!dataDir) throw new Error('archive: dataDir is required');
  if (!office) throw new Error('archive: office is required');
  if (!Buffer.isBuffer(buffer)) throw new Error('archive: buffer is required');
  if (!buffer.length) throw new Error('archive: refusing to store an empty response');

  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const index = readArtifactIndex(dataDir);
  const existing = index.artifacts.find(
    (entry) => entry.office === office && entry.sha256 === sha256
  );
  if (existing) {
    let changed = false;
    if (reportDate && existing.report_date !== reportDate) {
      existing.report_date = reportDate;
      changed = true;
    }
    if (sourceChecksum && existing.source_checksum !== sourceChecksum) {
      existing.source_checksum = sourceChecksum;
      changed = true;
    }
    if (changed) writeJSONIfChanged(artifactIndexPath(dataDir), index);
    return existing;
  }

  const relative = relativeArtifactFile(office, fetchedAt, sha256, url, contentType);
  const absolute = path.join(dataDir, ...relative.split('/'));
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  if (!fs.existsSync(absolute)) fs.writeFileSync(absolute, buffer);

  const entry = {
    office,
    sha256,
    bytes: buffer.length,
    content_type: contentType || null,
    url,
    fetched_at: fetchedAt,
    report_date: reportDate || null,
    source_checksum: sourceChecksum || null,
    parser_version: parserVersion,
    schema_version: schemaVersion,
    file: relative,
    first_seen_at: fetchedAt,
  };
  index.artifacts.push(entry);
  prune(index, office, Math.max(1, Number(retention) || DEFAULT_RETENTION), dataDir);
  writeJSONIfChanged(artifactIndexPath(dataDir), index);
  return entry;
}

export function annotateSourceArtifact({ dataDir, office, sha256, reportDate, sourceChecksum }) {
  const index = readArtifactIndex(dataDir);
  const entry = index.artifacts.find(
    (candidate) => candidate.office === office && candidate.sha256 === sha256
  );
  if (!entry) return null;
  let changed = false;
  if (reportDate && entry.report_date !== reportDate) {
    entry.report_date = reportDate;
    changed = true;
  }
  if (sourceChecksum && entry.source_checksum !== sourceChecksum) {
    entry.source_checksum = sourceChecksum;
    changed = true;
  }
  if (changed) writeJSONIfChanged(artifactIndexPath(dataDir), index);
  return entry;
}

export function findSourceArtifact(dataDir, { office, sha256 }) {
  const index = readArtifactIndex(dataDir);
  return index.artifacts.find(
    (entry) => (!office || entry.office === office) && (!sha256 || entry.sha256 === sha256)
  ) || null;
}

export function sourceArtifactBytes(dataDir, entry) {
  if (!entry || !entry.file) throw new Error('artifact: no file recorded');
  return fs.readFileSync(path.join(dataDir, ...String(entry.file).split('/')));
}
