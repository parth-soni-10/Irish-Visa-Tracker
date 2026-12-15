/**
 * One row shape for every office decision reader.
 *
 * The public files keep their published shapes: New Delhi tracker rows are
 * `[date, number, decision]` arrays in data/visa_decisions.json, while office
 * reports are objects in data/embassy-<slug>.json. Every reader converts either
 * document through this module, so the rest of the site handles one shape:
 * `[date, number, decision]`.
 */

import fs from 'node:fs';

function sourceList(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  if (Array.isArray(payload.decisions)) return payload.decisions;
  if (Array.isArray(payload.rows)) return payload.rows;
  if (Array.isArray(payload.data)) return payload.data;
  return [];
}

function text(value) {
  return String(value == null ? '' : value);
}

export function decisionRows(payload) {
  const rows = [];
  for (const row of sourceList(payload)) {
    if (Array.isArray(row)) {
      rows.push([text(row[0]), text(row[1]), text(row[2])]);
    } else if (row && typeof row === 'object') {
      rows.push([
        text(row.date || row.decision_date),
        text(row.number || row.irl || row.application_number),
        text(row.decision)
      ]);
    }
  }
  return rows;
}

export function decisionRowsFromFile(file) {
  try {
    return decisionRows(JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch {
    return [];
  }
}
