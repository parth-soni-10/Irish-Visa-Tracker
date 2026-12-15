# Ankara runbook

Source: <https://www.ireland.ie/en/turkiye/ankara/services/visas/weekly-decision-report/> (weekly scanned PDF).
Schedule: Sunday; see `data/embassy-config.json`.

Ankara is the OCR office. A low-confidence capture is quarantined and the
previous snapshot is kept; this is correct, but it must not become a permanent
freeze.

## Check the queue

```bash
node tools/lib/ocr-review.mjs --refresh
node tools/lib/ocr-review.mjs
```

The queue shows the artifact SHA, mean and decision-line confidence, and the
suspicious words. The PDF bytes stay in `data/source-artifacts/`.

## Accept or reject

Open the source PDF and compare the decision lines yourself. Then:

```bash
# accepted rows are applied only to this artifact SHA
node tools/lib/ocr-review.mjs --accept --id <id> --reviewer "name" --reason "checked against PDF page 2"

# rejected capture remains quarantined and is not applied
node tools/lib/ocr-review.mjs --reject --id <id> --reviewer "name" --reason "page is illegible"
```

An accept writes `data/ocr-overrides.json`; the next ingest applies the
reviewed rows and records the override in the manifest. A reject is an audit
record, not a data change.

## Recovery

```bash
node tools/data/scrape-embassies.mjs --office ankara
node tools/qa/verify-data-invariants.mjs
npm run rebuild:pages
```

Do not lower the OCR thresholds globally to clear one capture. The quarantine is
the safety property; the override is the exception path.
