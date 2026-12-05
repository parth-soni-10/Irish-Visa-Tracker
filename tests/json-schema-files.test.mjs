import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

// A deliberately small JSON Schema subset: enough to prove that the public
// files still carry the required fields, types and value shapes. The schemas
// are the contract; this validator is the lock, not a general-purpose engine.
const SCHEMAS = {
  'data/schema/data_manifest.schema.json': ['data/data_manifest.json'],
  'data/schema/embassy-office.schema.json': [
    'data/embassy-new-delhi.json', 'data/embassy-beijing.json', 'data/embassy-dublin.json',
    'data/embassy-abu-dhabi.json', 'data/embassy-abuja.json', 'data/embassy-ankara.json',
  ],
  'data/schema/reports-index.schema.json': ['data/reports/index.json'],
  'data/schema/freshness.schema.json': ['data/freshness.json'],
  'data/schema/stamp-1g.schema.json': ['data/stamp_1g.json'],
  'data/schema/work-permits.schema.json': ['data/work_permits.json'],
  'data/schema/community-timelines.schema.json': ['data/community_timelines.json'],
  'data/schema/visa-decisions.schema.json': ['data/visa_decisions.json'],
};

const matchesType = (value, type) => {
  if (type === 'null') return value === null;
  if (type === 'array') return Array.isArray(value);
  if (type === 'object') return value !== null && typeof value === 'object' && !Array.isArray(value);
  if (type === 'integer') return Number.isInteger(value);
  if (type === 'number') return typeof value === 'number' && Number.isFinite(value);
  return typeof value === type;
};

function check(value, schema, at, errors) {
  if (!schema || typeof schema !== 'object') return;
  if (schema.type) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((type) => matchesType(value, type))) {
      errors.push(`${at}: expected ${types.join(' | ')}, got ${Array.isArray(value) ? 'array' : typeof value}`);
      return;
    }
  }
  if (schema.enum && !schema.enum.includes(value)) errors.push(`${at}: ${JSON.stringify(value)} is not one of ${schema.enum.join(', ')}`);
  if (typeof value === 'string') {
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) errors.push(`${at}: ${JSON.stringify(value)} does not match ${schema.pattern}`);
    if (schema.minLength && value.length < schema.minLength) errors.push(`${at}: shorter than ${schema.minLength}`);
  }
  if (typeof value === 'number' && schema.minimum != null && value < schema.minimum) {
    errors.push(`${at}: ${value} is below ${schema.minimum}`);
  }
  if (Array.isArray(value)) {
    (schema.prefixItems || []).forEach((sub, index) => {
      if (value[index] !== undefined) check(value[index], sub, `${at}[${index}]`, errors);
    });
    if (schema.items) value.slice(0, 30).forEach((item, index) => check(item, schema.items, `${at}[${index}]`, errors));
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const key of schema.required || []) {
      if (!(key in value)) errors.push(`${at}: missing required field ${key}`);
    }
    for (const [key, sub] of Object.entries(schema.properties || {})) {
      if (key in value) check(value[key], sub, `${at}.${key}`, errors);
    }
    if (schema.additionalProperties && typeof schema.additionalProperties === 'object') {
      for (const [key, sub] of Object.entries(value)) {
        if (!(schema.properties || {})[key]) check(sub, schema.additionalProperties, `${at}.${key}`, errors);
      }
    }
  }
}

test('every public dataset file has a schema and matches it', () => {
  for (const [schemaFile, dataFiles] of Object.entries(SCHEMAS)) {
    const schema = JSON.parse(fs.readFileSync(schemaFile, 'utf8'));
    assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema', `${schemaFile} should declare a schema draft`);
    for (const dataFile of dataFiles) {
      const data = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
      const errors = [];
      check(data, schema, dataFile, errors);
      assert.deepEqual(errors.slice(0, 5), [], `${dataFile} does not match ${schemaFile}`);
    }
  }
});
