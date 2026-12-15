# Incident runbooks

These are the short, safe procedures for a stuck source, a rejected publication
and a missing stream. They deliberately avoid editing office data by hand. For
the remaining human-only closeout (a11y sign-off, DOI, indexing, outreach), see
[`manual-closeout.md`](manual-closeout.md).

## First five minutes

```bash
node tools/qa/activation-preflight.mjs
node tools/data/reliability.mjs --summary
node tools/qa/replay-archive.mjs --office <slug>
```

1. Read `data/stream-freshness.json`, `data/ingest-ledger.json` and
   `data/data_manifest.json`. The stream record says whether the job ran; the
   ledger says what happened; the manifest says what is published.
2. Run the office-specific manual scrape (read-only until it succeeds):
   `node tools/data/scrape-embassies.mjs --office <slug>`.
3. If the source is unreachable, use the fallback canary:
   `node tools/qa/source-canary.mjs --office <slug>`.
4. Never invent a row or backfill a date. A missing report is a gap and must
   remain visible.

## Recovery commands

| Situation | Command |
| --- | --- |
| Check a retained artifact | `node tools/qa/replay-source.mjs --office <slug> --sha <sha>` |
| Replay one office | `node tools/qa/replay-archive.mjs --office <slug>` |
| Replay everything | `node tools/qa/replay-archive.mjs` |
| Audited monotonic correction | `node tools/qa/reconcile-source.mjs --office <slug> --sha <sha> --reason "..." --approver "name"` |
| Accept that command | append `--accept` after reviewing the diff |
| Review OCR quarantine | `node tools/lib/ocr-review.mjs --refresh && node tools/lib/ocr-review.mjs` |
| Accept an OCR capture | `node tools/lib/ocr-review.mjs --accept --id <id> --reviewer "name" --reason "checked against PDF"` |
| Archive health | `node tools/qa/archive-maintenance.mjs --restore` |
| Contract probe | `node tools/qa/source-contract-probe.mjs` |

## Rules

- A replay or reconciliation changes the baseline, never the patience of the
  gate. Record the reason and a named approver.
- A failed stream attempt is evidence; do not delete the ledger entry.
- After a manual recovery, run `node tools/qa/verify-data-invariants.mjs --write-baseline`,
  `node tools/data/reliability.mjs --write`, `npm run build`, then inspect the diff.
- Every scheduled check is a GitHub Actions workflow; there is no Cloudflare
  Worker. Do not change production secrets without explicit authorization.
