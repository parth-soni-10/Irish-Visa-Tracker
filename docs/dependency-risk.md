# Dependency risk register

## `xlsx` (SheetJS) — high, accepted with a boundary

`npm audit --omit=dev` reports one high advisory against the direct `xlsx`
dependency (0.18.5), with no fixed version published:

- GHSA-4r6h-8v6p-xvw6 — prototype pollution in sheet parsing.
- GHSA-5pgg-2g8v-p4x9 — regular-expression denial of service.

**Where it runs.** Only the ingestion side, and only inside
`tools/data/xlsx-parse-worker.mjs`: `tools/data/scrape-embassies.mjs` and
`tools/qa/source-contract-probe.mjs` hand the file to that child process and read
back a plain row grid. It parses files published by the six Irish visa offices,
on a GitHub Actions runner, at build/scrape time. It is never part of
`functions/`, `shared/` or anything the browser loads, and it never parses
visitor input. The subprocess boundary also caps the blast radius: a
decompression bomb or a regex hang fails one file and its timeout instead of
the whole scrape run.

**Decision.** Accept the advisory while that boundary holds, because the input
is an official office file rather than arbitrary user data and the parser never
runs in production request handling. The test in
`tests/dependency-boundary.test.mjs` fails if `xlsx` is imported from
`functions/`, `scripts/` or `shared/`, or from any tool other than the isolated
worker. Revisit when SheetJS publishes a fix or a maintained parser replaces it.
