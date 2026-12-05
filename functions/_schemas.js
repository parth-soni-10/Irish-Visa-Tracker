/**
 * Zod schemas at the request and data boundaries.
 *
 * The API already rejects bad input by hand; these schemas give one typed
 * description to validate against and a stable `details` list for a client. The
 * data schemas are used by `tools/validate-data.mjs` and its test, so a shape
 * change in a public file fails a check instead of surfacing as `undefined` in
 * a page.
 */

import { z } from 'zod';

export const OFFICE_SLUGS = ['new-delhi', 'beijing', 'dublin', 'abu-dhabi', 'abuja', 'ankara'];

export const askBodySchema = z.object({
  question: z.string().trim().min(1).max(300),
  limit: z.number().int().min(1).max(20).optional(),
}).strict();

export const searchBodySchema = z.object({
  query: z.string().max(200).optional(),
  mode: z.enum(['fuzzy', 'nearest', 'filter', 'hybrid']).optional(),
  limit: z.number().int().min(1).max(100).optional(),
  offset: z.number().int().min(0).optional(),
  sort: z.enum(['relevance', 'date_desc', 'date_asc', 'number_asc', 'number_desc', 'embassy', 'decision']).optional(),
  office: z.string().optional(),
  embassy: z.string().optional(),
  decision: z.string().max(24).optional(),
  visa_type: z.string().max(40).optional(),
  country: z.string().max(80).optional(),
  date_from: z.string().max(40).optional(),
  date_to: z.string().max(40).optional(),
  application_date_from: z.string().max(40).optional(),
  application_date_to: z.string().max(40).optional(),
  number_range: z.array(z.number()).length(2).optional(),
  filters: z.record(z.any()).optional(),
}).passthrough();

const officeRow = z.object({
  slug: z.string().min(1),
  name: z.string().min(1),
  decisions: z.number().int().nonnegative(),
  approved: z.number().int().nonnegative().optional(),
  refused: z.number().int().nonnegative().optional(),
  report_date: z.string().nullable().optional(),
}).passthrough();

export const manifestSchema = z.object({
  offices: z.array(officeRow).min(1),
}).passthrough();

export const freshnessSchema = z.object({
  offices: z.array(z.object({
    slug: z.string().min(1),
    status: z.string().optional(),
    report_date: z.string().nullable().optional(),
  }).passthrough()).min(1),
}).passthrough();

export const communitySchema = z.object({
  submissions: z.array(z.object({
    office: z.string().optional(),
    applied: z.string().optional(),
    decided: z.string().optional(),
  }).passthrough()),
}).passthrough();

export const correctionsSchema = z.object({
  corrections: z.array(z.record(z.any())),
}).passthrough();

export const verifiedSummariesSchema = z.object({
  offices: z.array(z.object({
    office: z.string().min(1),
    decisions: z.number().int().nonnegative(),
    statement: z.string().min(1),
  }).passthrough()),
  overall: z.object({
    decisions: z.number().int().nonnegative(),
    statement: z.string().min(1),
  }).passthrough(),
}).passthrough();

export const DATA_SCHEMAS = {
  'data/data_manifest.json': manifestSchema,
  'data/freshness.json': freshnessSchema,
  'data/community-wait-times.json': communitySchema,
  'data/manual-corrections.json': correctionsSchema,
  'data/verified-summaries.json': verifiedSummariesSchema,
};

/** Validate a payload and flatten the issues for an API response. */
export function validate(schema, value) {
  const result = schema.safeParse(value);
  if (result.success) return { ok: true, data: result.data, details: [] };
  return {
    ok: false,
    data: null,
    details: result.error.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    })),
  };
}
