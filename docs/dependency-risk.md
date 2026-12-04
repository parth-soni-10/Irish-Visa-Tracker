# Dependency risk register

## `xlsx` (SheetJS) — high, accepted with a boundary

`npm audit --omit=dev` reports one high advisory against the direct `xlsx`
dependency (0.18.5), with no fixed version published:

- GHSA-4r6h-8v6p-xvw6 — prototype pollution in sheet parsing.
- GHSA-5pgg-2g8v-p4x9 — regular-expression denial of service.

**Where it runs.** Only the ingestion side: `tools/parsers/ods-cumulative.js`,
`tools/scrape-embassies.mjs` and `tools/source-contract-probe.mjs`. It parses
files published by the six Irish visa offices, on a GitHub Actions runner, at
build/scrape time. It is never part of `functions/`, `shared/` or anything the
browser loads, and it never parses visitor input.

**Decision.** Accept the advisory while that boundary holds, because the input
is an official office file rather than arbitrary user data and the parser never
runs in production request handling. The test in
`tests/dependency-boundary.test.mjs` fails if `xlsx` is imported from
`functions/`, `scripts/` or `shared/`, which is the change that would turn this
into a production risk. Revisit when SheetJS publishes a fix or a maintained
parser replaces it.
