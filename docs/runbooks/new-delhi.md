# New Delhi runbook

Source: <https://www.ireland.ie/en/india/newdelhi/services/visas/processing-times-and-decisions/> (ODS, cumulative).
Schedule: Tuesday and Thursday mornings; see `embassy-config.json` and the official office page.

## Check

```bash
node tools/data/scrape-embassies.mjs --office new-delhi
node tools/qa/verify-data-invariants.mjs
```

If the file is published but rejected, do not edit `data/embassy-new-delhi.json`.
Run `node tools/qa/replay-source.mjs --office new-delhi --sha <sha>` and read the
diff. A genuine official correction uses `tools/qa/reconcile-source.mjs` with a
reason and approver; a parser regression is fixed in code and replayed.

## Freshness incident

`data/stream-freshness.json` and `data/freshness.json` distinguish a stopped
job (`stale`, no recent attempt) from a source with no new report. Check the
latest run in `data/ingest-ledger.json` and the workflow run URL there. The
public stale message includes the source note.

## Recovery

```bash
node tools/qa/source-canary.mjs --office new-delhi
node tools/qa/replay-archive.mjs --office new-delhi
npm run rebuild:pages
```
