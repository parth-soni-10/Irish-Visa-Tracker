# Risk decision: `xlsx` (SheetJS) 0.18.5

| | |
| --- | --- |
| Status | Accepted and signed 2026-12-05 — isolated subprocess, review 2027-03-04 |
| Owner | Repository maintainer |
| Raised | 2026-12-04 |
| Signed | 2026-12-05 |
| Review by | 2027-03-04 |
| Advisory | GHSA-4r6h-8v6p-xvw6 (prototype pollution), GHSA-5pgg-2g8v-p4x9 (ReDoS) |

`npm audit --omit=dev` reports one direct high-severity finding: `xlsx@0.18.5`
with `fixAvailable: false`. SheetJS publishes patched builds outside the npm
registry, so there is no in-range upgrade. Switching the install source to a
CDN tarball is a packaging change this project has not taken.

## Where the parser runs

Only one tool imports it, inside a child process:

- `tools/data/xlsx-parse-worker.mjs` — the isolated workbook reader

`tools/data/scrape-embassies.mjs` and `tools/qa/source-contract-probe.mjs` hand the
buffer to that worker (`tools/data/xlsx-isolate.mjs`) and receive a plain row grid,
so a decompression bomb or a regex hang is bounded by the child's timeout and
cannot take the ingestion run down.

No Worker module imports `xlsx`. `tests/dependency-boundary.test.mjs` fails if
one appears under `functions/`, `scripts/` or `shared/`, or if any tool other
than the isolated worker imports it. The browser bundle loads a pinned jsDelivr
build of SheetJS to *write* a workbook from rows the page already parsed; it
never parses a file in the browser.

## Exposure

Both advisories require parsing a crafted workbook. The workbooks this project
parses are the six offices' own published decision files on `ireland.ie`,
fetched by scheduled GitHub Actions and archived with checksums
(`docs/archive-policy.md`). No user upload reaches the parser, and no parser
output is rendered as HTML.

## Decision

Accept the residual risk, because:

- the parser is confined to the data-ingestion toolchain, not the request path;
- every parsed artifact is archived and checksummed, so a bad parse is
  attributable to a specific published file;
- removing `xlsx` would stop ingestion of New Delhi's official `.xlsx`
  reports, which is a larger correctness loss than the advisory.

This is a recorded decision, not a fix. The two advisories remain open in
`npm audit` until a fixed release is installable.

## Revisit

- Review by **2027-03-04**, before the next dependency refresh.
- Reopen early if a patched `xlsx` becomes installable from npm.
- Reopen if any code path starts accepting a user-supplied workbook.

## Sign-off

Accepted on 5 December 2026 after the parser was moved into
`tools/data/xlsx-parse-worker.mjs`: the rest of the ingestion code no longer imports
`xlsx`, the child has a timeout and an output cap, and
`tests/dependency-boundary.test.mjs` fails if `xlsx` appears outside that worker.
The residual risk is the published advisory in the isolated reader, accepted
because the input is an official office file rather than visitor data.

