# Employment permits stream runbook

Data: `data/work_permits.json`. Workflow: `.github/workflows/track_permits.yml`.
The stream contract is in `data/stream-freshness.json`.

## Check

```bash
node tools/data/reliability.mjs --summary
node tools/data/record-attempt.mjs --stream work-permits --outcome success
```

A successful read that finds no new processing date is `no_new_report`, not a
failure. A failed fetch is `source_unavailable`; the last known dates remain
visible and the stream carries the reason.

## Recovery

Run the workflow manually with its normal command, then record the real outcome
and regenerate:

```bash
node tools/data/reliability.mjs --write
npm run rebuild:pages
```

Do not replace a missing week with a guessed date. Check the official
Enterprise Ireland page before treating a gap as a source outage.
