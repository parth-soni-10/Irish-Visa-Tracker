# Country landing pages

## Decision (2026-12-05)

Do not generate a country landing page from the decision files.

## Why

The six offices publish an application number, a decision and a date. None of
them prints the applicant's nationality per application. A page such as
"Indian applicants" would therefore repeat the same office template with a
different heading; the numbers behind it would not differ by country.

The office finder (`/find-my-office`) already answers the real question — which
office handles a country — from the published country-to-office coverage.

## Gate

`tools/build/country-pages.mjs` emits a page only when
`data/country-coverage.json` contains an **official** per-country aggregate
with at least 50 rows for that country. The synthetic training set is ignored.
Today the file does not exist, so the generator writes
`data/country-pages.json` with an empty `pages` list and the reason.

When a source starts publishing nationality:

1. Put the aggregate in `data/country-coverage.json` with `country`,
   `decisions`, `approved`, `refused` and a source reference.
2. Run `node tools/build/country-pages.mjs --write`.
3. Generate the pages, add them to the sitemap and link them from
   `/find-my-office`.
4. Only then write country-specific copy, and cite the aggregate that differs.
