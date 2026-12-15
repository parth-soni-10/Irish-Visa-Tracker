# Pre-2026 history backfill

## Decision

The tracker does not publish pre-2026 decision rows. If a real archive is
assembled later, `tools/data/backfill-pre2026.mjs` can ingest it into a separate
history file without touching the current office files.

## Why it is empty

No pre-2026 official artifact is retained in the repository or the archive. A
gap is shown as a gap; inventing or synthesising rows would break the one rule
the dataset relies on.

## Archive layout

```text
data/archive/pre-2026/manifest.json
data/archive/pre-2026/new-delhi-2025.csv
data/archive/pre-2026/dublin-2025.json
```

`manifest.json`:

```json
{
  "files": [
    {
      "file": "new-delhi-2025.csv",
      "office": "new-delhi",
      "report_date": "2025-12-31",
      "source_url": "https://www.ireland.ie/...",
      "checksum": "<sha256 of the file>"
    }
  ]
}
```

A CSV needs `application_number`, `decision` and `decision_date` columns. A JSON
file can be an array of the same fields. Rows dated 2026 or later are ignored;
the backfill is for pre-2026 only.

## Run

```bash
node tools/data/backfill-pre2026.mjs          # report
node tools/data/backfill-pre2026.mjs --write  # write data/history/pre-2026.json
```

The tool verifies the checksum, records the source URL, deduplicates by office
and number, and writes `available: false` when no archive exists. A checksum
mismatch is an error, not a silent skip.

## Publishing

`data/history/pre-2026.json` is a separate artifact. A page, chart or API that
wants the older rows must opt in and label them as archived history; the current
office pages and the search index keep their 2026 scope.
