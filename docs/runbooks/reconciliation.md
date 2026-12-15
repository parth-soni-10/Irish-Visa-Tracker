# Reconciliation runbook

Use this only for a genuine official correction that the monotonic guard
rejected. It is not a way to make a failing check green.

```bash
# Dry run: replay the exact artifact and print the diff
node tools/qa/reconcile-source.mjs --office <slug> --sha <sha>

# After reviewing the official bytes, record the exception
node tools/qa/reconcile-source.mjs --office <slug> --sha <sha> \
  --reason "official correction: two rows moved to Refused" \
  --approver "name" --accept
```

The dry run does not write. `--accept`:

- replays the retained bytes with the current parser;
- writes an audit record under `data/reconciliations/` containing the previous
  baseline, replay diff, reason and approver;
- appends a bounded entry to `data/reconciliations.json`;
- updates `data/ingest-baseline.json` for that office only;
- annotates the archive index entry with the reconciliation id.

It does not publish rows by itself. Run the normal ingest, then
`node tools/qa/verify-data-invariants.mjs --write-baseline`, `npm run build`, and
inspect the diff. If the replay has no mismatch, reconciliation is unnecessary;
do not use it to bypass a parser bug.
