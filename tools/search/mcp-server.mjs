#!/usr/bin/env node
/**
 * A small Model Context Protocol server for the tracker.
 *
 * It exposes three read-only tools (freshness, search, reports) and two
 * resources over stdio JSON-RPC, so an agent can ask "is the data current?" or
 * "what did New Delhi publish?" without scraping the HTML. It reads the same
 * committed data files as the site; it never writes and never sees a visitor.
 *
 *   node tools/search/mcp-server.mjs
 *
 * Configure an MCP client with command `node` and args
 * ["tools/search/mcp-server.mjs"] from the repository root.
 */

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PROTOCOL = '2024-11-05';
const SERVER = { name: 'irish-visa-tracker', version: '1.0.0' };

const readJson = (file, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, 'data', file), 'utf8'));
  } catch {
    return fallback;
  }
};

function freshnessSummary() {
  const freshness = readJson('freshness.json', { offices: [] });
  return {
    generated_at: freshness.generated_at || null,
    offices: (freshness.offices || []).map((office) => ({
      office: office.slug,
      name: office.name,
      report_date: office.report_date || null,
      official_data_through: office.official_data_through || null,
      observed_data_through: office.observed_data_through || null,
      status: office.status || null,
      status_label: office.status_label || null,
      last_success_at: office.last_success_at || null,
      last_attempt_at: office.last_attempt_at || null,
      source_url: office.source_url || null,
    })),
  };
}

/**
 * @param {{office?: string, limit?: number}} [options]
 */
function reportSummary({ office, limit = 6 } = {}) {
  const index = readJson(path.join('reports', 'index.json'), { offices: {} });
  const offices = index.offices || {};
  const selected = office ? { [office]: offices[office] || [] } : offices;
  const out = {};
  for (const [slug, entries] of Object.entries(selected)) {
    out[slug] = (Array.isArray(entries) ? entries : [])
      .slice()
      .sort((a, b) => String(b.report_date).localeCompare(String(a.report_date)))
      .slice(0, Math.max(1, Math.min(25, Number(limit) || 6)))
      .map((entry) => ({
        report_date: entry.report_date,
        decisions: entry.decisions,
        approved: entry.approved,
        refused: entry.refused,
        source_file: entry.source_file || null,
        checksum: entry.checksum || null,
      }));
  }
  return { offices: out };
}

/**
 * @param {{number?: string, office?: string, decision?: string, date_from?: string, date_to?: string, limit?: number}} [options]
 */
function searchDecisions({ number, office, decision, date_from, date_to, limit = 10 } = {}) {
  const index = readJson('search_index.json', { offices: [], rows: [] });
  const wanted = String(number || '').replace(/\D/g, '');
  const rows = (index.rows || []).filter((row) => {
    if (!Array.isArray(row) || row.length < 6) return false;
    const slug = index.offices[row[0]];
    if (office && slug !== office) return false;
    if (decision) {
      const label = row[3] === 'A' ? 'Approved' : row[3] === 'R' ? 'Refused' : '';
      if (label.toLowerCase() !== String(decision).toLowerCase()) return false;
    }
    if (date_from && String(row[2]) < date_from) return false;
    if (date_to && String(row[2]) > date_to) return false;
    if (wanted && !String(row[1]).replace(/\D/g, '').includes(wanted)) return false;
    return true;
  });
  const results = rows
    .sort((a, b) => String(b[2]).localeCompare(String(a[2])) || String(a[1]).localeCompare(String(b[1])))
    .slice(0, Math.max(1, Math.min(100, Number(limit) || 10)))
    .map((row) => ({
      office: index.offices[row[0]],
      number: row[1],
      date: row[2],
      decision: row[3] === 'A' ? 'Approved' : row[3] === 'R' ? 'Refused' : null,
      report_date: row[4] || null,
      source: row[5] === 2 ? 'tracker' : row[5] === 1 ? 'unverified' : 'official',
    }));
  return {
    total: rows.length,
    results,
    citation: results.length
      ? `Source: Irish Visa Decision Tracker search index, generated ${index.generated_at || 'unknown'}.`
      : null,
  };
}

const TOOLS = [
  {
    name: 'get_freshness',
    description: 'Current official report date, official data-through date and check times for every office.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'search_decisions',
    description: 'Search the published decision index by number, office, decision or date range.',
    inputSchema: {
      type: 'object',
      properties: {
        number: { type: 'string', description: 'Application number (digits are compared).' },
        office: { type: 'string', description: 'new-delhi, beijing, dublin, abu-dhabi, abuja or ankara.' },
        decision: { type: 'string', enum: ['Approved', 'Refused'] },
        date_from: { type: 'string', description: 'YYYY-MM-DD' },
        date_to: { type: 'string', description: 'YYYY-MM-DD' },
        limit: { type: 'integer', minimum: 1, maximum: 100 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_reports',
    description: 'Latest archived official reports, with decision counts and checksums.',
    inputSchema: {
      type: 'object',
      properties: {
        office: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 25 },
      },
      additionalProperties: false,
    },
  },
];

const RESOURCES = [
  { uri: 'tracker://freshness', name: 'Office freshness', mimeType: 'application/json' },
  { uri: 'tracker://reports', name: 'Latest report per office', mimeType: 'application/json' },
];

function callTool(name, args) {
  if (name === 'get_freshness') return freshnessSummary();
  if (name === 'search_decisions') return searchDecisions(args || {});
  if (name === 'get_reports') return reportSummary(args || {});
  throw new Error(`Unknown tool: ${name}`);
}

function handle(message) {
  const { id, method, params } = message;
  if (method === 'initialize') {
    return {
      jsonrpc: '2.0', id,
      result: {
        protocolVersion: PROTOCOL,
        capabilities: { tools: {}, resources: {} },
        serverInfo: SERVER,
      },
    };
  }
  if (method === 'tools/list') {
    return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
  }
  if (method === 'resources/list') {
    return { jsonrpc: '2.0', id, result: { resources: RESOURCES } };
  }
  if (method === 'resources/read') {
    const uri = params && params.uri;
    if (uri === 'tracker://freshness') {
      return { jsonrpc: '2.0', id, result: { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(freshnessSummary(), null, 2) }] } };
    }
    if (uri === 'tracker://reports') {
      return { jsonrpc: '2.0', id, result: { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(reportSummary({ limit: 12 }), null, 2) }] } };
    }
    return { jsonrpc: '2.0', id, error: { code: -32002, message: `Unknown resource: ${uri}` } };
  }
  if (method === 'tools/call') {
    try {
      const value = callTool(params && params.name, params && params.arguments);
      return {
        jsonrpc: '2.0', id,
        result: { content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] },
      };
    } catch (error) {
      return { jsonrpc: '2.0', id, error: { code: -32602, message: error.message } };
    }
  }
  if (method === 'ping') return { jsonrpc: '2.0', id, result: {} };
  if (method && method.startsWith('notifications/')) return null;
  return { jsonrpc: '2.0', id, error: { code: -32601, message: `Unknown method: ${method}` } };
}

export function startServer(input = process.stdin, output = process.stdout) {
  const lines = readline.createInterface({ input });
  lines.on('line', (line) => {
    const text = String(line || '').trim();
    if (!text) return;
    let message;
    try {
      message = JSON.parse(text);
    } catch {
      output.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) + '\n');
      return;
    }
    const response = handle(message);
    if (response) output.write(JSON.stringify(response) + '\n');
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startServer();
}
